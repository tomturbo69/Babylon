//! Calls that only the editor window can answer: sent to it as an event, answered by the `mcp_reply` command.
use parking_lot::Mutex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::sync::oneshot;

type Outcome = Result<Value, String>;

pub struct Bridge {
    pending: Mutex<HashMap<u64, oneshot::Sender<Outcome>>>,
    next: AtomicU64,
    pub timeout: Duration,
}
impl Default for Bridge {
    fn default() -> Self {
        Self { pending: Mutex::default(), next: AtomicU64::new(1), timeout: Duration::from_secs(60) }
    }
}

/// Forgets the call however waiting for it ends: an answer, the timeout, or the client hanging up.
struct Waiting<'a>(&'a Bridge, u64);
impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().remove(&self.1);
    }
}

impl Bridge {
    /// `send` delivers the call under the given id; its error (no window) is the outcome.
    pub async fn call(&self, send: impl FnOnce(u64) -> Result<(), String>) -> Outcome {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (answer, answered) = oneshot::channel();
        self.pending.lock().insert(id, answer);
        let _waiting = Waiting(self, id);
        send(id)?;
        match tokio::time::timeout(self.timeout, answered).await {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(_)) => Err("The editor dropped the request.".into()),
            Err(_) => Err(format!("The editor did not answer within {} seconds. It may be busy or showing a dialog.", self.timeout.as_secs().max(1))),
        }
    }
    /// False if nobody waits for `id` any more.
    pub fn reply(&self, id: u64, outcome: Outcome) -> bool {
        self.pending.lock().remove(&id).is_some_and(|answer| answer.send(outcome).is_ok())
    }
    #[cfg(test)]
    pub fn waiting(&self) -> usize {
        self.pending.lock().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn run<T>(f: impl std::future::Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
    }

    #[test]
    fn answers_reach_their_call() {
        run(async {
            let bridge = Arc::new(Bridge::default());
            let (ids, mut sent) = tokio::sync::mpsc::unbounded_channel();
            let calls: Vec<_> = (0..3)
                .map(|_| {
                    let (bridge, ids) = (bridge.clone(), ids.clone());
                    tokio::spawn(async move { bridge.call(|id| ids.send(id).map_err(|e| e.to_string())).await })
                })
                .collect();
            let mut seen = vec![];
            for _ in 0..3 {
                seen.push(sent.recv().await.unwrap());
            }
            assert_eq!(bridge.waiting(), 3);
            // Answered in another order than asked.
            assert!(bridge.reply(seen[2], Err("no scene".into())));
            assert!(bridge.reply(seen[0], Ok(json!({ "n": seen[0] }))));
            assert!(bridge.reply(seen[1], Ok(json!({ "n": seen[1] }))));
            assert!(!bridge.reply(seen[1], Ok(json!(1))), "only once");
            let mut outcomes = vec![];
            for call in calls {
                outcomes.push(call.await.unwrap());
            }
            assert_eq!(outcomes.iter().filter(|o| **o == Err("no scene".into())).count(), 1);
            assert_eq!(outcomes.iter().filter(|o| o.is_ok()).count(), 2);
            assert_eq!(bridge.waiting(), 0);
        });
    }
    #[test]
    fn silence_times_out_and_is_forgotten() {
        run(async {
            let bridge = Bridge { timeout: Duration::from_millis(40), ..Bridge::default() };
            let mut asked = 0;
            let error = bridge.call(|id| { asked = id; Ok(()) }).await.unwrap_err();
            assert!(error.contains("did not answer"), "{error}");
            assert_eq!(bridge.waiting(), 0);
            assert!(!bridge.reply(asked, Ok(json!(1))), "a late answer goes nowhere");
        });
    }
    #[test]
    fn no_window_fails_at_once() {
        run(async {
            let bridge = Bridge::default();
            assert_eq!(bridge.call(|_| Err("The editor window is closed.".into())).await, Err("The editor window is closed.".into()));
            assert_eq!(bridge.waiting(), 0);
        });
    }
    #[test]
    fn a_cancelled_call_is_forgotten() {
        run(async {
            let bridge = Arc::new(Bridge::default());
            let waiting = bridge.clone();
            let call = tokio::spawn(async move { waiting.call(|_| Ok(())).await });
            while bridge.waiting() == 0 {
                tokio::task::yield_now().await;
            }
            call.abort();
            let _ = call.await;
            assert_eq!(bridge.waiting(), 0);
        });
    }
}
