//! Texture thumbnails.
use crate::{files, paths, AssetType, Project, ProjectError, Result};
use image::{ImageFormat, ImageReader};
use std::{fs, io::Cursor};

pub fn thumbnail(project: &Project, path: &str, size: u32) -> Result<Vec<u8>> {
    if paths::asset_type(path, false) != AssetType::Texture {
        return Err(ProjectError::InvalidInput(format!("{path} is not an image")));
    }
    let size = size.clamp(16, 512);
    let full = project.resolve(path)?;
    let meta = fs::metadata(&full).map_err(|_| ProjectError::NotFound(path.to_string()))?;
    let cache = project.root().join(".studio/cache/thumbs");
    let key = files::hash(format!("{size}|{path}").as_bytes())[..32].to_string();
    let cached = cache.join(format!("{key}-{}-{}.png", files::modified_ms(&meta), meta.len()));
    if let Ok(bytes) = fs::read(&cached) {
        return Ok(bytes);
    }

    let bad = |e: image::ImageError| ProjectError::InvalidInput(format!("{path}: {e}"));
    let mut reader = ImageReader::new(Cursor::new(project.read(path)?));
    // The content decides; the extension is the fallback because TGA has no signature.
    if let Ok(format) = ImageFormat::from_path(&full) {
        reader.set_format(format);
    }
    let image = reader.with_guessed_format()?.decode().map_err(bad)?;
    let image = if image.width().max(image.height()) > size { image.thumbnail(size, size) } else { image };
    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(image.into_rgba8()).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).map_err(bad)?;

    // The cache is an optimisation: drop this image's older versions, store the new one, ignore failures.
    for old in fs::read_dir(&cache).into_iter().flatten().flatten() {
        if old.file_name().to_string_lossy().starts_with(&key) {
            let _ = fs::remove_file(old.path());
        }
    }
    let _ = files::atomic_write(&cached, &png);
    Ok(png)
}
