//! Read-only game archive, stand-alone (`game.pak`) or appended to an executable.
//!
//! ```text
//! [host executable bytes]                      only when appended
//! header   magic[8] version:u32 reserved:u32
//! data     entry bytes, back to back
//! index    count:u32 { path_len:u16 path encoding:u8 offset:u64 len:u64 blake3[32] }*
//! trailer  version:u32 index_offset:u64 index_len:u64 pak_len:u64 index_blake3[32] trailer_blake3[8] magic[8]
//! ```
//! Integers are little-endian and offsets are relative to the header. The trailer is found from the end of
//! the file, so an archive can follow any executable. Code signing appends a certificate after it, so the last
//! [`TRAILER_SEARCH`] bytes are searched rather than only the very end.
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

const HEADER_MAGIC: [u8; 8] = *b"BSTUDPAK";
const TRAILER_MAGIC: [u8; 8] = *b"BSTUDEND";
const VERSION: u32 = 1;
const HEADER_LEN: u64 = 16;
const TRAILER_LEN: usize = 4 + 8 * 3 + 32 + 8 + 8;
const TRAILER_SEARCH: u64 = 64 * 1024;
const MIN_ENTRY_LEN: usize = 2 + 1 + 8 + 8 + 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encoding { Identity, Brotli }
pub struct PakEntry { pub path: String, pub encoding: Encoding, pub data: Vec<u8> }

#[derive(Debug, thiserror::Error)]
pub enum PakError {
    #[error("{0}")] Io(#[from] io::Error),
    #[error("invalid pak: {0}")] Invalid(String),
}
fn invalid<T>(message: impl Into<String>) -> Result<T, PakError> { Err(PakError::Invalid(message.into())) }

/// Relative, forward slashes, no empty, `.` or `..` segments.
fn valid_path(path: &str) -> bool {
    path.len() <= u16::MAX as usize
        && !path.contains(['\\', '\0', ':'])
        && path.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

/// Writes a pak file, atomically.
pub fn write_pak(out: &Path, entries: &[PakEntry]) -> Result<(), PakError> { write_atomic(out, None, entries) }

/// Copies `exe` to `out` with the pak appended, atomically. A pak already in `exe` is replaced.
pub fn write_executable(exe: &Path, out: &Path, entries: &[PakEntry]) -> Result<(), PakError> { write_atomic(out, Some(exe), entries) }

fn write_atomic(out: &Path, exe: Option<&Path>, entries: &[PakEntry]) -> Result<(), PakError> {
    let dir = match out.parent() { Some(p) if !p.as_os_str().is_empty() => p, _ => Path::new(".") };
    let mut temp = tempfile::Builder::new().prefix(".pak-").tempfile_in(dir)?;
    {
        let mut w = BufWriter::with_capacity(1 << 20, temp.as_file_mut());
        if let Some(exe) = exe {
            let host_len = match Pak::open(exe)? { Some(p) => p.base, None => exe.metadata()?.len() };
            let copied = io::copy(&mut File::open(exe)?.take(host_len), &mut w)?;
            if copied != host_len { return invalid("executable changed while it was being copied") }
        }
        write_body(&mut w, entries)?;
        w.flush()?;
    }
    temp.as_file().sync_all()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = match exe { Some(e) => e.metadata()?.permissions().mode(), None => 0o644 };
        temp.as_file().set_permissions(std::fs::Permissions::from_mode(mode))?;
    }
    temp.persist(out).map_err(|e| e.error)?;
    Ok(())
}

fn write_body(w: &mut impl Write, entries: &[PakEntry]) -> Result<(), PakError> {
    let mut seen = std::collections::HashSet::new();
    let mut index = Vec::new();
    let count = u32::try_from(entries.len()).map_err(|_| PakError::Invalid("too many entries".into()))?;
    index.extend(count.to_le_bytes());
    w.write_all(&HEADER_MAGIC)?;
    w.write_all(&VERSION.to_le_bytes())?;
    w.write_all(&[0; 4])?;
    let mut offset = HEADER_LEN;
    for e in entries {
        if !valid_path(&e.path) { return invalid(format!("bad entry path {:?}", e.path)) }
        if !seen.insert(e.path.as_str()) { return invalid(format!("duplicate entry {:?}", e.path)) }
        let len = e.data.len() as u64;
        index.extend((e.path.len() as u16).to_le_bytes());
        index.extend(e.path.as_bytes());
        index.push(match e.encoding { Encoding::Identity => 0, Encoding::Brotli => 1 });
        index.extend(offset.to_le_bytes());
        index.extend(len.to_le_bytes());
        index.extend(blake3::hash(&e.data).as_bytes());
        w.write_all(&e.data)?;
        offset += len;
    }
    w.write_all(&index)?;

    let mut trailer = Vec::with_capacity(TRAILER_LEN);
    trailer.extend(VERSION.to_le_bytes());
    trailer.extend(offset.to_le_bytes());
    trailer.extend((index.len() as u64).to_le_bytes());
    trailer.extend((offset + index.len() as u64 + TRAILER_LEN as u64).to_le_bytes());
    trailer.extend(blake3::hash(&index).as_bytes());
    let check = blake3::hash(&trailer);
    trailer.extend(&check.as_bytes()[..8]);
    trailer.extend(TRAILER_MAGIC);
    w.write_all(&trailer)?;
    Ok(())
}

