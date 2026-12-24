//! Model Context Protocol server: lets Claude and other MCP clients drive the running editor.
//! See "MCP server" in docs/ARCHITECTURE.md.
pub mod bridge;
pub mod config;
pub mod protocol;
pub mod server;
pub mod stdio;
pub mod tools;

use crate::commands::{remember_build, toolchain};
use crate::error::{blocking, AppError, AppResult};
use crate::state::{display_path, resource, AppState, Session};
use bridge::Bridge;
use config::Config;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use studio_build::Toolchain;
use studio_project::Project;
use tauri::{AppHandle, Emitter, Manager, State};

/// The part of `AppState` that belongs to this feature.
#[derive(Default)]
pub struct McpState {
    server: Mutex<Option<server::Server>>,
    /// Why the server is not running although it is switched on.
    error: Mutex<Option<String>>,
    bridge: Bridge,
    /// One change of the settings at a time.
    changing: Mutex<()>,
}
impl McpState {
    pub fn stop(&self) {
        drop(self.server.lock().take());
    }
}

impl AsRef<Project> for Session {
    fn as_ref(&self) -> &Project {
        &self.project
    }
}

/// The running editor, as the tools see it.
struct Editor(AppHandle);
impl tools::Host for Editor {
    fn project(&self) -> AppResult<Arc<dyn AsRef<Project> + Send + Sync>> {
        Ok(self.0.state::<AppState>().session()?)
    }
    fn scripting_reference(&self) -> AppResult<String> {
        Ok(std::fs::read_to_string(resource(&self.0, "types")?.join("studio.d.ts"))?)
    }
    fn toolchain(&self) -> AppResult<Toolchain> {
        toolchain(&self.0)
    }
    fn building(&self) -> &AtomicBool {
        &self.0.state::<AppState>().inner().building
    }
    fn built(&self, result: &studio_build::BuildResult) {
        remember_build(&self.0, result);
    }
    fn ui<'a>(&'a self, tool: &'static str, arguments: Value) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>> {
        Box::pin(async move {
            let app = &self.0;
            let state = app.state::<AppState>();
            state.mcp.bridge.call(|id| {
                let window = app.get_webview_window("main").ok_or("The editor window is closed.")?;
                window.emit("mcp-call", json!({ "id": id, "tool": tool, "args": arguments })).map_err(|e| format!("The editor window could not be reached: {e}"))
            })
            .await
        })
    }
    fn activity(&self, tool: &str, ok: bool) {
        let _ = self.0.emit("mcp-activity", json!({ "tool": tool, "ok": ok }));
    }
}
impl protocol::Runner for Editor {
    fn call<'a>(&'a self, tool: &'static tools::Tool, arguments: Value) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>> {
        Box::pin(tools::run(Arc::new(Editor(self.0.clone())), tool, arguments))
    }
}

#[derive(Serialize)]
pub struct McpStatus {
    enabled: bool,
    running: bool,
    port: u16,
    url: String,
    token: String,
    /// Absolute path of this executable, for the client's configuration.
    exe: String,
    error: Option<String>,
}

fn status(app: &AppHandle, config: Config) -> McpStatus {
    let state = app.state::<AppState>();
    let running = state.mcp.server.lock().is_some();
    let exe = std::env::current_exe().map(|p| display_path(&p)).unwrap_or_default();
    let error = state.mcp.error.lock().clone();
    McpStatus { enabled: config.enabled, running, port: config.port, url: server::url(config.port), token: config.token, exe, error }
}

/// Makes the server match `config`: stopped, or running on its port with its token.
fn apply(app: &AppHandle, config: &Config) {
    let state = app.state::<AppState>();
    // The old one first, so that its port is free again.
    state.mcp.stop();
    let started = if config.enabled { server::Server::start(config.port, &config.token, Arc::new(Editor(app.clone()))).map(Some) } else { Ok(None) };
    let (server, error) = match started {
        Ok(server) => (server, None),
        Err(e) => (None, Some(e.message)),
    };
    *state.mcp.server.lock() = server;
    *state.mcp.error.lock() = error;
}

/// Called once when the app starts. Problems end up in `McpStatus.error`.
pub fn startup(app: &AppHandle) {
    let state = app.state::<AppState>();
    let _changing = state.mcp.changing.lock();
    match config::path().and_then(|file| config::load_or_create(&file)) {
        Ok(config) => apply(app, &config),
        Err(e) => *state.mcp.error.lock() = Some(e.message),
    }
}

fn change(app: &AppHandle, edit: impl FnOnce(&mut Config) -> AppResult<()>) -> AppResult<McpStatus> {
    let state = app.state::<AppState>();
    let _changing = state.mcp.changing.lock();
    let file = config::path()?;
    let mut config = config::load_or_create(&file)?;
    let before = config.clone();
    edit(&mut config)?;
    if config != before {
        config::save(&file, &config)?;
        apply(app, &config);
    } else if config.enabled && state.mcp.server.lock().is_none() {
        // Switched on but not running, for example because the port was taken: try again.
        apply(app, &config);
    }
    Ok(status(app, config))
}

#[tauri::command]
pub async fn mcp_status(app: AppHandle) -> AppResult<McpStatus> {
    blocking(move || change(&app, |_| Ok(()))).await
}
#[tauri::command]
pub async fn mcp_configure(app: AppHandle, enabled: bool, port: u16) -> AppResult<McpStatus> {
    blocking(move || {
        change(&app, |config| {
            // Lower ports belong to system services.
            if port < 1024 {
                return Err(AppError::input("Choose a port between 1024 and 65535."));
            }
            (config.enabled, config.port) = (enabled, port);
            Ok(())
        })
    })
    .await
}
/// Locks out every client that was set up with the old token's URL; `--mcp-stdio` clients keep working.
#[tauri::command]
pub async fn mcp_new_token(app: AppHandle) -> AppResult<McpStatus> {
    blocking(move || {
        change(&app, |config| {
            config.token = config::new_token()?;
            Ok(())
        })
    })
    .await
}
/// The editor window's answer to an `mcp-call` event.
#[tauri::command]
pub fn mcp_reply(state: State<'_, AppState>, id: u64, ok: bool, result: Option<Value>, error: Option<String>) -> AppResult<()> {
    let outcome = if ok { Ok(result.unwrap_or(Value::Null)) } else { Err(error.filter(|e| !e.is_empty()).unwrap_or_else(|| "The editor could not do this.".into())) };
    // Too late (timed out, or the client hung up) is not the window's problem.
    state.mcp.bridge.reply(id, outcome);
    Ok(())
}
