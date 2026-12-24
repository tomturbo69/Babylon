//! Icon and version information of an exported game.
use crate::process::diagnostic;
use crate::SETTINGS_FILE;
use editpe::constants::{LANGUAGE_ID_EN_US, RT_GROUP_ICON};
use editpe::types::{FixedFileInfo, VersionU16, VersionU32};
use editpe::{Image, ResourceEntry, ResourceEntryName, VersionInfo, VersionStringTable};
use image::{imageops::FilterType, DynamicImage, GenericImageView, ImageFormat, RgbaImage};
use serde_json::Value;
use std::error::Error;
use std::io::{Cursor, Write};
use std::path::Path;
use studio_compile::{Diagnostic, Severity};
use studio_project::Project;
use tempfile::NamedTempFile;

const SIZES: [u32; 8] = [256, 128, 64, 48, 40, 32, 24, 16];

/// A square RGBA image.
pub struct Icon(DynamicImage);

/// The icon named in the settings. A problem never stops the build.
pub fn load_icon(project: &Project, settings: &Value) -> (Option<Icon>, Option<Diagnostic>) {
    let Some(path) = settings.pointer("/build/icon").and_then(Value::as_str).filter(|p| !p.is_empty()) else { return (None, None) };
    let warning = |message: String| Some(diagnostic(SETTINGS_FILE, 1, 1, Severity::Warning, message));
    let data = match project.read(path) {
        Ok(data) => data,
        Err(e) => return (None, warning(format!("The game icon was left out: {e}"))),
    };
    let image = match image::load_from_memory(&data) {
        Ok(image) => image,
        Err(e) => return (None, warning(format!("The game icon {path} was left out: {e}"))),
    };
    let (width, height) = image.dimensions();
    if width == height {
        return (Some(Icon(image)), None);
    }
    let image = image.resize(256, 256, FilterType::Lanczos3).into_rgba8();
    let mut square = RgbaImage::new(256, 256);
    image::imageops::overlay(&mut square, &image, i64::from(256 - image.width()) / 2, i64::from(256 - image.height()) / 2);
    (Some(Icon(square.into())), warning(format!("The game icon {path} is {width}x{height}, not square, so it was padded.")))
}

impl Icon {
    pub fn png(&self, max: u32) -> image::ImageResult<Vec<u8>> {
        let mut out = Cursor::new(Vec::new());
        self.sized(self.0.width().min(max)).write_to(&mut out, ImageFormat::Png)?;
        Ok(out.into_inner())
    }

    fn sized(&self, size: u32) -> RgbaImage {
        if self.0.width() == size { self.0.to_rgba8() } else { self.0.resize_exact(size, size, FilterType::Lanczos3).into_rgba8() }
    }

    /// Every standard size up to the source's own. 256 px is stored as PNG, the rest as bitmaps, which all Windows APIs read.
    fn ico(&self) -> std::io::Result<Vec<u8>> {
        let mut dir = ico::IconDir::new(ico::ResourceType::Icon);
        for size in SIZES.into_iter().filter(|&s| s <= self.0.width().max(16)) {
            let image = ico::IconImage::from_rgba_data(size, size, self.sized(size).into_raw());
            dir.add_entry(if size == 256 { ico::IconDirEntry::encode_as_png(&image)? } else { ico::IconDirEntry::encode_as_bmp(&image)? });
        }
        let mut out = Vec::new();
        dir.write(&mut out)?;
        Ok(out)
    }
}

/// A copy of the player carrying the game's icon, name and version. None = use the player as it is; the diagnostic says why.
pub fn brand_executable(player: &Path, file_name: &str, settings: &Value, icon: Option<&Icon>) -> (Option<NamedTempFile>, Option<Diagnostic>) {
    if !player.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return (None, Some(diagnostic(SETTINGS_FILE, 1, 1, Severity::Info, "Icon and version information are only embedded in Windows executables.")));
    }
    match brand(player, file_name, settings, icon) {
        Ok(file) => (Some(file), None),
        Err(e) => (None, Some(diagnostic(SETTINGS_FILE, 1, 1, Severity::Warning, format!("The icon and version information could not be embedded: {e}")))),
    }
}

