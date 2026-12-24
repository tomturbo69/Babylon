//! Gemini chat. The API key lives in the OS credential store and never reaches the webview or a log.
use crate::error::{blocking, AppError, AppResult};
use crate::state::config_file;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::AppHandle;

const DEFAULT_MODEL: &str = "gemini-3-flash-preview";
const BACKOFF_MS: [u64; 3] = [1000, 2000, 4000];

#[derive(Debug, Clone, Deserialize)]
pub struct AiMessage { pub role: String, pub text: String }
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig { pub model: String, pub has_key: bool }
#[derive(Serialize, Deserialize)]
struct Stored { model: String }

fn entry() -> AppResult<keyring::Entry> {
    keyring::Entry::new("BabylonUnity Studio", "gemini-api-key").map_err(AppError::internal)
}
fn load_key() -> AppResult<Option<String>> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::internal(format!("Could not read the credential store: {e}"))),
    }
}
fn load_model(app: &AppHandle) -> String {
    config_file(app, "ai.json").ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<Stored>(&b).ok()).map_or_else(|| DEFAULT_MODEL.into(), |s| s.model)
}
fn valid_model(model: &str) -> bool {
    !model.is_empty() && model.len() <= 100 && model.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !model.contains("..")
}

#[tauri::command]
pub async fn ai_config(app: AppHandle) -> AppResult<AiConfig> {
    blocking(move || Ok(AiConfig { model: load_model(&app), has_key: load_key()?.is_some() })).await
}

#[tauri::command]
pub async fn ai_configure(app: AppHandle, model: String, api_key: Option<String>) -> AppResult<AiConfig> {
    blocking(move || {
        let model = model.trim().to_string();
        if !valid_model(&model) {
            return Err(AppError::input("Invalid model name."));
        }
        match api_key.as_deref().map(str::trim) {
            None => {}
            Some("") => match entry()?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(e) => return Err(AppError::internal(e)),
            },
            Some(key) => entry()?.set_password(key).map_err(|e| AppError::internal(format!("Could not store the key: {e}")))?,
        }
        std::fs::write(config_file(&app, "ai.json")?, serde_json::to_vec(&Stored { model: model.clone() }).map_err(AppError::internal)?)?;
        Ok(AiConfig { model, has_key: load_key()?.is_some() })
    })
    .await
}

fn request_body(system: &str, messages: &[AiMessage]) -> Value {
    let contents: Vec<Value> = messages.iter().map(|m| json!({ "role": if m.role == "model" { "model" } else { "user" }, "parts": [{ "text": m.text }] })).collect();
    json!({ "contents": contents, "systemInstruction": { "parts": [{ "text": system }] } })
}

fn reply_text(response: &Value) -> AppResult<String> {
    let candidate = &response["candidates"][0];
    let text: String = candidate["content"]["parts"].as_array().into_iter().flatten().filter(|p| p["thought"] != true).filter_map(|p| p["text"].as_str()).collect();
    if text.is_empty() {
        let reason = response["promptFeedback"]["blockReason"].as_str().or(candidate["finishReason"].as_str()).unwrap_or("empty response");
        return Err(AppError::new("network", format!("Gemini returned no text ({reason}).")));
    }
    Ok(text)
}

#[tauri::command]
pub async fn ai_chat(app: AppHandle, system: String, messages: Vec<AiMessage>) -> AppResult<String> {
    let (key, model) = blocking(move || Ok((load_key()?, load_model(&app)))).await?;
    let key = key.ok_or_else(|| AppError::input("Add a Gemini API key in the assistant settings first."))?;
    let mut key = reqwest::header::HeaderValue::from_str(&key).map_err(|_| AppError::input("The stored API key contains invalid characters."))?;
    key.set_sensitive(true);
    let network = |e: reqwest::Error| AppError::new("network", format!("Request to Gemini failed: {}", e.without_url()));
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(180)).build().map_err(network)?;
    let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
    let body = request_body(&system, &messages);
    let mut delays = BACKOFF_MS.iter();
    loop {
        let response = client.post(&url).header("x-goog-api-key", key.clone()).json(&body).send().await.map_err(network)?;
        let status = response.status();
        if status.is_success() {
            return reply_text(&response.json::<Value>().await.map_err(network)?);
        }
        if status.as_u16() == 429 || status.is_server_error() {
            if let Some(ms) = delays.next() {
                tokio::time::sleep(Duration::from_millis(*ms)).await;
                continue;
            }
        }
        let detail = response.json::<Value>().await.ok().and_then(|v| v["error"]["message"].as_str().map(str::to_string)).unwrap_or_default();
        return Err(AppError::new("network", format!("Gemini answered HTTP {}. {detail}", status.as_u16()).trim().to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names() {
        assert!(valid_model("gemini-3-flash-preview"));
        for bad in ["", "a/b", "a?key=1", "..", "a b"] {
            assert!(!valid_model(bad), "{bad}");
        }
    }
    #[test]
    fn joins_parts_and_reports_blocks() {
        let ok = json!({"candidates":[{"content":{"parts":[{"text":"think","thought":true},{"text":"a"},{"text":"b"}]}}]});
        assert_eq!(reply_text(&ok).unwrap(), "ab");
        assert!(reply_text(&json!({"promptFeedback":{"blockReason":"SAFETY"}})).unwrap_err().message.contains("SAFETY"));
    }
}
