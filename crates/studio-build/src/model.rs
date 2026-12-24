//! Applies the texture size limit to images embedded in `.glb` and `.gltf` files.
//!
//! Only image bytes are replaced. Everything else in a buffer is copied as it is, and replacements are padded so that later
//! data moves by a multiple of eight bytes, which keeps every alignment. The JSON is edited token by token: numbers that
//! are not offsets or lengths keep their exact spelling.
use crate::process::shrink_texture;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{value::to_raw_value, value::RawValue, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

type Object = BTreeMap<String, Box<RawValue>>;
type Result<T> = std::result::Result<T, String>;

/// The new file if anything was resized, and what could not be. A file with an unexpected structure is never changed.
/// `external` reads a file next to the model, used only to tell whether images in it exceed the limit.
pub fn shrink(data: &[u8], max: u32, external: &dyn Fn(&str) -> Option<Vec<u8>>) -> (Option<Vec<u8>>, Option<String>) {
    if max == 0 {
        return (None, None);
    }
    let result = if data.starts_with(b"glTF") {
        shrink_glb(data, max, external)
    } else {
        rewrite(data, None, max, external).map(|r| (r.json, r.problems))
    };
    match result {
        Ok((file, problems)) => (file, (!problems.is_empty()).then(|| problems.into_iter().collect::<Vec<_>>().join("; "))),
        Err(problem) => (None, Some(problem)),
    }
}

fn shrink_glb(data: &[u8], max: u32, external: &dyn Fn(&str) -> Option<Vec<u8>>) -> Result<(Option<Vec<u8>>, BTreeSet<String>)> {
    const JSON: u32 = 0x4E4F_534A;
    const BIN: u32 = 0x004E_4942;
    let damaged = || "the GLB file is damaged".to_owned();
    let word = |at: usize| data.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).ok_or_else(damaged);
    if word(4)? != 2 {
        return Err("only version 2 of the GLB format is supported".into());
    }
    if word(8)? as usize != data.len() {
        return Err(damaged());
    }
    let mut chunks = Vec::new();
    let mut at = 12;
    while at < data.len() {
        let (length, kind) = (word(at)? as usize, word(at + 4)?);
        chunks.push((kind, data.get(at + 8..at + 8 + length).ok_or_else(damaged)?));
        at += 8 + length;
    }
    let (json, bin) = match chunks[..] {
        [(JSON, json)] => (json, None),
        [(JSON, json), (BIN, bin)] => (json, Some(bin)),
        _ => return Err("the GLB file has an unusual layout".into()),
    };
    let result = rewrite(json, bin, max, external)?;
    let Some(json) = result.json else { return Ok((None, result.problems)) };

    let mut out = Vec::with_capacity(data.len());
    out.extend(b"glTF\x02\0\0\0\0\0\0\0");
    for (kind, chunk, padding) in [(JSON, Some(&json[..]), b' '), (BIN, result.bin.as_deref().or(bin), 0)] {
        let Some(chunk) = chunk else { continue };
        let length = chunk.len().next_multiple_of(4);
        out.extend(u32::try_from(length).map_err(|_| "the model is too large".to_owned())?.to_le_bytes());
        out.extend(kind.to_le_bytes());
        out.extend(chunk);
        out.resize(out.len() + length - chunk.len(), padding);
    }
    let total = u32::try_from(out.len()).map_err(|_| "the model is too large".to_owned())?;
    out[8..12].copy_from_slice(&total.to_le_bytes());
    Ok((Some(out), result.problems))
}

struct Rewritten { json: Option<Vec<u8>>, bin: Option<Vec<u8>>, problems: BTreeSet<String> }

/// One replaced stretch of a buffer.
struct Edit { range: Range<usize>, data: Vec<u8> }
/// Where a replaced stretch was, and where the data after it now begins.
struct Shift { old: Range<usize>, new_end: usize }

