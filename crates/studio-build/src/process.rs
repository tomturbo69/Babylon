//! Per-file transformations. Pure except for reading through `Project`.
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use regex::Regex;
use std::io::{Cursor, Write};
use std::sync::LazyLock;
use studio_compile::{Diagnostic, Severity};

pub fn diagnostic(path: &str, line: u32, column: u32, severity: Severity, message: impl Into<String>) -> Diagnostic {
    Diagnostic { path: path.into(), line, column, end_line: None, end_column: None, severity, message: message.into(), source: "build".into() }
}

pub fn is_declaration(path: &str) -> bool {
    path.ends_with(".d.ts")
}

/// Where a project file lives below `game/`. Static hosts serve `.ts` as MPEG video, which browsers refuse to run.
pub fn published_path(path: &str) -> String {
    if path.ends_with(".ts") { format!("{path}.js") } else { path.to_owned() }
}

/// Points relative imports of `.ts` modules at their published names.
pub fn publish_imports(code: &str) -> String {
    static IMPORT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(\bfrom\s*|\bimport\s*\(?\s*)(["'`])(\.{1,2}/[^"'`\r\n]+\.ts)(["'`])"#).expect("valid pattern"));
    IMPORT.replace_all(code, "${1}${2}${3}.js${4}").into_owned()
}

/// `"Assets/..."` literals with their 1-based line and column, first occurrence of each.
pub fn asset_literals(source: &str, script: bool) -> Vec<(String, u32, u32)> {
    static LITERAL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#""(Assets/(?:[^"\\\r\n]|\\.)*)"|'(Assets/[^'\r\n]*)'|`(Assets/[^`\r\n]*)`"#).expect("valid pattern"));
    let mut found: Vec<(String, u32, u32)> = Vec::new();
    for (index, line) in source.lines().enumerate() {
        for captures in LITERAL.captures_iter(line) {
            let Some(literal) = captures.iter().skip(1).flatten().next() else { continue };
            let before = &line[..literal.start() - 1];
            if script {
                let last = literal.as_str().rsplit('/').next().unwrap_or("");
                // Comments, templates with values, and prefixes such as "Assets/Levels/level" + n are not whole paths.
                if before.trim_start().starts_with(['*', '/']) || before.contains("// ") || literal.as_str().contains("${") || !(last.is_empty() || last.contains('.')) {
                    continue;
                }
            }
            let path = serde_json::from_str(&format!("\"{}\"", literal.as_str())).unwrap_or_else(|_| literal.as_str().to_owned());
            if !found.iter().any(|(p, ..)| *p == path) {
                found.push((path, index as u32 + 1, before.chars().count() as u32 + 2));
            }
        }
    }
    found
}

/// Removes insignificant whitespace, leaving every token (number precision, key order) untouched.
pub fn minify_json(path: &str, source: &[u8]) -> Result<Vec<u8>, Diagnostic> {
    let source = source.strip_prefix(b"\xef\xbb\xbf").unwrap_or(source);
    serde_json::from_slice::<serde::de::IgnoredAny>(source)
        .map_err(|e| diagnostic(path, e.line().max(1) as u32, e.column().max(1) as u32, Severity::Error, format!("Invalid JSON: {e}")))?;
    let mut out = Vec::with_capacity(source.len());
    let (mut in_string, mut escaped) = (false, false);
    for &byte in source {
        if in_string {
            in_string = escaped || byte != b'"';
            escaped = !escaped && byte == b'\\';
        } else if byte.is_ascii_whitespace() {
            continue;
        } else {
            in_string = byte == b'"';
        }
        out.push(byte);
    }
    Ok(out)
}

/// Downscales to at most `max` pixels per side (0 = no limit), keeping the format. Ok(None) = small enough already.
/// `path` identifies TGA, which has no signature; everything else is recognised by content.
pub fn shrink_texture(path: &str, data: &[u8], max: u32) -> Result<Option<Vec<u8>>, String> {
    if max == 0 {
        return Ok(None);
    }
    shrink_image(path, data, max).map_err(|e| e.to_string()).and_then(|r| r)
}

fn shrink_image(path: &str, data: &[u8], max: u32) -> image::ImageResult<Result<Option<Vec<u8>>, String>> {
    let format = match image::guess_format(data) {
        Err(_) if path.to_ascii_lowercase().ends_with(".tga") => ImageFormat::Tga,
        guess => guess?,
    };
    let mut decoder = ImageReader::with_format(Cursor::new(data), format).into_decoder()?;
    let (width, height) = decoder.dimensions();
    if width.max(height) <= max {
        return Ok(Ok(None));
    }
    // Re-encoding would keep only the first frame of an animation.
    if format == ImageFormat::Gif {
        return Ok(Err(format!("GIF images are not scaled down ({width}x{height})")));
    }
    // The EXIF block is lost when encoding, so bake its rotation in.
    let orientation = decoder.orientation()?;
    let mut image = drop_opaque_alpha(DynamicImage::from_decoder(decoder)?).resize(max, max, image::imageops::FilterType::Lanczos3);
    image.apply_orientation(orientation);
    let mut out = Cursor::new(Vec::new());
    if format == ImageFormat::Jpeg {
        image.write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90))?;
    } else {
        if format == ImageFormat::WebP {
            image = if image.color().has_alpha() { DynamicImage::ImageRgba8(image.into_rgba8()) } else { DynamicImage::ImageRgb8(image.into_rgb8()) };
        }
        image.write_to(&mut out, format)?;
    }
    Ok(Ok(Some(out.into_inner())))
}

/// Resampling rounds an alpha of 255 down to 254, which would make solid textures slightly transparent.
fn drop_opaque_alpha(image: DynamicImage) -> DynamicImage {
    match image {
        DynamicImage::ImageRgba8(ref i) if i.pixels().all(|p| p.0[3] == u8::MAX) => DynamicImage::ImageRgb8(image.into_rgb8()),
        DynamicImage::ImageLumaA8(ref i) if i.pixels().all(|p| p.0[1] == u8::MAX) => DynamicImage::ImageLuma8(image.into_luma8()),
        DynamicImage::ImageRgba16(ref i) if i.pixels().all(|p| p.0[3] == u16::MAX) => DynamicImage::ImageRgb16(image.into_rgb16()),
        _ => image,
    }
}

/// Audio and video stay as they are, WAV included, so that players can seek without decoding the whole file.
fn compressible(path: &str) -> bool {
    const EXTENSIONS: [&str; 19] =
        ["html", "js", "mjs", "css", "json", "wasm", "svg", "txt", "ts", "glsl", "gltf", "glb", "bin", "bmp", "tga", "hdr", "md", "map", "cube"];
    path.rsplit_once('.').is_some_and(|(_, e)| EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// Relative, '/'-separated, and unable to leave the folder or name a drive or stream.
pub fn is_safe_path(path: &str) -> bool {
    !path.contains([':', '\\', '\0']) && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

/// Brotli, or None when it would not save at least 5%.
pub fn brotli(path: &str, data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 256 || !compressible(path) {
        return None;
    }
    // Level 11 takes many seconds on multi-megabyte engine bundles for a few percent.
    let quality = if data.len() < 512 * 1024 { 11 } else { 9 };
    let mut out = Vec::with_capacity(data.len() / 3);
    let params = brotli::enc::BrotliEncoderParams { quality, lgwin: 22, size_hint: data.len(), ..Default::default() };
    brotli::BrotliCompress(&mut &data[..], &mut out, &params).ok()?;
    (out.len() < data.len() / 20 * 19).then_some(out)
}

pub fn gzip(data: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    encoder.write_all(data)?;
    encoder.finish()
}

/// `2026-12-24T20:45:00Z`
pub fn iso_time(unix_seconds: u64) -> String {
    let (days, second) = ((unix_seconds / 86_400) as i64, unix_seconds % 86_400);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", second / 3600, second / 60 % 60, second % 60)
}
