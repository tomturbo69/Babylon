#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod commands;
mod error;
mod http;
mod lsp;
mod mcp;
mod net;
mod preview;
mod protocol;
mod state;
mod watcher;
mod windows;

use state::AppState;
use tauri::{Manager, RunEvent};

fn main() {
    // Started by an MCP client as a subprocess: speak the protocol on standard input and output, and open no window.
    if std::env::args().skip(1).any(|argument| argument == "--mcp-stdio") {
        mcp::stdio::run();
        return;
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .register_asynchronous_uri_scheme_protocol("project", protocol::serve)
        .invoke_handler(tauri::generate_handler![
            commands::project_create,
            commands::project_open,
            commands::project_import_legacy,
            commands::project_import_legacy_text,
            commands::scene_import_legacy,
            commands::project_close,
            commands::project_save_settings,
            commands::recent_projects,
            commands::forget_recent,
            commands::fs_list,
            commands::fs_read_text,
            commands::fs_write_text,
            commands::read_declaration,
            commands::fs_create_dir,
            commands::fs_rename,
            commands::fs_duplicate,
            commands::fs_delete,
            commands::fs_import,
            commands::fs_import_bytes,
            commands::fs_reveal,
            commands::search_text,
            commands::script_info,
            commands::check_source,
            commands::shader_compile,
            commands::check_project,
            commands::lsp_start,
            commands::lsp_send,
            commands::lsp_stop,
            commands::build_project,
            commands::preview_start,
            commands::preview_stop,
            commands::open_external,
            windows::tool_window_open,
            windows::player_window_open,
            windows::player_windows_close,
            net::net_open_server,
            net::net_close_server,
            ai::ai_config,
            ai::ai_configure,
            ai::ai_chat,
            mcp::mcp_status,
            mcp::mcp_configure,
            mcp::mcp_new_token,
            mcp::mcp_reply,
        ])
        .on_window_event(windows::on_event)
        .setup(|app| {
            mcp::startup(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start the editor");
    // Closing is guarded by the frontend through `getCurrentWindow().onCloseRequested`.
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            let state = app.state::<AppState>();
            drop(state.lsp.lock().take());
            drop(state.preview.lock().take());
            drop(state.relay.lock().take());
            state.mcp.stop();
        }
    });
}