fn brand(player: &Path, file_name: &str, settings: &Value, icon: Option<&Icon>) -> Result<NamedTempFile, Box<dyn Error>> {
    let mut image = Image::parse(std::fs::read(player)?)?;
    let mut resources = image.resource_directory().cloned().unwrap_or_default();
    if let Some(icon) = icon {
        resources.remove_main_icon()?;
        resources.set_main_icon(icon.ico()?)?;
        // Numbered 1 rather than named, so that the player can load it for its window by ordinal.
        let groups = resources.root_mut().get_mut(ResourceEntryName::ID(RT_GROUP_ICON.into())).and_then(ResourceEntry::as_table_mut).ok_or("no icon group")?;
        let group = groups.remove(ResourceEntryName::from_string("MAINICON")).ok_or("no main icon")?;
        groups.insert(ResourceEntryName::ID(1), group);
    }
    resources.set_version_info(&version_info(file_name, settings))?;
    image.set_resource_directory(resources)?;
    let mut file = NamedTempFile::new()?;
    file.write_all(image.data())?;
    file.flush()?;
    Ok(file)
}

fn version_info(file_name: &str, settings: &Value) -> VersionInfo {
    // The whole resource is limited to 64 KB.
    let text = |key: &str, default: &str| -> String {
        settings.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(default).chars().filter(|c| *c != '\0').take(200).collect()
    };
    let (name, version) = (text("name", "Game"), text("version", "1.0.0"));
    let mut parts = version.split('.').map(|p| {
        let digits: String = p.chars().take_while(char::is_ascii_digit).collect();
        digits.parse::<u32>().unwrap_or(0).min(0xffff)
    });
    let mut pair = || (parts.next().unwrap_or(0) << 16) | parts.next().unwrap_or(0);
    let number = VersionU32 { major: pair(), minor: pair() };
    let strings = [
        ("FileDescription", name.as_str()), ("FileVersion", &version), ("InternalName", &name),
        ("OriginalFilename", file_name), ("ProductName", &name), ("ProductVersion", &version),
    ];
    VersionInfo {
        info: FixedFileInfo { file_version: number, product_version: number, ..Default::default() },
        // US English, UTF-16.
        strings: vec![VersionStringTable { key: "040904B0".into(), strings: strings.into_iter().map(|(k, v)| (k.to_owned(), v.to_owned())).collect() }],
        vars: vec![VersionU16 { major: LANGUAGE_ID_EN_US, minor: 1200 }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value { serde_json::json!({ "name": "Zażółć 🎮", "version": "2.13.4-beta" }) }
    fn icon(size: u32) -> Icon { Icon(RgbaImage::from_pixel(size, size, image::Rgba([200, 30, 60, 255])).into()) }

    /// The test binary is itself a real executable of this platform.
    #[cfg(windows)]
    #[test]
    fn embeds_icon_and_version_into_a_real_executable() {
        let host = std::env::current_exe().unwrap();
        let (file, problem) = brand_executable(&host, "Zażółć.exe", &settings(), Some(&icon(300)));
        assert!(problem.is_none(), "{problem:?}");
        let file = file.unwrap();
        let image = Image::parse_file(file.path()).unwrap();
        let resources = image.resource_directory().unwrap();
        let version = resources.get_version_info().unwrap().unwrap();
        let number = version.info.file_version;
        assert_eq!(({ number.major }, { number.minor }), ((2 << 16) | 13, 4 << 16));
        assert_eq!(version.strings[0].strings["ProductName"], "Zażółć 🎮");
        assert_eq!(version.strings[0].strings["FileVersion"], "2.13.4-beta");
        let group = resources.root().get(ResourceEntryName::ID(RT_GROUP_ICON.into())).unwrap().as_table().unwrap();
        assert!(group.get(ResourceEntryName::ID(1)).is_some());
        // Still loads and runs.
        let exe = file.into_temp_path();
        let copy = exe.with_extension("run.exe");
        std::fs::copy(&exe, &copy).unwrap();
        let run = std::process::Command::new(&copy).arg("--list").output().unwrap();
        std::fs::remove_file(&copy).unwrap();
        assert!(run.status.success());
    }

    #[test]
    fn icon_sizes_follow_the_source() {
        let sizes = |n| ico::IconDir::read(Cursor::new(icon(n).ico().unwrap())).unwrap().entries().iter().map(|e| e.width()).collect::<Vec<_>>();
        assert_eq!(sizes(512), SIZES);
        assert_eq!(sizes(50), [48, 40, 32, 24, 16]);
        assert_eq!(sizes(8), [16]);
    }

    #[test]
    fn unsuitable_players_are_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("p.exe");
        std::fs::write(&fake, b"MZ not really").unwrap();
        let (file, problem) = brand_executable(&fake, "x.exe", &settings(), None);
        assert!(file.is_none() && problem.unwrap().severity == Severity::Warning);
        let (file, problem) = brand_executable(&dir.path().join("player"), "x", &settings(), None);
        assert!(file.is_none() && problem.unwrap().severity == Severity::Info);
    }
}
