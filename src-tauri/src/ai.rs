//! Claude chat through Anthropic's SDK. The API key lives in the OS credential store and never reaches the webview or a log.
use crate::error::{blocking, AppError, AppResult};
use crate::state::config_file;
use anthropic::error::RequestError;
use anthropic::types::beta::messages::{BetaEffortLevel, BetaFallbacksParam, BetaMessageParam, BetaOutputConfig, BetaStopReason, MessageCreateParams};
use anthropic::{ApiErrorKind, CallError, Client};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const DEFAULT_MODEL: &str = "claude-opus-5-6";
/// Room for whole files; replies are streamed, so the size causes no timeout.
const MAX_TOKENS: i64 = 64_000;
/// Models that can hand a declined request to another model inside the same call.
const WITH_FALLBACK: [&str; 7] = ["claude-opus-5", "claude-sonnet-5-5", "claude-sonnet-5-6", "claude-fable-5-1", "claude-fable-5-2", "claude-mythos-5-1", "claude-mythos-5-2"];

#[derive(Debug, Clone, Deserialize)]
pub struct AiMessage { pub role: String, pub text: String }
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig { pub model: String, pub has_key: bool }
#[derive(Serialize, Deserialize)]
struct Stored { model: String }

fn entry() -> AppResult<keyring::Entry> {
    keyring::Entry::new("BabylonUnity Studio", "anthropic-api-key").map_err(AppError::internal)
}
fn load_key() -> AppResult<Option<String>> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::internal(format!("Could not read the credential store: {e}"))),
    }
}
/// A model saved for the earlier assistant is not a Claude model, so the default replaces it.
fn load_model(app: &AppHandle) -> String {
    config_file(app, "ai.json").ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<Stored>(&b).ok()).map(|s| s.model).filter(|m| valid_model(m)).unwrap_or_else(|| DEFAULT_MODEL.into())
}
fn valid_model(model: &str) -> bool {
    model.starts_with("claude-") && model.len() <= 100 && model.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !model.contains("..")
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
            return Err(AppError::input("Enter a Claude model ID such as claude-opus-5-6."));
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

fn params(model: &str, system: &str, messages: &[AiMessage]) -> MessageCreateParams {
    let turns = messages.iter().map(|m| if m.role == "assistant" { BetaMessageParam::assistant(m.text.as_str()) } else { BetaMessageParam::user(m.text.as_str()) });
    // Effort is set explicitly because its default differs between models.
    let params = MessageCreateParams::new(model, turns.collect::<Vec<_>>(), MAX_TOKENS).system(system).output_config(BetaOutputConfig::new().effort(BetaEffortLevel::Medium));
    if WITH_FALLBACK.iter().any(|m| model.starts_with(m)) {
        params.add_beta("server-side-fallback-2026-07-01").fallbacks(BetaFallbacksParam::Default)
    } else {
        params
    }
}

fn failure(error: CallError) -> AppError {
    let text = match &error {
        CallError::Request(RequestError::MissingCredentials { .. }) => return AppError::new("credentials", "Add an Anthropic API key in the assistant settings first."),
        CallError::Api(e) => match e.kind() {
            ApiErrorKind::Authentication => return AppError::new("credentials", "Anthropic did not accept the API key. Check it in the assistant settings."),
            ApiErrorKind::PermissionDenied => "This API key may not use that model.".to_string(),
            ApiErrorKind::NotFound => "Anthropic does not know this model. Check the model ID in the assistant settings.".to_string(),
            ApiErrorKind::RateLimit => "The rate limit of your Anthropic account is reached. Try again in a moment.".to_string(),
            ApiErrorKind::ContentTooLarge => "The request is too large. Share fewer files.".to_string(),
            _ => format!("Claude answered with an error: {e}"),
        },
        CallError::Timeout(_) => "Claude did not answer in time.".to_string(),
        CallError::Connection(_) => "Could not reach Anthropic. Check your internet connection.".to_string(),
        other => format!("The request to Claude failed: {other}"),
    };
    AppError::new("network", text)
}

async fn chat(client: &Client, model: &str, system: &str, messages: &[AiMessage]) -> AppResult<String> {
    let stream = client.beta().messages().create_stream(params(model, system, messages)).accumulate().await.map_err(failure)?;
    let message = stream.final_message().await.map_err(|e| AppError::new("network", format!("The answer from Claude broke off: {e}")))?;
    let text = message.text();
    match message.stop_reason {
        Some(BetaStopReason::Refusal) => Err(AppError::new("network", "Claude declined this request.")),
        Some(BetaStopReason::MaxTokens) if !text.is_empty() => Ok(format!("{text}\n\n[The answer was cut off at the length limit. Ask for the rest, or for less at once.]")),
        _ if text.is_empty() => Err(AppError::new("network", "Claude returned no text.")),
        _ => Ok(text),
    }
}

#[tauri::command]
pub async fn ai_chat(app: AppHandle, system: String, messages: Vec<AiMessage>) -> AppResult<String> {
    let (key, model) = blocking(move || Ok((load_key()?, load_model(&app)))).await?;
    // Without a stored key the SDK looks for ANTHROPIC_API_KEY or an `ant auth login` profile.
    let client = match key {
        Some(key) => Client::new(key).map_err(|e| AppError::new("credentials", format!("The stored API key cannot be used: {e}")))?,
        None => Client::from_env().map_err(|e| AppError::new("credentials", format!("The Anthropic credentials on this computer cannot be used: {e}")))?,
    };
    chat(&client, &model, &system, &messages).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use anthropic::transport::mock::MockHttpClient;
    use anthropic::types::beta::messages::BetaMessage;

    fn turns() -> Vec<AiMessage> {
        vec![AiMessage { role: "user".into(), text: "one".into() }, AiMessage { role: "assistant".into(), text: "two".into() }, AiMessage { role: "user".into(), text: "three".into() }]
    }

    #[test]
    fn model_names() {
        assert!(valid_model("claude-opus-5-6") && valid_model("claude-haiku-5-5"));
        for bad in ["", "gemini-3-flash-preview", "claude-a/b", "claude-a?key=1", "claude-..", "claude-a b"] {
            assert!(!valid_model(bad), "{bad}");
        }
    }

    #[test]
    fn request_carries_roles_system_and_fallback() {
        let body = serde_json::to_value(params("claude-opus-5-6", "be brief", &turns())).unwrap();
        assert_eq!(body["model"], "claude-opus-5-6");
        assert_eq!(body["system"], "be brief");
        let roles: Vec<_> = body["messages"].as_array().unwrap().iter().map(|m| m["role"].as_str().unwrap()).collect();
        assert_eq!(roles, ["user", "assistant", "user"]);
        assert_eq!(body["output_config"]["effort"], "medium");
        assert_eq!(body["fallbacks"], "default");
        assert!(body.get("thinking").is_none() && body.get("temperature").is_none());
        assert!(serde_json::to_value(params("claude-haiku-5-5", "s", &turns())).unwrap().get("fallbacks").is_none());
    }

    #[tokio::test]
    async fn returns_the_text_of_a_streamed_reply() {
        let api = MockHttpClient::new();
        api.push_message_stream(BetaMessage::mock("Hello from Claude"));
        assert_eq!(chat(&api.client(), DEFAULT_MODEL, "s", &turns()).await.unwrap(), "Hello from Claude");
    }

    #[tokio::test]
    async fn a_missing_key_asks_for_one() {
        let client = Client::builder().build().unwrap();
        let error = chat(&client, DEFAULT_MODEL, "s", &turns()).await.unwrap_err();
        assert_eq!(error.code, "credentials");
    }
}