struct Record { encoding: Encoding, offset: u64, len: u64, hash: [u8; 32] }
/// An open archive. Only the index is held in memory; entries are read on demand, from any thread.
pub struct Pak { file: File, base: u64, index: HashMap<String, Record> }
pub struct PakFile { pub encoding: Encoding, pub data: Vec<u8> }

/// Bounds-checked little-endian cursor.
struct Cursor<'a>(&'a [u8]);
impl<'a> Cursor<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], PakError> {
        if n > self.0.len() { return invalid("truncated index") }
        let (head, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(head)
    }
    fn array<const N: usize>(&mut self) -> Result<[u8; N], PakError> { Ok(self.take(N)?.try_into().expect("length checked")) }
    fn u16(&mut self) -> Result<u16, PakError> { Ok(u16::from_le_bytes(self.array()?)) }
    fn u32(&mut self) -> Result<u32, PakError> { Ok(u32::from_le_bytes(self.array()?)) }
    fn u64(&mut self) -> Result<u64, PakError> { Ok(u64::from_le_bytes(self.array()?)) }
}

/// Finds the last intact trailer in `tail`, returning it with the offset just past it.
fn find_trailer(tail: &[u8]) -> Result<Option<(&[u8], usize)>, PakError> {
    let mut end = tail.len();
    while end >= TRAILER_MAGIC.len() {
        if tail[..end].ends_with(&TRAILER_MAGIC) {
            if end >= TRAILER_LEN {
                let t = &tail[end - TRAILER_LEN..end];
                let (body, rest) = t.split_at(TRAILER_LEN - 16);
                if blake3::hash(body).as_bytes()[..8] == rest[..8] { return Ok(Some((body, end))) }
            }
            // The magic can also occur by chance (the player's own code contains it), but not at the very end.
            if end == tail.len() { return invalid("damaged trailer") }
        }
        end -= 1;
    }
    Ok(None)
}

impl Pak {
    /// Opens a stand-alone pak or an executable with one appended. Ok(None) = no pak in the file.
    pub fn open(path: &Path) -> Result<Option<Self>, PakError> {
        let mut file = File::open(path)?;
        let file_len = file.metadata()?.len();
        let tail_len = file_len.min(TRAILER_SEARCH);
        file.seek(SeekFrom::Start(file_len - tail_len))?;
        let mut tail = vec![0; tail_len as usize];
        file.read_exact(&mut tail)?;
        let Some((body, end)) = find_trailer(&tail)? else {
            let mut magic = [0; 8];
            if file_len >= 8 && read_at(&file, &mut magic, 0).is_ok() && magic == HEADER_MAGIC { return invalid("file is truncated") }
            return Ok(None);
        };
        let pak_end = file_len - tail_len + end as u64;

        let mut c = Cursor(body);
        let version = c.u32()?;
        if version != VERSION { return invalid(format!("unsupported version {version}")) }
        let (index_offset, index_len, pak_len) = (c.u64()?, c.u64()?, c.u64()?);
        let index_hash: [u8; 32] = c.array()?;
        let expected = index_offset.checked_add(index_len).and_then(|n| n.checked_add(TRAILER_LEN as u64));
        if index_offset < HEADER_LEN || expected != Some(pak_len) || pak_len > pak_end { return invalid("inconsistent sizes") }
        let base = pak_end - pak_len;

        let mut header = [0; HEADER_LEN as usize];
        read_at(&file, &mut header, base)?;
        if header[..8] != HEADER_MAGIC || header[8..12] != VERSION.to_le_bytes() { return invalid("bad header") }

        let mut raw = vec![0; usize::try_from(index_len).map_err(|_| PakError::Invalid("index too large".into()))?];
        read_at(&file, &mut raw, base + index_offset)?;
        if *blake3::hash(&raw).as_bytes() != index_hash { return invalid("index checksum mismatch") }

        let mut c = Cursor(&raw);
        let count = c.u32()? as usize;
        if count > raw.len() / MIN_ENTRY_LEN { return invalid("impossible entry count") }
        let mut index = HashMap::with_capacity(count);
        for _ in 0..count {
            let path_len = c.u16()? as usize;
            let path = std::str::from_utf8(c.take(path_len)?).map_err(|_| PakError::Invalid("entry path is not UTF-8".into()))?;
            if !valid_path(path) { return invalid(format!("bad entry path {path:?}")) }
            let encoding = match c.array::<1>()?[0] { 0 => Encoding::Identity, 1 => Encoding::Brotli, n => return invalid(format!("unknown encoding {n}")) };
            let (offset, len, hash) = (c.u64()?, c.u64()?, c.array()?);
            if offset < HEADER_LEN || offset.checked_add(len).is_none_or(|e| e > index_offset) { return invalid(format!("entry {path:?} is out of bounds")) }
            if index.insert(path.to_owned(), Record { encoding, offset, len, hash }).is_some() { return invalid(format!("duplicate entry {path:?}")) }
        }
        if !c.0.is_empty() { return invalid("trailing index data") }
        Ok(Some(Self { file, base, index }))
    }

