//! Answers webview requests from the pak.
use std::borrow::Cow;
use std::io::Read;
use studio_pak::{Encoding, Pak, PakError};
use wry::http::{header, HeaderValue, Method, Request, Response, StatusCode};

type Body = Cow<'static, [u8]>;

/// Scripts come only from the game itself (plus blob workers, which the Draco decoder uses); WebAssembly is allowed for
/// physics and decoders; games may talk to their own servers.
const CSP: &str = "default-src 'self' data: blob:; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; \
    style-src 'self' 'unsafe-inline'; connect-src 'self' data: blob: https: wss: http: ws:; img-src 'self' data: blob: https:; \
    media-src 'self' data: blob: https:; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'";

pub fn handle(pak: &Pak, request: &Request<Vec<u8>>) -> Response<Body> {
    if request.method() != Method::GET && request.method() != Method::HEAD { return empty(StatusCode::METHOD_NOT_ALLOWED) }
    let Ok(path) = percent_encoding::percent_decode_str(request.uri().path()).decode_utf8() else { return empty(StatusCode::BAD_REQUEST) };
    let path = path.trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let mut response = respond(pak, path, range).unwrap_or_else(|e| {
        eprintln!("{path}: {e}");
        empty(StatusCode::INTERNAL_SERVER_ERROR)
    });
    if request.method() == Method::HEAD { *response.body_mut() = Cow::Borrowed(&[]) }
    response
}

fn respond(pak: &Pak, path: &str, range: Option<&str>) -> Result<Response<Body>, PakError> {
    let Some((encoding, stored_len)) = pak.info(path) else { return Ok(empty(StatusCode::NOT_FOUND)) };
    // Seeking in uncompressed media reads only the requested part; anything else is read, verified and decoded whole.
    let whole = if encoding == Encoding::Identity && range.is_some() { None } else { Some(read_whole(pak, path)?) };
    let len = whole.as_ref().map_or(stored_len, |w| w.len() as u64);

    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, content_type(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_SECURITY_POLICY, CSP)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-store");
    let body = match range.map_or(Range::Whole, |r| parse_range(r, len)) {
        Range::Unsatisfiable => {
            response = response.status(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{len}"));
            Vec::new()
        }
        Range::Whole => match whole { Some(w) => w, None => read_whole(pak, path)? },
        Range::Part { start, end } => {
            response = response.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
            match whole {
                Some(w) => w[start as usize..=end as usize].to_vec(),
                None => pak.read_range(path, start, end - start + 1)?.unwrap_or_default(),
            }
        }
    };
    Ok(response.header(header::CONTENT_LENGTH, body.len()).body(Cow::Owned(body)).expect("valid headers"))
}

/// Webviews do not reliably apply Content-Encoding to custom protocols, so Brotli is decoded here.
fn read_whole(pak: &Pak, path: &str) -> Result<Vec<u8>, PakError> {
    let file = pak.get(path)?.ok_or_else(|| PakError::Invalid(format!("{path} disappeared")))?;
    match file.encoding {
        Encoding::Identity => Ok(file.data),
        Encoding::Brotli => decode(&file.data).map_err(PakError::Io),
    }
}
pub fn decode(data: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::with_capacity(data.len() * 4);
    brotli_decompressor::Decompressor::new(data, 64 * 1024).read_to_end(&mut out)?;
    Ok(out)
}

fn content_type(path: &str) -> HeaderValue {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    HeaderValue::from_static(match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        // Compiled scripts keep their source name, so .ts must not be served as an MPEG transport stream.
        "js" | "mjs" | "ts" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "glsl" => "application/json",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        _ => mime_guess::from_path(path).first_raw().unwrap_or("application/octet-stream"),
    })
}

fn empty(status: StatusCode) -> Response<Body> {
    Response::builder().status(status).header(header::CONTENT_LENGTH, 0).body(Cow::Borrowed(&[][..])).expect("valid headers")
}

#[derive(Debug, PartialEq)]
enum Range { Whole, Part { start: u64, end: u64 }, Unsatisfiable }