fn rewrite(json: &[u8], bin: Option<&[u8]>, max: u32, external: &dyn Fn(&str) -> Option<Vec<u8>>) -> Result<Rewritten> {
    let invalid = |e: serde_json::Error| format!("the glTF data is invalid: {e}");
    let document: Value = serde_json::from_slice(json).map_err(invalid)?;
    let list = |key: &str| document.get(key).and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let (images, views, buffers) = (list("images"), list("bufferViews"), list("buffers"));
    let mut problems = BTreeSet::new();

    let mut contents: BTreeMap<usize, Vec<u8>> = BTreeMap::new();
    let mut edits: BTreeMap<usize, Vec<Edit>> = BTreeMap::new();
    let mut new_uris: BTreeMap<usize, String> = BTreeMap::new();
    let mut new_views: BTreeMap<usize, usize> = BTreeMap::new();
    for (index, image) in images.iter().enumerate() {
        let name = image.get("name").and_then(Value::as_str).map_or_else(|| format!("image {index}"), |n| format!("image \"{n}\""));
        if let Some(uri) = image.get("uri").and_then(Value::as_str) {
            let Some((head, bytes)) = data_uri(uri) else { continue };
            match bytes.and_then(|b| shrink_embedded(&b, max)) {
                Ok(None) => {}
                Ok(Some(smaller)) => { new_uris.insert(index, format!("{head},{}", STANDARD.encode(smaller))); }
                Err(e) => { problems.insert(format!("{name}: {e}")); }
            }
            continue;
        }
        let Some(view_index) = index_of(image, "bufferView") else { continue };
        if new_views.contains_key(&view_index) {
            continue;
        }
        let view = views.get(view_index).ok_or("an image refers to missing data")?;
        let buffer_index = index_of(view, "buffer").ok_or("a buffer view has no buffer")?;
        let buffer = buffers.get(buffer_index).ok_or("a buffer view refers to a missing buffer")?;
        let range = byte_range(view).ok_or("a buffer view has an invalid range")?;
        let uri = buffer.get("uri").and_then(Value::as_str);
        let loaded;
        let content: &[u8] = match (uri, bin) {
            (None, Some(bin)) if buffer_index == 0 => bin,
            (None, _) => return Err("a buffer has no data".into()),
            (Some(uri), _) => match contents.entry(buffer_index) {
                std::collections::btree_map::Entry::Occupied(e) => e.into_mut(),
                std::collections::btree_map::Entry::Vacant(e) => match data_uri(uri) {
                    Some((_, bytes)) => e.insert(bytes?),
                    None => match external(uri) {
                        Some(bytes) => { loaded = bytes; &loaded }
                        None => continue,
                    },
                },
            },
        };
        let bytes = content.get(range.clone()).ok_or("an image lies outside its buffer")?;
        match shrink_embedded(bytes, max) {
            Ok(None) => {}
            Err(e) => { problems.insert(format!("{name}: {e}")); }
            // The .bin may be shared by several models.
            Ok(Some(_)) if uri.is_some_and(|u| data_uri(u).is_none()) => {
                problems.insert(format!("{name} is stored in a separate .bin file; export the model as .glb"));
            }
            Ok(Some(smaller)) => {
                new_views.insert(view_index, smaller.len());
                edits.entry(buffer_index).or_default().push(Edit { range, data: smaller });
            }
        }
    }
    if new_uris.is_empty() && edits.is_empty() {
        return Ok(Rewritten { json: None, bin: None, problems });
    }
    check_references(&document, &new_views)?;

    let mut top: Object = serde_json::from_slice(json).map_err(invalid)?;
    let mut new_bin = None;
    if !edits.is_empty() {
        let mut raw_buffers: Vec<Object> = parse(&top, "buffers")?;
        let mut shifts: BTreeMap<usize, Vec<Shift>> = BTreeMap::new();
        for (buffer_index, mut edits) in edits {
            edits.sort_by_key(|e| e.range.start);
            if edits.windows(2).any(|w| w[0].range.end > w[1].range.start) {
                return Err("images overlap in the buffer".into());
            }
            let declared = index_of(&buffers[buffer_index], "byteLength").ok_or("a buffer has no length")?;
            let source = contents.get(&buffer_index).map(Vec::as_slice).or(bin).unwrap_or_default();
            // A binary chunk may be longer than its buffer because of padding.
            let source = source.get(..declared).ok_or("a buffer is shorter than declared")?;
            if edits.last().is_some_and(|e| e.range.end > declared) {
                return Err("an image lies outside its buffer".into());
            }
            let mut out = Vec::with_capacity(source.len());
            let mut copied = 0;
            for Edit { range, data } in edits {
                out.extend(&source[copied..range.start]);
                out.extend(data);
                while out.len() % 8 != range.end % 8 {
                    out.push(0);
                }
                copied = range.end;
                shifts.entry(buffer_index).or_default().push(Shift { old: range, new_end: out.len() });
            }
            out.extend(&source[copied..]);
            raw_buffers[buffer_index].insert("byteLength".into(), raw(&out.len())?);
            if let Some(uri) = buffers[buffer_index].get("uri").and_then(Value::as_str) {
                let head = data_uri(uri).ok_or("a buffer cannot be rewritten")?.0;
                raw_buffers[buffer_index].insert("uri".into(), raw(&format!("{head},{}", STANDARD.encode(out)))?);
            } else {
                new_bin = Some(out);
            }
        }
        top.insert("buffers".into(), raw(&raw_buffers)?);
        let mut raw_views: Vec<Object> = parse(&top, "bufferViews")?;
        for (index, (raw_view, view)) in raw_views.iter_mut().zip(views).enumerate() {
            move_range(raw_view, view, &shifts, new_views.get(&index).copied())?;
            // Compressed geometry (EXT_meshopt_compression) names its own stretch of a buffer.
            let Some(extensions) = view.get("extensions").and_then(Value::as_object) else { continue };
            let mut raw_extensions: Object = parse(raw_view, "extensions")?;
            for (name, extension) in extensions.iter().filter(|(_, e)| e.get("buffer").is_some()) {
                let mut raw_extension: Object = parse(&raw_extensions, name)?;
                move_range(&mut raw_extension, extension, &shifts, None)?;
                raw_extensions.insert(name.clone(), raw(&raw_extension)?);
            }
            raw_view.insert("extensions".into(), raw(&raw_extensions)?);
        }
        top.insert("bufferViews".into(), raw(&raw_views)?);
    }
    if !new_uris.is_empty() {
        let mut raw_images: Vec<Object> = parse(&top, "images")?;
        for (index, uri) in new_uris {
            raw_images[index].insert("uri".into(), raw(&uri)?);
        }
        top.insert("images".into(), raw(&raw_images)?);
    }
    Ok(Rewritten { json: Some(serde_json::to_vec(&top).map_err(invalid)?), bin: new_bin, problems })
}

