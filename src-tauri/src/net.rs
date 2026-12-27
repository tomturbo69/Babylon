//! The relay on which the players of a test on this computer meet. Bound to 127.0.0.1, so nobody else reaches it.
use crate::error::{blocking, AppError, AppResult};
use crate::state::AppState;
use serde::Serialize;
use studio_relay::{Options, Origins, Relay};
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize)]
pub struct NetServer {
    pub url: String,
    pub addresses: Vec<String>,
}

/// Port 0, or one that is in use: any free one.
fn start(port: u16) -> AppResult<Relay> {
    // Websites can open connections to this computer too; only the editor's own windows are let in.
    let options = Options { port, any_port: true, origins: Origins::Local, ..Options::default() };
    Relay::start(options).map_err(|e| AppError::new("network", format!("The game server could not be opened: {e}")))
}
fn describe(relay: &Relay) -> NetServer {
    let address = relay.address();
    NetServer { url: format!("ws://{address}"), addresses: vec![address.to_string()] }
}

/// Opens the relay, or returns the one that is open.
#[tauri::command]
pub async fn net_open_server(app: AppHandle, port: u16) -> AppResult<NetServer> {
    blocking(move || {
        let state = app.state::<AppState>();
        let mut relay = state.relay.lock();
        if relay.is_none() {
            *relay = Some(start(port)?);
        }
        Ok(describe(relay.as_ref().expect("just opened")))
    })
    .await
}

#[tauri::command]
pub async fn net_close_server(app: AppHandle) -> AppResult<()> {
    blocking(move || {
        // The lock is held until the port is free, so that opening it again right away gets the same one.
        drop(app.state::<AppState>().relay.lock().take());
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;

    #[test]
    fn only_this_computer_reaches_it_and_it_closes() {
        let relay = start(0).unwrap();
        assert!(relay.address().ip().is_loopback());
        let server = describe(&relay);
        assert_eq!(server.url, format!("ws://127.0.0.1:{}", relay.port()));
        assert_eq!(server.addresses, [format!("127.0.0.1:{}", relay.port())]);
        assert!(TcpStream::connect(&server.addresses[0]).is_ok());
        drop(relay);
        assert!(TcpStream::connect(&server.addresses[0]).is_err());
    }
    #[test]
    fn a_port_in_use_is_no_obstacle() {
        let first = start(0).unwrap();
        let second = start(first.port()).unwrap();
        assert_ne!(first.port(), second.port());
    }
}
