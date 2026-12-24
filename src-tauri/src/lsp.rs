//! Runs the bundled native TypeScript language server and relays JSON-RPC messages.
use crate::error::{AppError, AppResult};
use std::path::Path;
use std::process::Stdio;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, Command};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

const MAX_MESSAGE: usize = 256 * 1024 * 1024;
/// Synthetic notification telling the client that the server is gone.
const EXITED: &str = r#"{"jsonrpc":"2.0","method":"$/studio/exited"}"#;

pub fn encode(message: &str) -> Vec<u8> {
    let mut frame = format!("Content-Length: {}\r\n\r\n", message.len()).into_bytes();
    frame.extend_from_slice(message.as_bytes());
    frame
}

/// Incremental `Content-Length` decoder. Lengths are bytes, and chunks may split anywhere.
#[derive(Default)]
pub struct Decoder {
    buffer: Vec<u8>,
}
impl Decoder {
    pub fn push(&mut self, chunk: &[u8]) {
        self.buffer.extend_from_slice(chunk);
    }
    pub fn next_message(&mut self) -> Result<Option<String>, String> {
        let Some(header_end) = self.buffer.windows(4).position(|w| w == b"\r\n\r\n") else {
            return if self.buffer.len() > 64 * 1024 { Err("header too long".into()) } else { Ok(None) };
        };
        let header = std::str::from_utf8(&self.buffer[..header_end]).map_err(|e| e.to_string())?;
        let length = header
            .lines()
            .filter_map(|l| l.split_once(':'))
            .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
            .and_then(|(_, value)| value.trim().parse::<usize>().ok())
            .filter(|n| *n <= MAX_MESSAGE)
            .ok_or("missing or invalid Content-Length")?;
        let (start, end) = (header_end + 4, header_end + 4 + length);
        if self.buffer.len() < end {
            return Ok(None);
        }
        let message = String::from_utf8(self.buffer[start..end].to_vec()).map_err(|e| e.to_string())?;
        self.buffer.drain(..end);
        Ok(Some(message))
    }
}

pub struct LspSession {
    pub id: u32,
    child: Child,
    outgoing: UnboundedSender<String>,
}
impl LspSession {
    /// Must be called inside the async runtime.
    pub fn start(id: u32, exe: &Path, root: &Path, channel: Channel<String>) -> AppResult<Self> {
        let mut command = Command::new(exe);
        command.args(["--lsp", "--stdio"]).current_dir(root).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| AppError::new("io", format!("Could not start the TypeScript language server ({}): {e}", exe.display())))?;
        let mut stdin = child.stdin.take().ok_or_else(|| AppError::internal("no stdin"))?;
        let mut stdout = child.stdout.take().ok_or_else(|| AppError::internal("no stdout"))?;

        // One writer task fed by a queue keeps messages whole and in order.
        let (outgoing, mut queue) = unbounded_channel::<String>();
        tokio::spawn(async move {
            while let Some(message) = queue.recv().await {
                if stdin.write_all(&encode(&message)).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            let mut decoder = Decoder::default();
            let mut chunk = vec![0; 64 * 1024];
            'read: while let Ok(n @ 1..) = stdout.read(&mut chunk).await {
                decoder.push(&chunk[..n]);
                loop {
                    match decoder.next_message() {
                        Ok(Some(message)) => {
                            if channel.send(message).is_err() {
                                break 'read;
                            }
                        }
                        Ok(None) => break,
                        Err(e) => {
                            eprintln!("language server sent an invalid frame: {e}");
                            break 'read;
                        }
                    }
                }
            }
            let _ = channel.send(EXITED.into());
        });
        Ok(Self { id, child, outgoing })
    }
    pub fn send(&self, message: String) -> AppResult<()> {
        self.outgoing.send(message).map_err(|_| AppError::new("io", "The language server is not running."))
    }
}
impl Drop for LspSession {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_survive_byte_by_byte_delivery() {
        let messages = ["{\"a\":\"é漢🎮\"}", "{}", "{\"b\":\"\\r\\n\\r\\n\"}"];
        let mut stream: Vec<u8> = messages.iter().flat_map(|m| encode(m)).collect();
        stream.extend(b"Content-Type: x\r\ncontent-length: 2\r\n\r\n[]");
        let mut decoder = Decoder::default();
        let mut got = vec![];
        for byte in stream {
            decoder.push(&[byte]);
            while let Some(m) = decoder.next_message().unwrap() {
                got.push(m);
            }
        }
        assert_eq!(got, [messages[0], messages[1], messages[2], "[]"]);
    }
    #[test]
    fn length_is_in_bytes() {
        assert_eq!(encode("é"), b"Content-Length: 2\r\n\r\n\xc3\xa9");
    }
    /// Talks to the real server from node_modules; skipped where it is not installed.
    #[tokio::test]
    async fn real_server_answers_and_dies_with_the_session() {
        let store = Path::new(env!("CARGO_MANIFEST_DIR")).join("../node_modules/.pnpm");
        let exe = std::fs::read_dir(store).into_iter().flatten().flatten().find_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let package = name.strip_prefix("@typescript+")?.split('@').next()?.to_string();
            let lib = e.path().join("node_modules/@typescript").join(package).join("lib");
            [lib.join("tsc.exe"), lib.join("tsc")].into_iter().find(|p| p.is_file())
        });
        let Some(exe) = exe else { return eprintln!("skipped: native TypeScript is not installed") };
        let dir = tempfile::tempdir().unwrap();
        let (tx, mut rx) = unbounded_channel::<String>();
        let channel = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                let _ = tx.send(serde_json::from_str(&json).unwrap());
            }
            Ok(())
        });
        let session = LspSession::start(1, &exe, dir.path(), channel).unwrap();
        session.send(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}"#.into()).unwrap();
        let mut wait_for = async |needle: &str| {
            tokio::time::timeout(std::time::Duration::from_secs(20), async {
                while !rx.recv().await.expect("channel open").contains(needle) {}
            })
            .await
            .unwrap_or_else(|_| panic!("no {needle}"));
        };
        wait_for("completionProvider").await;
        drop(session);
        wait_for("$/studio/exited").await;
    }
    #[test]
    fn rejects_bad_headers() {
        let mut decoder = Decoder::default();
        decoder.push(b"Nope: 1\r\n\r\n{}");
        assert!(decoder.next_message().is_err());
    }
}
