use serde::Serialize;
use studio_compile::{Diagnostic, Severity};
use studio_project::ProjectError;

/// What every rejected command looks like to the frontend (`BackendError` in backend.ts).
#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
}
pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
    pub fn internal(e: impl std::fmt::Display) -> Self {
        Self::new("internal", e.to_string())
    }
    pub fn input(message: impl Into<String>) -> Self {
        Self::new("invalid_input", message)
    }
    pub fn no_project() -> Self {
        Self::new("no_project", "No project is open.")
    }
    pub fn compile(diagnostics: &[Diagnostic]) -> Self {
        let first = diagnostics.iter().find(|d| d.severity == Severity::Error).or_else(|| diagnostics.first());
        Self::new("compile", first.map_or_else(|| "Compilation failed.".into(), |d| format!("{}:{}:{} {}", d.path, d.line, d.column, d.message)))
    }
}
impl From<ProjectError> for AppError {
    fn from(e: ProjectError) -> Self {
        let code = match &e {
            ProjectError::NotFound(_) => "not_found",
            ProjectError::Conflict(_) => "conflict",
            ProjectError::InvalidPath(_) => "invalid_path",
            ProjectError::InvalidInput(_) => "invalid_input",
            ProjectError::Io(io) if io.kind() == std::io::ErrorKind::NotFound => "not_found",
            ProjectError::Io(_) => "io",
        };
        Self::new(code, e.to_string())
    }
}
impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        Self::new(if e.kind() == std::io::ErrorKind::NotFound { "not_found" } else { "io" }, e.to_string())
    }
}

/// Runs blocking work off the UI thread. A panic in it becomes an `internal` error.
pub async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| AppError::internal(format!("Task failed: {e}")))?
}
