//! Windows beside the main one. Each shows a single tool panel; the main window holds the state and does the work.

use crate::error::{AppError, AppResult};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

const PREFIX: &str = "tool-";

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
    use super::label_of;

    #[test]
    fn only_plain_names_become_labels() {
        assert_eq!(label_of("streets").as_deref(), Some("tool-streets"));
        assert_eq!(label_of("street-2").as_deref(), Some("tool-street-2"));
        for bad in ["", "main window", "../x", "Streets", "-x", "a/b"] {
            assert_eq!(label_of(bad), None, "{bad}");
        }
    }
}
