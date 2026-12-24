//! Runs an exported game. The game is a pak appended to this executable, or `game.pak` beside it.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod server;

use std::error::Error;
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex};

use serde::Deserialize;
use studio_pak::{Encoding, Pak};
use tao::dpi::LogicalSize;
use tao::event::{ElementState, Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::keyboard::KeyCode;
use tao::window::{Fullscreen, WindowBuilder};
use wry::http::Request;
use wry::{NewWindowResponse, RequestAsyncResponder, WebContext, WebViewBuilder};

const SCHEME: &str = "game";
#[cfg(any(windows, target_os = "android"))]
const ORIGIN: &str = "http://game.localhost/";
#[cfg(not(any(windows, target_os = "android")))]
const ORIGIN: &str = "game://localhost/";

/// Gives the page `studioHost.quit()` and `studioHost.toggleFullscreen()`, and handles F11, which the webview would otherwise swallow.
const HOST_SCRIPT: &str = r#"(() => {
  const post = window.ipc.postMessage.bind(window.ipc)
  Object.defineProperty(window, 'studioHost', { value: Object.freeze({ quit: () => post('quit'), toggleFullscreen: () => post('toggle-fullscreen') }) })
  window.addEventListener('keydown', e => { if (e.key === 'F11') { e.preventDefault(); if (!e.repeat) post('toggle-fullscreen') } }, true)
  window.addEventListener('contextmenu', e => e.preventDefault())
})()"#;

/// Uses the icon the build pipeline stored in the executable as resource 1. Without one, Windows shows its default.
#[cfg(windows)]
fn with_game_icon(builder: WindowBuilder) -> WindowBuilder {
    use tao::{dpi::PhysicalSize, platform::windows::{IconExtWindows, WindowBuilderExtWindows}, window::Icon};
    let icon = |size| Icon::from_resource(1, Some(PhysicalSize::new(size, size))).ok();
    builder.with_window_icon(icon(32)).with_taskbar_icon(icon(256))
}
#[cfg(not(windows))]
fn with_game_icon(builder: WindowBuilder) -> WindowBuilder { builder }

#[derive(Deserialize)]
struct Manifest { settings: Settings }
#[derive(Deserialize)]
struct Settings { name: String, window: WindowSettings }
#[derive(Deserialize)]
struct WindowSettings { title: String, width: f64, height: f64, fullscreen: bool, resizable: bool }

enum UserEvent { Quit, ToggleFullscreen }

fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error).set_title("Cannot start game").set_description(e.to_string()).show();
        std::process::exit(1);
    }
}

fn open_game() -> Result<Pak, Box<dyn Error>> {
    let exe = std::env::current_exe()?;
    if let Some(pak) = Pak::open(&exe).map_err(|e| format!("The game data in this program is damaged ({e}). Please download it again."))? { return Ok(pak) }
    let beside = exe.with_file_name("game.pak");
    if beside.is_file() {
        return Pak::open(&beside).map_err(|e| format!("game.pak is damaged ({e}). Please download the game again."))?.ok_or_else(|| "game.pak is not a game archive.".into());
    }
    Err("No game found. This player needs a game built into it, or a game.pak file in the same folder.".into())
}

fn read_manifest(pak: &Pak) -> Result<Settings, Box<dyn Error>> {
    let file = pak.get("game/manifest.json")?.ok_or("The game has no manifest.")?;
    let json = match file.encoding { Encoding::Identity => file.data, Encoding::Brotli => server::decode(&file.data)? };
    Ok(serde_json::from_slice::<Manifest>(&json).map_err(|e| format!("The game manifest is invalid: {e}"))?.settings)
}

