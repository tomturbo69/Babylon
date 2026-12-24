//! The project:// protocol: compiled assets and thumbnails for the webview.
use crate::http::{decode_path, mime, parse_range, Range};
use crate::state::{AppState, Session};
use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::sync::Arc;
use studio_compile::{compile_script, compile_shader, Diagnostic, ScriptOptions, Severity};
use studio_project::{asset_type, AssetType, ProjectError};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

pub const ORIGIN: &str = if cfg!(any(windows, target_os = "android")) { "http://project.localhost/" } else { "project://localhost/" };

type Body = Cow<'static, [u8]>;

/// A compilation's source text and its output.
type Compiled = (String, Arc<Vec<u8>>);
/// Successful compilations keyed by path, valid while the source text is unchanged.
#[derive(Default)]
pub struct CompileCache(parking_lot::Mutex<HashMap<String, Compiled>>);
impl CompileCache {
    /// Import resolution depends on which files exist, so creations and removals drop everything.
    pub fn clear(&self) {
        self.0.lock().clear();
    }
    fn get(&self, path: &str, source: &str) -> Option<Arc<Vec<u8>>> {
        self.0.lock().get(path).filter(|(s, _)| s == source).map(|(_, out)| out.clone())
    }
    fn put(&self, path: &str, source: String, output: Arc<Vec<u8>>) {
        self.0.lock().insert(path.into(), (source, output));
    }
}

fn respond(status: StatusCode, content_type: &str, body: impl Into<Body>) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(body.into())
        .expect("static headers are valid")
}
fn fail(status: StatusCode, message: impl Into<String>) -> Response<Body> {
    respond(status, "text/plain; charset=utf-8", message.into().into_bytes())
}
fn project_failure(e: ProjectError) -> Response<Body> {
    let status = match &e {
        ProjectError::NotFound(_) => StatusCode::NOT_FOUND,
        ProjectError::InvalidPath(_) | ProjectError::InvalidInput(_) => StatusCode::BAD_REQUEST,
        ProjectError::Io(io) if io.kind() == std::io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    fail(status, e.to_string())
}

fn compiled(session: &Session, path: &str, kind: AssetType) -> Response<Body> {
    let content_type = if kind == AssetType::Script { "text/javascript; charset=utf-8" } else { "application/json" };
    let source = match session.project.read_text(path) {
        Ok((source, _)) => source,
        Err(e) => return project_failure(e),
    };
    if let Some(hit) = session.cache.get(path, &source) {
        return respond(StatusCode::OK, content_type, hit.to_vec());
    }
    let output: Result<Vec<u8>, Vec<Diagnostic>> = if kind == AssetType::Script {
        compile_script(path, &source, &|p| session.project.exists(p), ScriptOptions { minify: false, source_map: true }).map(|s| s.code.into_bytes())
    } else {
        match compile_shader(path, &source) {
            (Some(shader), diagnostics) if !diagnostics.iter().any(|d| d.severity == Severity::Error) => Ok(shader.to_string().into_bytes()),
            (_, diagnostics) => Err(diagnostics),
        }
    };
    match output {
        Ok(bytes) => {
            let bytes = Arc::new(bytes);
            session.cache.put(path, source, bytes.clone());
            respond(StatusCode::OK, content_type, bytes.to_vec())
        }
        Err(diagnostics) => respond(StatusCode::UNPROCESSABLE_ENTITY, "application/json", serde_json::to_vec(&diagnostics).unwrap_or_default()),
    }
}

fn raw(session: &Session, path: &str, range: Option<&str>) -> Response<Body> {
    let read = || -> Result<Response<Body>, ProjectError> {
        let mut file = std::fs::File::open(session.project.resolve(path)?)?;
        let len = file.metadata()?.len();
        let content_type = mime(path);
        let mut response = match parse_range(range, len) {
            Range::Full => {
                let mut bytes = Vec::with_capacity(len as usize);
                file.read_to_end(&mut bytes)?;
                respond(StatusCode::OK, &content_type, bytes)
            }
            Range::Part(first, last) => {
                let mut bytes = vec![0; (last - first + 1) as usize];
                file.seek(SeekFrom::Start(first))?;
                file.read_exact(&mut bytes)?;
                let mut r = respond(StatusCode::PARTIAL_CONTENT, &content_type, bytes);
                r.headers_mut().insert(header::CONTENT_RANGE, format!("bytes {first}-{last}/{len}").parse().expect("ascii"));
                r
            }
            Range::Unsatisfiable => {
                let mut r = fail(StatusCode::RANGE_NOT_SATISFIABLE, "");
                r.headers_mut().insert(header::CONTENT_RANGE, format!("bytes */{len}").parse().expect("ascii"));
                r
            }
        };
        response.headers_mut().insert(header::ACCEPT_RANGES, header::HeaderValue::from_static("bytes"));
        Ok(response)
    };
    read().unwrap_or_else(project_failure)
}

fn handle(session: &Session, request: &Request<Vec<u8>>) -> Response<Body> {
    let Some(path) = decode_path(request.uri().path()) else { return fail(StatusCode::BAD_REQUEST, "invalid path") };
    let mut parts = path.splitn(3, '/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("asset"), Some(_rev), Some(path)) => match asset_type(path, false) {
            kind @ (AssetType::Script | AssetType::Shader) => compiled(session, path, kind),
            _ => raw(session, path, request.headers().get(header::RANGE).and_then(|v| v.to_str().ok())),
        },
        (Some("thumb"), Some(size), Some(path)) => {
            let Ok(size) = size.parse::<u32>() else { return fail(StatusCode::BAD_REQUEST, "invalid size") };
            match session.project.thumbnail(path, size.clamp(16, 1024)) {
                Ok(png) => respond(StatusCode::OK, "image/png", png),
                Err(e) => project_failure(e),
            }
        }
        _ => fail(StatusCode::NOT_FOUND, "unknown route"),
    }
}

pub fn serve<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let session = ctx.app_handle().state::<AppState>().session.read().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let response = match session {
            None => fail(StatusCode::NOT_FOUND, "no project is open"),
            // Always answer, or the webview request would hang forever.
            Some(session) => std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(&session, &request)))
                .unwrap_or_else(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "internal error")),
        };
        responder.respond(response);
    });
}