/// Single byte ranges. Malformed and multi-range headers are ignored, as RFC 9110 allows.
fn parse_range(header: &str, len: u64) -> Range {
    let Some((a, b)) = header.trim().strip_prefix("bytes=").and_then(|s| s.split_once('-')) else { return Range::Whole };
    let (a, b) = (a.trim(), b.trim());
    let (start, end) = match (a.parse::<u64>(), b.parse::<u64>()) {
        (Ok(s), Ok(e)) if s <= e => (s, e),
        (Ok(s), Err(_)) if b.is_empty() => (s, u64::MAX),
        (Err(_), Ok(0)) if a.is_empty() => return Range::Unsatisfiable,
        (Err(_), Ok(n)) if a.is_empty() => (len.saturating_sub(n), u64::MAX),
        _ => return Range::Whole,
    };
    if start >= len { Range::Unsatisfiable } else { Range::Part { start, end: end.min(len - 1) } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use studio_pak::{write_pak, PakEntry};

    #[test]
    fn ranges() {
        let part = |start, end| Range::Part { start, end };
        assert_eq!(parse_range("bytes=0-", 10), part(0, 9));
        assert_eq!(parse_range("bytes=2-4", 10), part(2, 4));
        assert_eq!(parse_range("bytes=2-99", 10), part(2, 9));
        assert_eq!(parse_range("bytes=-3", 10), part(7, 9));
        assert_eq!(parse_range("bytes=-30", 10), part(0, 9));
        for r in ["bytes=10-", "bytes=-0"] { assert_eq!(parse_range(r, 10), Range::Unsatisfiable) }
        assert_eq!(parse_range("bytes=0-", 0), Range::Unsatisfiable);
        for r in ["bytes=4-2", "bytes=0-1,3-4", "items=0-1", "bytes=x-", "bytes=-"] { assert_eq!(parse_range(r, 10), Range::Whole, "{r}") }
    }

    #[test]
    fn requests() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("game.pak");
        // "0123456789" compressed by the reference encoder.
        let brotli = b"\x8b\x04\x80\x30\x31\x32\x33\x34\x35\x36\x37\x38\x39\x03".to_vec();
        assert_eq!(decode(&brotli).unwrap(), b"0123456789");
        let e = |path: &str, encoding, data: &[u8]| PakEntry { path: path.into(), encoding, data: data.to_vec() };
        write_pak(&out, &[
            e("index.html", Encoding::Identity, b"<p>"),
            e("game/Assets/My File.ts", Encoding::Brotli, &brotli),
            e("game/a.wav", Encoding::Identity, b"abcdef"),
            e("broken", Encoding::Brotli, b"\xff\xff\xff"),
        ]).unwrap();
        let pak = Pak::open(&out).unwrap().unwrap();
        let get = |method: &str, path: &str, range: Option<&str>| {
            let mut r = Request::builder().method(method).uri(format!("http://game.localhost{path}"));
            if let Some(v) = range { r = r.header("range", v) }
            let r = handle(&pak, &r.body(vec![]).unwrap());
            let h = |n: &str| r.headers().get(n).map(|v| v.to_str().unwrap().to_owned()).unwrap_or_default();
            (r.status().as_u16(), h("content-type"), h("content-range"), r.body().to_vec())
        };
        assert_eq!(get("GET", "/", None), (200, "text/html; charset=utf-8".into(), "".into(), b"<p>".to_vec()));
        assert_eq!(get("GET", "/game/Assets/My%20File.ts?v=1", None), (200, "text/javascript; charset=utf-8".into(), "".into(), b"0123456789".to_vec()));
        assert_eq!(get("GET", "/game/Assets/My%20File.ts", Some("bytes=2-3")).3, b"23");
        assert_eq!(get("GET", "/game/a.wav", Some("bytes=1-2")), (206, "audio/wav".into(), "bytes 1-2/6".into(), b"bc".to_vec()));
        assert_eq!(get("GET", "/game/a.wav", Some("bytes=9-")).0, 416);
        assert_eq!(get("HEAD", "/game/a.wav", None), (200, "audio/wav".into(), "".into(), vec![]));
        assert_eq!(get("GET", "/nope", None).0, 404);
        assert_eq!(get("POST", "/", None).0, 405);
        assert_eq!(get("GET", "/broken", None).0, 500);
        assert_eq!(get("GET", "/%ff", None).0, 400);
    }
}
