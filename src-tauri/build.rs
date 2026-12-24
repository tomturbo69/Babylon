fn main() {
    // tauri-build requires every bundled resource folder to exist, even for `cargo check` on a fresh clone.
    for dir in ["tsc", "types", "web-player", "player"] {
        let dir = std::path::Path::new("resources").join(dir);
        std::fs::create_dir_all(&dir).expect("create resource folder");
        let marker = dir.join(".keep");
        if !marker.exists() {
            std::fs::write(marker, "").expect("write resource marker");
        }
    }
    tauri_build::build()
}