/// Images inside models are PNG, JPEG or WebP. KTX2 cannot be re-encoded here, but its header has the size.
fn shrink_embedded(data: &[u8], max: u32) -> Result<Option<Vec<u8>>> {
    if data.starts_with(b"\xABKTX 20\xBB\r\n\x1A\n") {
        let side = |at: usize| data.get(at..at + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        let (width, height) = (side(20), side(24));
        return if width.max(height) > max { Err(format!("KTX2 images are not scaled down ({width}x{height})")) } else { Ok(None) };
    }
    shrink_texture("", data, max)
}

/// `("data:image/png;base64", bytes)`, or None when the URI names a file.
fn data_uri(uri: &str) -> Option<(&str, Result<Vec<u8>>)> {
    if !uri.get(..5)?.eq_ignore_ascii_case("data:") {
        return None;
    }
    let (head, body) = uri.split_once(',')?;
    let bytes = if head.ends_with(";base64") { STANDARD.decode(body).map_err(|e| format!("invalid base64 data: {e}")) } else { Err("unsupported data URI".into()) };
    Some((head, bytes))
}

fn index_of(object: &Value, key: &str) -> Option<usize> {
    object.get(key)?.as_u64().and_then(|n| usize::try_from(n).ok())
}

fn byte_range(object: &Value) -> Option<Range<usize>> {
    let start = if object.get("byteOffset").is_some() { index_of(object, "byteOffset")? } else { 0 };
    Some(start..start.checked_add(index_of(object, "byteLength")?)?)
}

/// Updates the offset of a stretch of a buffer; `new_length` is given for a resized image.
fn move_range(raw_object: &mut Object, object: &Value, shifts: &BTreeMap<usize, Vec<Shift>>, new_length: Option<usize>) -> Result<()> {
    let buffer = index_of(object, "buffer").ok_or("a buffer view has no buffer")?;
    let Some(shifts) = shifts.get(&buffer) else { return Ok(()) };
    let range = byte_range(object).ok_or("a buffer view has an invalid range")?;
    if new_length.is_none() && shifts.iter().any(|s| s.old.start < range.end && range.start < s.old.end) {
        return Err("an image shares its data with something else".into());
    }
    let start = shifts.iter().rev().find(|s| s.old.end <= range.start).map_or(range.start, |s| s.new_end + (range.start - s.old.end));
    if start != range.start {
        raw_object.insert("byteOffset".into(), raw(&start)?);
    }
    if let Some(length) = new_length {
        raw_object.insert("byteLength".into(), raw(&length)?);
    }
    Ok(())
}

fn raw<T: serde::Serialize>(value: &T) -> Result<Box<RawValue>> {
    to_raw_value(value).map_err(|e| e.to_string())
}

fn parse<T: serde::de::DeserializeOwned>(object: &Object, key: &str) -> Result<T> {
    serde_json::from_str(object.get(key).ok_or("the glTF data is incomplete")?.get()).map_err(|e| format!("the glTF data is unusual: {e}"))
}

/// Resized views may be used by images only, and buffers may be addressed only from places `rewrite` updates.
fn check_references(document: &Value, resized: &BTreeMap<usize, usize>) -> Result<()> {
    fn walk(value: &Value, path: &mut Vec<String>, resized: &BTreeMap<usize, usize>) -> Result<()> {
        match value {
            Value::Object(map) => {
                let top = path.first().map(String::as_str);
                if index_of(value, "bufferView").is_some_and(|v| resized.contains_key(&v)) && !(top == Some("images") && path.len() == 2) {
                    return Err("an image shares its data with something else".into());
                }
                if map.get("buffer").is_some_and(Value::is_number) && !(top == Some("bufferViews") && (path.len() == 2 || (path.len() == 4 && path[2] == "extensions"))) {
                    return Err("an unknown extension addresses the buffers directly".into());
                }
                for (key, value) in map {
                    // Free-form application data, not references.
                    if key != "extras" {
                        path.push(key.clone());
                        walk(value, path, resized)?;
                        path.pop();
                    }
                }
            }
            Value::Array(items) => {
                for (index, value) in items.iter().enumerate() {
                    path.push(index.to_string());
                    walk(value, path, resized)?;
                    path.pop();
                }
            }
            _ => {}
        }
        Ok(())
    }
    walk(document, &mut Vec::new(), resized)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
    use std::io::Cursor;

    fn picture(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let image = RgbaImage::from_fn(width, height, |x, _| if x < width / 2 { Rgba([255, 0, 0, 255]) } else { Rgba([0, 0, 255, 255]) });
        let image = DynamicImage::ImageRgba8(image);
        let image = if format == ImageFormat::Jpeg { DynamicImage::ImageRgb8(image.into_rgb8()) } else { image };
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    fn glb(json: &str, bin: &[u8]) -> Vec<u8> {
        let mut json = json.as_bytes().to_vec();
        json.resize(json.len().next_multiple_of(4), b' ');
        let mut bin = bin.to_vec();
        bin.resize(bin.len().next_multiple_of(4), 0);
        let mut out = b"glTF\x02\0\0\0".to_vec();
        out.extend((28 + json.len() as u32 + bin.len() as u32).to_le_bytes());
        for (kind, chunk) in [(b"JSON", json), (b"BIN\0", bin)] {
            out.extend((chunk.len() as u32).to_le_bytes());
            out.extend(kind);
            out.extend(chunk);
        }
        out
    }

    fn split(file: &[u8]) -> (Value, Vec<u8>) {
        let word = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(word(8), file.len());
        let json = word(12);
        assert!(json % 4 == 0 && word(20 + json) % 4 == 0 && 28 + json + word(20 + json) == file.len());
        (serde_json::from_slice(&file[20..20 + json]).unwrap(), file[28 + json..].to_vec())
    }

    fn view<'a>(json: &Value, bin: &'a [u8], index: usize) -> &'a [u8] {
        &bin[byte_range(&json["bufferViews"][index]).unwrap()]
    }

    const NONE: &dyn Fn(&str) -> Option<Vec<u8>> = &|_| None;

    /// Geometry around two images, the first at offset 0; WebP through EXT_texture_webp; meshopt data behind the images.
    fn sample() -> (Vec<u8>, Vec<Vec<u8>>) {
        let parts = vec![picture(64, 32, ImageFormat::Png), (0..=255).collect(), picture(20, 40, ImageFormat::WebP), (0..36).rev().collect(), picture(8, 8, ImageFormat::Jpeg), vec![7; 50]];
        let (mut bin, mut views) = (Vec::new(), Vec::new());
        for part in &parts {
            bin.resize(bin.len().next_multiple_of(8), 0xEE);
            views.push(if bin.is_empty() { format!(r#"{{"buffer":0,"byteLength":{}}}"#, part.len()) } else { format!(r#"{{"buffer":0,"byteOffset":{},"byteLength":{}}}"#, bin.len(), part.len()) });
            bin.extend(part);
        }
        let last = views.pop().unwrap();
        views.push(format!(r#"{{"buffer":1,"byteLength":96,"byteStride":12,"extensions":{{"EXT_meshopt_compression":{},"mode":"ATTRIBUTES","count":8}}}}}}"#, last.trim_end_matches('}')));
        let json = format!(
            r#"{{"asset":{{"version":"2.0"}},"nodes":[{{"translation":[0.10000000000000000555,1e-7,3.0]}}],"buffers":[{{"byteLength":{}}},{{"byteLength":96,"extensions":{{"EXT_meshopt_compression":{{"fallback":true}}}}}}],"bufferViews":[{}],
            "images":[{{"bufferView":0,"mimeType":"image/png"}},{{"bufferView":2,"mimeType":"image/webp"}},{{"bufferView":4,"mimeType":"image/jpeg"}},{{"bufferView":0,"mimeType":"image/png"}}],
            "textures":[{{"source":0,"extensions":{{"EXT_texture_webp":{{"source":1}}}}}}],"accessors":[{{"bufferView":1}},{{"bufferView":3}}]}}"#,
            bin.len(), views.join(","));
        (glb(&json, &bin), parts)
    }

    #[test]
    fn glb_images_shrink_and_everything_else_is_identical() {
        let (file, parts) = sample();
        let (out, problem) = shrink(&file, 16, NONE);
        assert_eq!(problem, None);
        let out = out.unwrap();
        assert!(String::from_utf8_lossy(&out).contains("[0.10000000000000000555,1e-7,3.0]"), "numbers keep their spelling");
        let ((before, _), (json, bin)) = (split(&file), split(&out));
        for (index, size, format) in [(0, (16, 8), ImageFormat::Png), (2, (8, 16), ImageFormat::WebP)] {
            let data = view(&json, &bin, index);
            assert_eq!(image::guess_format(data).unwrap(), format);
            let image = image::load_from_memory(data).unwrap().into_rgba8();
            assert_eq!(image.dimensions(), size);
            for (x, expected) in [(1, [255u8, 0, 0, 255]), (size.0 - 2, [0, 0, 255, 255])] {
                let found = image.get_pixel(x, 1).0;
                assert!(found[3] == 255 && found.iter().zip(expected).all(|(a, b)| a.abs_diff(b) <= 1), "{found:?}");
            }
        }
        for index in [1, 3, 4] {
            assert_eq!(view(&json, &bin, index), parts[index], "view {index}");
        }
        let compressed = &json["bufferViews"][5]["extensions"]["EXT_meshopt_compression"];
        assert_eq!(&bin[byte_range(compressed).unwrap()], parts[5]);
        assert_eq!(byte_range(&json["bufferViews"][5]), Some(0..96));
        for index in 0..5 {
            assert_eq!(byte_range(&json["bufferViews"][index]).unwrap().start % 8, 0);
        }
        assert!(bin.len() - index_of(&json["buffers"][0], "byteLength").unwrap() < 4);
        for key in ["asset", "nodes", "images", "textures", "accessors"] {
            assert_eq!(json[key], before[key], "{key}");
        }
        assert_eq!(shrink(&out, 16, NONE), (None, None), "a second pass finds nothing to do");
        assert_eq!(shrink(&file, 64, NONE), (None, None));
        assert_eq!(shrink(&file, 0, NONE), (None, None));
    }

    #[test]
    fn unexpected_structures_are_left_alone_with_a_reason() {
        let png = picture(64, 64, ImageFormat::Png);
        let n = png.len();
        let model = |views: &str, rest: &str| glb(&format!(r#"{{"buffers":[{{"byteLength":{n}}}],"bufferViews":[{{"buffer":0,"byteLength":{n}}}{views}],"images":[{{"bufferView":0}}]{rest}}}"#), &png);
        assert!(shrink(&model("", ""), 16, NONE).0.is_some());
        for (file, reason) in [
            (model("", r#","accessors":[{"bufferView":0}]"#), "shares"),
            (model(r#",{"buffer":0,"byteOffset":8,"byteLength":8}"#, ""), "shares"),
            (model("", r#","extensions":{"X":{"buffer":0,"byteOffset":4}}"#), "unknown extension"),
            (model("", "")[..200].to_vec(), "damaged"),
            (glb(r#"{"buffers":[{"byteLength":4}],"bufferViews":[{"buffer":0,"byteLength":99}],"images":[{"bufferView":0}]}"#, &[0; 4]), "outside"),
            (glb(r#"{"images":[{"bufferView":3}]}"#, &[0; 4]), "missing"),
            (glb("{", &[]), "invalid"),
            ([&b"glTF\x01\0\0\0"[..], &[0; 12]].concat(), "version 2"),
        ] {
            let (out, problem) = shrink(&file, 16, NONE);
            assert!(out.is_none() && problem.as_deref().is_some_and(|p| p.contains(reason)), "{reason}: {problem:?}");
        }
    }

    #[test]
    fn images_that_cannot_be_resized_do_not_stop_the_others() {
        let mut ktx = b"\xABKTX 20\xBB\r\n\x1A\n".to_vec();
        for word in [0u32, 1, 512, 256] {
            ktx.extend(word.to_le_bytes());
        }
        let png = picture(64, 64, ImageFormat::Png);
        let bin = [&ktx[..], &[0; 4], &png].concat();
        let json = format!(r#"{{"buffers":[{{"byteLength":{}}}],"bufferViews":[{{"buffer":0,"byteLength":28}},{{"buffer":0,"byteOffset":32,"byteLength":{}}}],"images":[{{"name":"Rock","bufferView":0}},{{"bufferView":1}}]}}"#, bin.len(), png.len());
        let (out, problem) = shrink(&glb(&json, &bin), 16, NONE);
        let (json, bin) = split(&out.unwrap());
        assert_eq!(view(&json, &bin, 0), &ktx[..]);
        assert_eq!(image::load_from_memory(view(&json, &bin, 1)).unwrap().width(), 16);
        assert_eq!(problem.unwrap(), "image \"Rock\": KTX2 images are not scaled down (512x256)");
    }

    #[test]
    fn text_gltf_handles_data_uris_and_reports_separate_files() {
        let png = picture(64, 64, ImageFormat::Png);
        let bin = [&png[..], b"geometry"].concat();
        let json = |uri: &str| format!(r#"{{"buffers":[{{"byteLength":{0},"uri":"{uri}"}}],"bufferViews":[{{"buffer":0,"byteLength":{1}}},{{"buffer":0,"byteOffset":{1},"byteLength":8}}],"images":[{{"bufferView":0}},{{"uri":"data:image/png;base64,{2}"}},{{"uri":"a.png"}}]}}"#, bin.len(), png.len(), STANDARD.encode(&png));
        let (out, problem) = shrink(json(&format!("data:application/octet-stream;base64,{}", STANDARD.encode(&bin))).as_bytes(), 16, NONE);
        assert_eq!(problem, None);
        let out: Value = serde_json::from_slice(&out.unwrap()).unwrap();
        let decode = |v: &Value| data_uri(v["uri"].as_str().unwrap()).unwrap().1.unwrap();
        let buffer = decode(&out["buffers"][0]);
        assert_eq!(index_of(&out["buffers"][0], "byteLength"), Some(buffer.len()));
        assert_eq!(view(&out, &buffer, 1), b"geometry");
        for image in [view(&out, &buffer, 0), &decode(&out["images"][1])] {
            assert_eq!(image::load_from_memory(image).unwrap().width(), 16);
        }
        assert_eq!(out["images"][2]["uri"], "a.png");

        let (out, problem) = shrink(json("model.bin").as_bytes(), 16, &|uri| (uri == "model.bin").then(|| bin.clone()));
        assert!(problem.unwrap().contains("separate .bin"));
        let out: Value = serde_json::from_slice(&out.unwrap()).unwrap();
        assert_eq!(out["buffers"][0]["uri"], "model.bin");
        assert_eq!(byte_range(&out["bufferViews"][0]), Some(0..png.len()));
    }
}
