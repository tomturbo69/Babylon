//! Windows beside the main one. Each shows a single tool panel; the main window holds the state and does the work.

use crate::error::{AppError, AppResult};
use std::time::Duration;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

const PREFIX: &str = "tool-";
/// Windows in which further players of a network game play. Also tools, so that they get no more permissions than those.
const PLAYER: &str = "tool-player-";

/// The label is what the page and the capability file recognise a tool window by, so nothing else may get into it.
fn label_of(id: &str) -> Option<String> {
    let valid = id.len() <= 40
        && id.starts_with(|c: char| c.is_ascii_lowercase())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    valid.then(|| format!("{PREFIX}{id}"))
}

/// Async, because building a window inside a synchronous command blocks the event loop on Windows.
#[tauri::command]
pub async fn tool_window_open(app: AppHandle, id: String, title: String, width: f64, height: f64) -> AppResult<()> {
    let label = label_of(&id).ok_or_else(|| AppError::input(format!("\"{id}\" is not the id of a tool")))?;
    let failed = |e: tauri::Error| AppError::internal(format!("The window could not be opened: {e}"));
    if let Some(window) = app.get_webview_window(&label) {
        window.unminimize().map_err(failed)?;
        window.show().map_err(failed)?;
        return window.set_focus().map_err(failed);
    }
    WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(width.clamp(240.0, 2000.0), height.clamp(200.0, 1600.0))
        .min_inner_size(240.0, 200.0)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(0x1e, 0x1e, 0x1e, 0xff))
        .disable_drag_drop_handler()
        .build()
        .map(drop)
        .map_err(failed)
}

/// A place on the screen in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Where window `index` of `count` goes. A screen of their own is shared out completely; beside the editor they form a row at the bottom right.
fn place(area: Place, index: u32, count: u32, own_screen: bool) -> Place {
    let count = count.max(1);
    let index = index.min(count - 1);
    if own_screen {
        let columns = (1..=count).find(|c| c * c >= count).unwrap_or(1);
        let (width, height) = (area.width / columns, area.height / count.div_ceil(columns));
        return Place { x: area.x + (index % columns * width) as i32, y: area.y + (index / columns * height) as i32, width, height };
    }
    let width = area.width / count.max(3);
    let height = (width * 2 / 3).min(area.height);
    Place { x: area.x + (area.width - (count - index) * width) as i32, y: area.y + (area.height - height) as i32, width, height }
}

fn area_of(monitor: &Monitor) -> Place {
    let area = monitor.work_area();
    Place { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height }
}

/// Opens the window of a further player, on a second screen if there is one. The focus stays in the editor.
#[tauri::command]
pub async fn player_window_open(app: AppHandle, player: u32, index: u32, count: u32, title: String) -> AppResult<()> {
    if !(1..=9).contains(&player) || !(1..=9).contains(&count) {
        return Err(AppError::input("There can be at most 9 players"));
    }
    let failed = |e: tauri::Error| AppError::internal(format!("The window of a player could not be opened: {e}"));
    let label = format!("{PLAYER}{player}");
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }
    let main = app.get_webview_window("main").ok_or_else(|| AppError::internal("The editor has no window"))?;
    let here = main.current_monitor().map_err(failed)?;
    let other = main.available_monitors().map_err(failed)?.into_iter().find(|m| here.as_ref().is_some_and(|h| h.position() != m.position()));
    let own_screen = other.is_some();
    let window = WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(640.0, 400.0)
        .min_inner_size(240.0, 160.0)
        .focused(false)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(0x1e, 0x1e, 0x1e, 0xff))
        .disable_drag_drop_handler()
        // Only macOS listens to this; elsewhere the page keeps itself going, see src/net/heartbeat.ts.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .build()
        .map_err(failed)?;
    if let Some(monitor) = other.or(here) {
        let to = place(area_of(&monitor), index, count, own_screen);
        // First there, then its size: moving to a screen with another scale changes it. The frame comes on top of the inner size.
        window.set_position(PhysicalPosition::new(to.x, to.y)).map_err(failed)?;
        let (outer, inner) = (window.outer_size().map_err(failed)?, window.inner_size().map_err(failed)?);
        let frame = (outer.width.saturating_sub(inner.width), outer.height.saturating_sub(inner.height));
        window.set_size(PhysicalSize::new(to.width.saturating_sub(frame.0), to.height.saturating_sub(frame.1))).map_err(failed)?;
    }
    Ok(())
}

/// Closes the windows of all further players and waits until they are gone, so that new ones can have their names.
#[tauri::command]
pub async fn player_windows_close(app: AppHandle) -> AppResult<()> {
    for _ in 0..100 {
        let open: Vec<_> = app.webview_windows().into_iter().filter(|(label, _)| label.starts_with(PLAYER)).collect();
        if open.is_empty() {
            return Ok(());
        }
        for (_, window) in open {
            let _ = window.destroy();
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    Err(AppError::internal("The windows of the players do not close"))
}

/// Tool windows are of no use without the editor.
pub fn on_event(window: &Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        for (label, tool) in window.app_handle().webview_windows() {
            if label.starts_with(PREFIX) {
                let _ = tool.destroy();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{label_of, place, Place};

    const SCREEN: Place = Place { x: -1920, y: 40, width: 1920, height: 1040 };

    #[test]
    fn players_sit_side_by_side_and_inside_the_screen() {
        for own in [true, false] {
            for count in 1..=4 {
                let all: Vec<_> = (0..count).map(|i| place(SCREEN, i, count, own)).collect();
                for (i, a) in all.iter().enumerate() {
                    assert!(a.x >= SCREEN.x && a.y >= SCREEN.y && a.x + a.width as i32 <= SCREEN.x + 1920 && a.y + a.height as i32 <= SCREEN.y + 1040, "{a:?}");
                    for b in &all[i + 1..] {
                        assert!(a.x + a.width as i32 <= b.x || b.x + b.width as i32 <= a.x || a.y + a.height as i32 <= b.y || b.y + b.height as i32 <= a.y, "{a:?} {b:?}");
                    }
                }
            }
        }
        assert_eq!(place(SCREEN, 0, 1, true), SCREEN);
        assert_eq!(place(SCREEN, 1, 2, true), Place { x: -960, width: 960, ..SCREEN });
    }

    #[test]
    fn only_plain_names_become_labels() {
        assert_eq!(label_of("streets").as_deref(), Some("tool-streets"));
        assert_eq!(label_of("street-2").as_deref(), Some("tool-street-2"));
        for bad in ["", "main window", "../x", "Streets", "-x", "a/b"] {
            assert_eq!(label_of(bad), None, "{bad}");
        }
    }
}
