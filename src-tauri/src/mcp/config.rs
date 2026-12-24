//! `mcp.json`: whether the server runs, on which port, and the secret that clients must present.
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Must equal `identifier` in tauri.conf.json: `--mcp-stdio` finds the file without starting Tauri.
pub const IDENTIFIER: &str = "studio.babylonunity.editor";
pub const DEFAULT_PORT: u16 = 39217;
/// Tests and second instances point this at their own file, so the user's is never read or written.
pub const PATH_VARIABLE: &str = "STUDIO_MCP_CONFIG";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Config {
    pub enabled: bool,
    pub port: u16,
    pub token: String,
}

/// Where the file is, whether or not it exists yet.
pub fn path() -> AppResult<PathBuf> {
    locate(std::env::var_os(PATH_VARIABLE).map(PathBuf::from), |name| std::env::var_os(name).map(PathBuf::from))
}
fn locate(chosen: Option<PathBuf>, variable: impl Fn(&str) -> Option<PathBuf>) -> AppResult<PathBuf> {
    if let Some(file) = chosen.filter(|f| !f.as_os_str().is_empty()) {
        return if file.is_absolute() { Ok(file) } else { Err(AppError::input(format!("{PATH_VARIABLE} must be an absolute path."))) };
    }
    let absolute = |name: &str| variable(name).filter(|p| p.is_absolute());
    // The same folder as Tauri's `app_config_dir`.
    let base = if cfg!(windows) {
        absolute("APPDATA")
    } else if cfg!(target_os = "macos") {
        absolute("HOME").map(|home| home.join("Library/Application Support"))
    } else {
        absolute("XDG_CONFIG_HOME").or_else(|| absolute("HOME").map(|home| home.join(".config")))
    };
    Ok(base.ok_or_else(|| AppError::internal("The settings folder of this user could not be found."))?.join(IDENTIFIER).join("mcp.json"))
}

/// 64 hex characters from the operating system's random number generator.
pub fn new_token() -> AppResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| AppError::internal(format!("No random numbers are available: {e}")))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

/// What is on disk, unchanged. None if there is no usable file.
pub fn load(file: &Path) -> Option<Config> {
    let config: Config = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    (valid_token(&config.token) && config.port != 0).then_some(config)
}

/// Creates the file, switched off and with a new token, when it is missing or damaged.
pub fn load_or_create(file: &Path) -> AppResult<Config> {
    if let Some(config) = load(file) {
        return Ok(config);
    }
    let config = Config { enabled: false, port: DEFAULT_PORT, token: new_token()? };
    save(file, &config)?;
    Ok(config)
}

pub fn save(file: &Path, config: &Config) -> AppResult<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // Replaced in one step, so a reader never sees half a file.
    let temp = file.with_extension("tmp");
    let mut options = std::fs::File::options();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600); // the token is a password
    std::io::Write::write_all(&mut options.open(&temp)?, &serde_json::to_vec_pretty(config).map_err(AppError::internal)?)?;
    std::fs::rename(temp, file)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifier_is_the_apps() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }
    #[test]
    fn created_switched_off_with_a_secret() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("deep/mcp.json");
        assert_eq!(load(&file), None);
        let made = load_or_create(&file).unwrap();
        assert!(!made.enabled && made.port == DEFAULT_PORT && valid_token(&made.token));
        assert_eq!(load_or_create(&file).unwrap(), made, "kept on the next start");
        assert_ne!(new_token().unwrap(), made.token);
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains("\"enabled\": false") && text.contains(&made.token));
        assert!(!file.with_extension("tmp").exists());
    }
    #[test]
    fn damaged_files_are_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("mcp.json");
        for bad in ["", "{", r#"{"enabled":true,"port":39217,"token":"short"}"#, &format!(r#"{{"enabled":true,"port":0,"token":"{}"}}"#, "a".repeat(64))] {
            std::fs::write(&file, bad).unwrap();
            assert_eq!(load(&file), None, "{bad}");
            let made = load_or_create(&file).unwrap();
            assert!(!made.enabled && valid_token(&made.token), "{bad}");
        }
        let kept = Config { enabled: true, port: 4000, token: "0123456789abcdefABCDEF".repeat(3)[..64].into() };
        save(&file, &kept).unwrap();
        assert_eq!(load_or_create(&file).unwrap(), kept);
    }
    #[test]
    fn file_location() {
        let none = |_: &str| None;
        let chosen = std::env::temp_dir().join("x/mcp.json");
        assert_eq!(locate(Some(chosen.clone()), none).unwrap(), chosen);
        assert!(locate(Some("relative/mcp.json".into()), none).is_err());
        assert!(locate(None, none).is_err());
        let home = std::env::temp_dir();
        let found = locate(Some("".into()), |_| Some(home.clone())).unwrap();
        assert!(found.starts_with(&home) && found.ends_with(format!("{IDENTIFIER}/mcp.json")), "{found:?}");
        assert!(locate(None, |_| Some("relative".into())).is_err());
    }
}
