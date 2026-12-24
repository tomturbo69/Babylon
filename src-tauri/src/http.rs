//! Small HTTP helpers shared by the project:// protocol and the preview server.
use percent_encoding::percent_decode_str;

/// Decodes a URL path into clean `/`-separated segments. None if it is not UTF-8 or could leave the served root.
pub fn decode_path(raw: &str) -> Option<String> {
    let decoded = percent_decode_str(raw.trim_start_matches('/')).decode_utf8().ok()?;
    let bad = |s: &str| s.is_empty() || s == "." || s == ".." || s.contains(['\\', ':', '\0']);
    let trimmed = decoded.strip_suffix('/').unwrap_or(&decoded);
    if !trimmed.is_empty() && trimmed.split('/').any(bad) {
        return None;
    }
    Some(trimmed.to_string())
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Range {
    Full,
    /// Inclusive bounds.
    Part(u64, u64),
    Unsatisfiable,
}

/// Single ranges only; anything malformed or multi-part is ignored, as RFC 9110 allows.
pub fn parse_range(header: Option<&str>, len: u64) -> Range {
    let Some((start, end)) = header.and_then(|h| h.trim().strip_prefix("bytes=")).and_then(|s| s.split_once('-')) else { return Range::Full };
    let (start, end) = (start.trim(), end.trim());
    if start.is_empty() {
        return match end.parse::<u64>() {
            Ok(0) => Range::Unsatisfiable,
            Ok(_) if len == 0 => Range::Unsatisfiable,
            Ok(n) => Range::Part(len.saturating_sub(n), len - 1),
            Err(_) => Range::Full,
        };
    }
    let Ok(first) = start.parse::<u64>() else { return Range::Full };
    let last = if end.is_empty() {
        u64::MAX
    } else {
        match end.parse::<u64>() {
            Ok(last) if last >= first => last,
            _ => return Range::Full,
        }
    };
    if first >= len { Range::Unsatisfiable } else { Range::Part(first, last.min(len - 1)) }
}

/// Whether an Accept-Encoding header allows `encoding` (q=0 excludes it).
pub fn accepts(header: Option<&str>, encoding: &str) -> bool {
    header.unwrap_or("").split(',').any(|item| {
        let mut parts = item.split(';').map(str::trim);
        parts.next().is_some_and(|name| name.eq_ignore_ascii_case(encoding))
            && !parts.any(|p| p.strip_prefix("q=").and_then(|q| q.parse::<f32>().ok()) == Some(0.0))
    })
}

pub fn mime(path: &str) -> String {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "js" | "mjs" | "ts" => "text/javascript; charset=utf-8".into(),
        "wasm" => "application/wasm".into(),
        "glb" => "model/gltf-binary".into(),
        "gltf" => "model/gltf+json".into(),
        "glsl" => "application/json".into(),
        _ => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            if mime.type_() == "text" { format!("{mime}; charset=utf-8") } else { mime.to_string() }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_paths() {
        assert_eq!(decode_path("/asset/1/Assets/My%20File.png").as_deref(), Some("asset/1/Assets/My File.png"));
        assert_eq!(decode_path("/%C3%A9.png").as_deref(), Some("é.png"));
        assert_eq!(decode_path("/").as_deref(), Some(""));
        assert_eq!(decode_path("/sub/").as_deref(), Some("sub"));
    }
    #[test]
    fn rejects_traversal() {
        for p in ["/../x", "/a/%2e%2e/b", "/a%2f..%2fb", "/a/..%5cb", "/C:/x", "/a//b", "/%ff", "/a/./b", "/a%00"] {
            assert_eq!(decode_path(p), None, "{p}");
        }
    }
    #[test]
    fn ranges() {
        assert_eq!(parse_range(None, 10), Range::Full);
        assert_eq!(parse_range(Some("bytes=0-"), 10), Range::Part(0, 9));
        assert_eq!(parse_range(Some("bytes=2-4"), 10), Range::Part(2, 4));
        assert_eq!(parse_range(Some("bytes=2-99"), 10), Range::Part(2, 9));
        assert_eq!(parse_range(Some("bytes=-3"), 10), Range::Part(7, 9));
        assert_eq!(parse_range(Some("bytes=-30"), 10), Range::Part(0, 9));
        assert_eq!(parse_range(Some("bytes=10-"), 10), Range::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=0-"), 0), Range::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=-1"), 0), Range::Unsatisfiable);
        for junk in ["bytes=5-2", "bytes=0-1,3-4", "items=0-1", "bytes=x-"] {
            assert_eq!(parse_range(Some(junk), 10), Range::Full, "{junk}");
        }
    }
    #[test]
    fn accept_encoding() {
        assert!(accepts(Some("gzip, deflate, br"), "br"));
        assert!(accepts(Some("br;q=0.5"), "br"));
        assert!(!accepts(Some("br;q=0, gzip"), "br"));
        assert!(!accepts(None, "br"));
    }
}