    /// Reads and verifies an entry. The data is still in its stored encoding.
    pub fn get(&self, path: &str) -> Result<Option<PakFile>, PakError> {
        let Some(r) = self.index.get(path) else { return Ok(None) };
        let data = self.read(r, 0, r.len)?;
        if *blake3::hash(&data).as_bytes() != r.hash { return invalid(format!("checksum mismatch in {path:?}")) }
        Ok(Some(PakFile { encoding: r.encoding, data }))
    }

    /// Encoding and stored length.
    pub fn info(&self, path: &str) -> Option<(Encoding, u64)> { self.index.get(path).map(|r| (r.encoding, r.len)) }

    /// Reads part of an entry as stored, clamped to its length. Cannot verify the checksum; meant for media seeking.
    pub fn read_range(&self, path: &str, start: u64, len: u64) -> Result<Option<Vec<u8>>, PakError> {
        let Some(r) = self.index.get(path) else { return Ok(None) };
        let start = start.min(r.len);
        self.read(r, start, len.min(r.len - start)).map(Some)
    }

    pub fn paths(&self) -> Vec<String> {
        let mut paths: Vec<_> = self.index.keys().cloned().collect();
        paths.sort();
        paths
    }

    fn read(&self, r: &Record, start: u64, len: u64) -> Result<Vec<u8>, PakError> {
        let mut data = vec![0; usize::try_from(len).map_err(|_| PakError::Invalid("entry too large".into()))?];
        read_at(&self.file, &mut data, self.base + r.offset + start)?;
        Ok(data)
    }
}

