//! What a build for a dedicated server has instead of a player: the program for Node.js and the files to start it with.
use crate::{display_path, BuildError, Toolchain};
use std::path::{Path, PathBuf};
use studio_project::{asset_type, AssetType};

pub const START_SH: &str = "start.sh";
const START_CMD: &str = "start.cmd";
/// What starts the server on this computer.
pub const START: &str = if cfg!(windows) { START_CMD } else { START_SH };

pub fn program(tools: &Toolchain) -> Result<(&'static str, PathBuf), BuildError> {
    let dir = tools.web_player.join("server");
    if !dir.join("server.mjs").is_file() {
        return Err(BuildError(format!("The dedicated server is missing: {}", display_path(&dir))));
    }
    Ok(("server", dir))
}

/// Pictures, sounds and films. The server answers requests for them with nothing, see server/files.ts.
pub fn is_useless(path: &str) -> bool {
    const EXTENSIONS: [&str; 9] = ["cube", "ktx", "ktx2", "dds", "basis", "flac", "m4a", "mp4", "webm"];
    matches!(asset_type(path, false), AssetType::Texture | AssetType::Audio | AssetType::Environment)
        || path.rsplit_once('.').is_some_and(|(_, e)| EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

pub fn extras(settings: &serde_json::Value) -> [(&'static str, String); 4] {
    let text = |pointer: &str, default: &str| settings.pointer(pointer).and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()).unwrap_or(default).to_owned();
    let (name, version) = (text("/name", "Game"), text("/version", "1.0.0"));
    let port = settings.pointer("/network/port").and_then(|v| v.as_u64()).unwrap_or(7777);
    let package = serde_json::json!({
        "name": package_name(&name), "description": format!("Dedicated server of {name} {version}"), "private": true, "type": "module",
        "scripts": { "start": "node server.mjs" }, "engines": { "node": ">=20" },
    });
    let start_cmd = "@echo off\r\ncd /d \"%~dp0\"\r\nwhere node >nul 2>nul\r\nif errorlevel 1 (\r\n  echo Node.js 20 or newer is needed. Get it from https://nodejs.org\r\n  pause\r\n  exit /b 1\r\n)\r\nnode server.mjs %*\r\nif errorlevel 1 pause\r\n";
    let start_sh = "#!/bin/sh\ncd \"$(dirname \"$0\")\" || exit 1\ncommand -v node >/dev/null || { echo 'Node.js 20 or newer is needed. Get it from https://nodejs.org'; exit 1; }\nexec node server.mjs \"$@\"\n";
    let readme = format!("{name} {version} - dedicated server\n\n\
        This folder runs the game without a screen, so that players can meet in it. It needs\nNode.js 20 or newer and nothing else.\n\n\
        Start:   start.cmd (Windows), sh start.sh (Linux, macOS) or: node server.mjs\nStop:    Ctrl+C\nOptions: node server.mjs --help\n\n\
        Examples:\n  node server.mjs --port {port} --max 16 --room ARENA\n  node server.mjs --bind 127.0.0.1        only for programs on this computer\n  node server.mjs --relay-only            only a meeting point, runs no game\n\n\
        Players join ws://<address of this computer>:{port}. In a home network that is all.\nFor players from the internet, open TCP port {port} in the firewall and forward it in the\nrouter. A game on a web page with https can only connect to a wss:// address: start with\n--tls-cert and --tls-key, or put a web server with a certificate in front.\n\n\
        The scripts of the game run here with the rights of the user who starts the server.\nUse an account that may do nothing else.\n");
    [
        ("package.json", format!("{package:#}\n")),
        (START_CMD, start_cmd.into()),
        (START_SH, start_sh.into()),
        // For Notepad on older systems too.
        ("README.txt", readme.replace('\n', "\r\n")),
    ]
}

/// A name that npm accepts.
fn package_name(name: &str) -> String {
    let plain: String = name.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let words: Vec<&str> = plain.split('-').filter(|w| !w.is_empty()).collect();
    format!("{}-server", if words.is_empty() { "game".into() } else { words.join("-") }).chars().take(200).collect()
}

#[cfg_attr(not(unix), allow(clippy::unnecessary_wraps, unused_variables))]
pub fn make_executable(file: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    std::fs::set_permissions(file, std::os::unix::fs::PermissionsExt::from_mode(0o755))?;
    Ok(())
}