/// Saved games and caches live in the user's local app data, one folder per game.
fn data_dir(name: &str) -> Result<PathBuf, Box<dyn Error>> {
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') { c } else { '_' }).collect();
    let safe = match safe.trim() { "" => "game", s => s };
    let dir = dirs::data_local_dir().ok_or("No folder for application data.")?.join("BabylonUnity Games").join(safe);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn run() -> Result<(), Box<dyn Error>> {
    let pak = Arc::new(open_game()?);
    let settings = read_manifest(&pak)?;
    let devtools = cfg!(debug_assertions) || std::env::var_os("STUDIO_PLAYER_DEVTOOLS").is_some_and(|v| v == "1");

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let w = &settings.window;
    let builder = WindowBuilder::new()
        .with_title(if w.title.is_empty() { &settings.name } else { &w.title })
        .with_inner_size(LogicalSize::new(w.width.clamp(160.0, 16384.0), w.height.clamp(120.0, 16384.0)))
        .with_resizable(w.resizable)
        .with_fullscreen(w.fullscreen.then_some(Fullscreen::Borderless(None)))
        .with_background_color((0, 0, 0, 255));
    let window = with_game_icon(builder).build(&event_loop)?;

    // Reading and decoding happen off the UI thread.
    let (jobs, queue) = mpsc::channel::<(Request<Vec<u8>>, RequestAsyncResponder)>();
    let queue = Arc::new(Mutex::new(queue));
    for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get().clamp(2, 6)) {
        let (queue, pak) = (queue.clone(), pak.clone());
        std::thread::spawn(move || loop {
            let job = queue.lock().unwrap_or_else(|e| e.into_inner()).recv();
            let Ok((request, responder)) = job else { break };
            responder.respond(server::handle(&pak, &request));
        });
    }
    let jobs = Mutex::new(jobs);

    let proxy = event_loop.create_proxy();
    let mut context = WebContext::new(Some(data_dir(&settings.name)?));
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_asynchronous_custom_protocol(SCHEME.into(), move |_, request, responder| {
            let _ = jobs.lock().unwrap_or_else(|e| e.into_inner()).send((request, responder));
        })
        .with_initialization_script_for_main_only(HOST_SCRIPT, true)
        .with_ipc_handler(move |message| {
            let _ = match message.body().as_str() {
                "quit" => proxy.send_event(UserEvent::Quit),
                "toggle-fullscreen" => proxy.send_event(UserEvent::ToggleFullscreen),
                _ => Ok(()),
            };
        })
        .with_navigation_handler(|url| url.starts_with(ORIGIN) || url == "about:blank")
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_background_color((0, 0, 0, 255))
        .with_autoplay(true)
        .with_devtools(devtools)
        .with_url(ORIGIN);
    // Stops F5, Ctrl+P and similar browser shortcuts from interfering with games.
    #[cfg(windows)]
    let builder = { use wry::WebViewBuilderExtWindows; builder.with_browser_accelerator_keys(devtools) };
    #[cfg(not(target_os = "linux"))]
    let webview = builder.build(&window).map_err(webview_error)?;
    #[cfg(target_os = "linux")]
    let webview = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().ok_or("The window has no container.")?).map_err(webview_error)?
    };
    let _ = webview.focus();

    event_loop.run(move |event, _, flow| {
        let _keep = (&webview, &context);
        *flow = ControlFlow::Wait;
        let toggle = || window.set_fullscreen(if window.fullscreen().is_some() { None } else { Some(Fullscreen::Borderless(None)) });
        match event {
            Event::UserEvent(UserEvent::Quit) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::ToggleFullscreen) => toggle(),
            // Only reached while the window itself, not the webview, has the focus.
            Event::WindowEvent { event: WindowEvent::KeyboardInput { event: key, .. }, .. }
                if key.physical_key == KeyCode::F11 && key.state == ElementState::Pressed && !key.repeat => toggle(),
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => { let _ = webview.focus(); }
            _ => {}
        }
    })
}

fn webview_error(e: wry::Error) -> String {
    if cfg!(windows) { format!("The game window could not be created ({e}). Installing the Microsoft Edge WebView2 Runtime may fix this.") } else { format!("The game window could not be created: {e}") }
}