/// Positioned read that shares no cursor state between threads' results.
fn read_at(file: &File, buf: &mut [u8], offset: u64) -> io::Result<()> {
    #[cfg(unix)]
    { std::os::unix::fs::FileExt::read_exact_at(file, buf, offset) }
    #[cfg(windows)]
    {
        let mut done = 0;
        while done < buf.len() {
            match std::os::windows::fs::FileExt::seek_read(file, &mut buf[done..], offset + done as u64) {
                Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
                Ok(n) => done += n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn entries() -> Vec<PakEntry> {
        vec![
            PakEntry { path: "index.html".into(), encoding: Encoding::Identity, data: b"<h1>hi</h1>".to_vec() },
            PakEntry { path: "game/Assets/big.bin".into(), encoding: Encoding::Brotli, data: (0..200_000u32).map(|n| (n * 7) as u8).collect() },
            PakEntry { path: "empty".into(), encoding: Encoding::Identity, data: vec![] },
        ]
    }
    fn check(p: &Pak) {
        assert_eq!(p.paths(), ["empty", "game/Assets/big.bin", "index.html"]);
        for e in entries() {
            let f = p.get(&e.path).unwrap().unwrap();
            assert!(f.data == e.data && f.encoding == e.encoding);
        }
        assert!(p.get("missing").unwrap().is_none());
        assert_eq!(p.read_range("index.html", 4, 2).unwrap().unwrap(), b"hi");
        assert_eq!(p.read_range("index.html", 9, 500).unwrap().unwrap(), b"1>");
        assert!(p.read_range("index.html", 900, u64::MAX).unwrap().unwrap().is_empty());
    }

    #[test]
    fn standalone_and_threads() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("game.pak");
        write_pak(&out, &entries()).unwrap();
        let p = Pak::open(&out).unwrap().unwrap();
        std::thread::scope(|s| for _ in 0..8 { s.spawn(|| for _ in 0..20 { check(&p) }); });
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1, "no temp files left");
    }

    #[test]
    fn appended_signed_and_replaced() {
        let d = tempfile::tempdir().unwrap();
        let (exe, a, b) = (d.path().join("p.exe"), d.path().join("a.exe"), d.path().join("b.exe"));
        // Like the real player, the host contains the magic strings.
        let host = [&b"MZ"[..], &[9; 5000], &TRAILER_MAGIC, &HEADER_MAGIC, &[1; 300]].concat();
        fs::write(&exe, &host).unwrap();
        assert!(Pak::open(&exe).unwrap().is_none());
        write_executable(&exe, &a, &entries()).unwrap();
        assert!(fs::read(&a).unwrap().starts_with(&host));
        check(&Pak::open(&a).unwrap().unwrap());
        write_executable(&a, &b, &entries()).unwrap();
        assert_eq!(fs::read(&a).unwrap(), fs::read(&b).unwrap());
        let signed = [fs::read(&a).unwrap(), vec![0xAB; 12_000]].concat();
        fs::write(&a, signed).unwrap();
        check(&Pak::open(&a).unwrap().unwrap());
    }

    #[test]
    fn rejects_bad_paths() {
        let d = tempfile::tempdir().unwrap();
        for path in ["", "/a", "a//b", "../a", "a/..", "a\\b", "C:/a", "./a"] {
            let e = [PakEntry { path: path.into(), encoding: Encoding::Identity, data: vec![] }];
            assert!(write_pak(&d.path().join("x"), &e).is_err(), "{path}");
        }
        let two = || PakEntry { path: "a".into(), encoding: Encoding::Identity, data: vec![] };
        assert!(write_pak(&d.path().join("x"), &[two(), two()]).is_err());
        assert!(!d.path().join("x").exists());
    }

    #[test]
    fn damage_never_panics_or_returns_wrong_data() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("game.pak");
        let small = [
            PakEntry { path: "a".into(), encoding: Encoding::Identity, data: b"hello".to_vec() },
            PakEntry { path: "b/c".into(), encoding: Encoding::Brotli, data: b"world".to_vec() },
        ];
        write_pak(&out, &small).unwrap();
        let good = fs::read(&out).unwrap();
        for i in 0..good.len() {
            let mut bad = good.clone();
            bad[i] ^= 0x41;
            fs::write(&out, &bad).unwrap();
            let detected = match Pak::open(&out) {
                Err(_) | Ok(None) => true,
                Ok(Some(p)) => p.get("a").is_err() || p.get("b/c").is_err(),
            };
            assert!(detected || (12..16).contains(&i), "flipped byte {i} went unnoticed"); // 12..16 is reserved
        }
        for n in 0..good.len() {
            fs::write(&out, &good[..n]).unwrap();
            assert!(!matches!(Pak::open(&out), Ok(Some(_))), "truncated to {n}");
        }
    }

    /// Correct checksums around hostile values.
    #[test]
    fn hostile_index() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("game.pak");
        let record = |path: &[u8], enc: u8, off: u64, len: u64| {
            [&(path.len() as u16).to_le_bytes()[..], path, &[enc], &off.to_le_bytes(), &len.to_le_bytes(), &[0; 32]].concat()
        };
        let craft = |index: Vec<u8>, index_len: u64, pak_len: u64| {
            let mut t = [&VERSION.to_le_bytes()[..], &HEADER_LEN.to_le_bytes(), &index_len.to_le_bytes(), &pak_len.to_le_bytes(), blake3::hash(&index).as_bytes()].concat();
            let h = blake3::hash(&t);
            t.extend(&h.as_bytes()[..8]);
            t.extend(TRAILER_MAGIC);
            fs::write(&out, [&HEADER_MAGIC[..], &VERSION.to_le_bytes(), &[0; 4], &index, &t].concat()).unwrap();
            Pak::open(&out)
        };
        let ok = |i: Vec<u8>| { let n = i.len() as u64; craft(i, n, HEADER_LEN + n + TRAILER_LEN as u64) };
        assert!(ok(0u32.to_le_bytes().to_vec()).unwrap().is_some());
        assert!(ok(u32::MAX.to_le_bytes().to_vec()).is_err());
        let one = |r: Vec<u8>| [1u32.to_le_bytes().to_vec(), r].concat();
        assert!(ok(one(record(b"a", 0, HEADER_LEN, 0))).unwrap().is_some());
        assert!(ok(one(record(b"a", 0, HEADER_LEN, 1))).is_err());
        assert!(ok(one(record(b"a", 0, u64::MAX, 2))).is_err());
        assert!(ok(one(record(b"a", 0, 0, 0))).is_err());
        assert!(ok(one(record(b"a", 9, HEADER_LEN, 0))).is_err());
        assert!(ok(one(record(b"../a", 0, HEADER_LEN, 0))).is_err());
        assert!(ok(one(record(&[0xff], 0, HEADER_LEN, 0))).is_err());
        assert!(craft(vec![0; 4], u64::MAX, 4).is_err());
        assert!(craft(vec![0; 4], u64::MAX - HEADER_LEN - TRAILER_LEN as u64, u64::MAX).is_err());
    }
}
