//! `pack <player exe | -> <out> <folder>`: packs a folder for testing. `.html/.js/.json/.css/.wasm` files that end in `.br` are
//! stored as Brotli under their name without the suffix.
use std::path::{Path, PathBuf};
use studio_pak::{write_executable, write_pak, Encoding, PakEntry};

fn collect(root: &Path, dir: &Path, out: &mut Vec<PakEntry>) -> std::io::Result<()> {
    for e in std::fs::read_dir(dir)? {
        let p = e?.path();
        if p.is_dir() { collect(root, &p, out)?; continue }
        let path = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        let (path, encoding) = match path.strip_suffix(".br") { Some(s) => (s.to_owned(), Encoding::Brotli), None => (path, Encoding::Identity) };
        out.push(PakEntry { path, encoding, data: std::fs::read(&p)? });
    }
    Ok(())
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<PathBuf> = std::env::args_os().skip(1).map(Into::into).collect();
    let [exe, out, folder] = args.as_slice() else { return Err("usage: pack <player exe | -> <out> <folder>".into()) };
    let mut entries = Vec::new();
    collect(folder, folder, &mut entries)?;
    if exe.as_os_str() == "-" { write_pak(out, &entries)? } else { write_executable(exe, out, &entries)? }
    Ok(())
}
