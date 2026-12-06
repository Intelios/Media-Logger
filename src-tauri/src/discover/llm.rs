//! BYOK OpenAI-compatible Chat Completions client with SSE streaming,
//! provider compatibility detection, retries, and key redaction.
//!
//! Adapted from WackCode `3.0-remake` (`crates/wack-llm`).

use std::{
    collections::{BTreeMap, hash_map::RandomState},
    hash::{BuildHasher, Hasher},
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::config::validate_and_normalize_base_url;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const READ_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_ATTEMPTS: u32 = 4;
const BACKOFF_SECS: [u64; 3] = [1, 3, 8];
const LONGEST_WAIT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
    pub extra_content: Option<Value>,
}

#[derive(Debug, Clone)]
pub enum ChatMessage {
    System(String),
    User(String),
    Assistant {
        text: String,
        thinking: Option<(String, String)>,
        tool_calls: Vec<ToolCall>,
    },
    ToolResult {
        tool_call_id: String,
        content: String,
        is_error: bool,
    },
}

#[derive(Debug, Clone)]
pub enum StreamDelta {
    Text(String),
    Thinking(String),
}

#[derive(Debug, Clone)]
pub struct ChatCompletionResponse {
    pub text: String,
    pub thinking: Option<(String, String)>,
    pub tool_calls: Vec<ToolCall>,
}

#[derive(Debug, Clone)]
pub struct LlmError {
    pub message: String,
    pub retryable: bool,
    pub retry_after: Option<Duration>,
}

impl LlmError {
    fn fatal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retryable: false,
            retry_after: None,
        }
    }

    fn transient(message: impl Into<String>, retry_after: Option<Duration>) -> Self {
        Self {
            message: message.into(),
            retryable: true,
            retry_after,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MaxTokensField {
    MaxTokens,
    MaxCompletionTokens,
}

#[derive(Clone, Debug)]
struct Compat {
    max_tokens_field: MaxTokensField,
    supports_stream_options: bool,
    replay_reasoning_content: bool,
    replay_tool_call_extra_content: bool,
    chat_anthropic_cache_control: bool,
}

impl Compat {
    fn resolve(base_url: &str, model: &str) -> Self {
        let parsed = reqwest::Url::parse(base_url.trim()).ok();
        let host = parsed
            .as_ref()
            .and_then(|u| u.host_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let path = parsed
            .as_ref()
            .map(|u| u.path().to_ascii_lowercase())
            .unwrap_or_default();

        let openai_first_party = host == "api.openai.com";
        let vertex_openai = (host == "aiplatform.googleapis.com"
            || host.ends_with("-aiplatform.googleapis.com"))
            && path.contains("/endpoints/openapi");
        let gemini_openai = host == "generativelanguage.googleapis.com";
        let lower_model = model.trim().to_ascii_lowercase();

        Self {
            max_tokens_field: if openai_first_party {
                MaxTokensField::MaxCompletionTokens
            } else {
                MaxTokensField::MaxTokens
            },
            supports_stream_options: !vertex_openai,
            replay_reasoning_content: !openai_first_party && !vertex_openai && !gemini_openai,
            replay_tool_call_extra_content: !openai_first_party
                && (vertex_openai || gemini_openai || lower_model.contains("gemini")),
            chat_anthropic_cache_control: host == "openrouter.ai"
                && lower_model.trim_start_matches('~').starts_with("anthropic/"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub label: String,
}

pub struct LlmClient {
    http: reqwest::Client,
}

impl LlmClient {
    pub fn new() -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(READ_TIMEOUT)
            .redirect(same_origin_redirects())
            // Keep SSE provider streams uncompressed even though `web_fetch`
            // enables gzip/brotli/deflate features on reqwest.
            .no_gzip()
            .no_brotli()
            .no_deflate()
            .build()
            .map_err(|error| format!("Could not create AI HTTP client: {error}"))?;
        Ok(Self { http })
    }

    pub async fn fetch_models(
        &self,
        raw_base_url: &str,
        api_key: &str,
    ) -> Result<Vec<ModelOption>, String> {
        let base_url = validate_and_normalize_base_url(raw_base_url)?;
        if base_url.is_empty() {
            return Err("Enter a base URL first.".to_string());
        }
        let url = format!("{base_url}/models");
        let mut req = self.http.get(&url);
        let key = api_key.trim();
        if !key.is_empty() {
            req = req.bearer_auth(key);
        }
        let response = req
            .send()
            .await
            .map_err(|error| redact_key(&format!("Could not reach {base_url}: {error}"), key))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err("The AI provider rejected the API key.".to_string());
        }
        if !status.is_success() {
            return Err(format!("Fetching models failed (HTTP {}).", status.as_u16()));
        }
        let body = response
            .text()
            .await
            .map_err(|_| "Could not read the provider's models response.".to_string())?;
        let parsed: Value = serde_json::from_str(&body)
            .map_err(|_| "The provider returned an unexpected models payload.".to_string())?;
        let mut ids: Vec<String> = parsed
            .get("data")
            .and_then(Value::as_array)
            .or_else(|| parsed.get("models").and_then(Value::as_array))
            .or_else(|| parsed.as_array())
            .into_iter()
            .flatten()
            .filter_map(|item| {
                item.get("id")
                    .and_then(Value::as_str)
                    .or_else(|| item.get("name").and_then(Value::as_str))
                    .or_else(|| item.as_str())
                    .map(str::trim)
                    .filter(|id| !id.is_empty())
                    .map(str::to_string)
            })
            .collect();
        ids.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
        ids.dedup();
        Ok(ids
            .into_iter()
            .map(|id| ModelOption {
                label: id.clone(),
                id,
            })
            .collect())
    }

    pub async fn stream_chat_with_retry<F>(
        &self,
        base_url: &str,
        api_key: &str,
        model: &str,
        messages: &[ChatMessage],
        tools: &[ToolDefinition],
        cancel: &CancellationToken,
        on_delta: F,
    ) -> Result<ChatCompletionResponse, String>
    where
        F: Fn(StreamDelta) + Send + Sync,
    {
        let normalized_base = validate_and_normalize_base_url(base_url)?;
        if normalized_base.is_empty() {
            return Err("Configure an AI Base URL in Settings → AI first.".to_string());
        }
        let model = model.trim();
        if model.is_empty() {
            return Err("Configure an AI Model in Settings → AI first.".to_string());
        }
        let compat = Compat::resolve(&normalized_base, model);
        let body = build_request_body(model, messages, tools, &compat);
        let endpoint = format!("{normalized_base}/chat/completions");

        let mut attempt = 1_u32;
        loop {
            if cancel.is_cancelled() {
                return Err("Cancelled.".to_string());
            }
            let delivered = AtomicBool::new(false);
            let result = self
                .stream_once(&endpoint, api_key, &body, cancel, |delta| {
                    delivered.store(true, Ordering::Relaxed);
                    on_delta(delta);
                })
                .await;

            match result {
                Ok(response) => return Ok(response),
                Err(error) => {
                    let already_streamed = delivered.load(Ordering::Relaxed);
                    if !error.retryable || already_streamed || attempt >= MAX_ATTEMPTS {
                        return Err(redact_key(&error.message, api_key));
                    }
                    let wait = next_wait(attempt, error.retry_after);
                    attempt += 1;
                    tokio::select! {
                        () = cancel.cancelled() => return Err("Cancelled.".to_string()),
                        () = tokio::time::sleep(wait) => {}
                    }
                }
            }
        }
    }

    async fn stream_once<F>(
        &self,
        endpoint: &str,
        api_key: &str,
        body: &Value,
        cancel: &CancellationToken,
        on_delta: F,
    ) -> Result<ChatCompletionResponse, LlmError>
    where
        F: Fn(StreamDelta) + Send + Sync,
    {
        let key = api_key.trim();
        let mut request = self
            .http
            .post(endpoint)
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .json(body);
        if !key.is_empty() {
            request = request.bearer_auth(key);
        }

        let response = tokio::select! {
            () = cancel.cancelled() => return Err(LlmError::fatal("Cancelled.")),
            res = request.send() => res.map_err(|error| {
                let retryable = error.is_connect() || error.is_timeout();
                let msg = redact_key(&format!("Could not reach the AI provider: {error}"), key);
                if retryable {
                    LlmError::transient(msg, None)
                } else {
                    LlmError::fatal(msg)
                }
            })?,
        };

        let status = response.status();
        if !status.is_success() {
            let retry_after = parse_retry_after(response.headers());
            let err_body = response.text().await.unwrap_or_default();
            let extracted = extract_provider_error(&err_body);
            let msg = match status.as_u16() {
                401 | 403 => "The AI provider rejected your API key.".to_string(),
                404 => format!(
                    "The AI endpoint or model was not found (HTTP 404). {}",
                    extracted.unwrap_or_default()
                )
                .trim()
                .to_string(),
                429 => format!(
                    "The AI provider rate-limited this request (HTTP 429). {}",
                    extracted.unwrap_or_default()
                )
                .trim()
                .to_string(),
                code => format!(
                    "The AI provider returned HTTP {code}. {}",
                    extracted.unwrap_or_default()
                )
                .trim()
                .to_string(),
            };
            let retryable = matches!(status.as_u16(), 408 | 429 | 500 | 502 | 503 | 504);
            return Err(if retryable {
                LlmError::transient(redact_key(&msg, key), retry_after)
            } else {
                LlmError::fatal(redact_key(&msg, key))
            });
        }

        // Some local servers answer non-streaming JSON even when `stream: true`.
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if content_type.contains("application/json") {
            let text = response
                .text()
                .await
                .map_err(|_| LlmError::transient("Could not read AI response.", None))?;
            let payload: Value = serde_json::from_str(&text)
                .map_err(|_| LlmError::fatal("AI provider returned invalid JSON."))?;
            return decode_non_streaming(&payload, &on_delta);
        }

        let mut parser = SseParser::default();
        let mut decoder = ChatDecoder::default();
        let mut stream = response.bytes_stream();

        loop {
            let next_chunk = tokio::select! {
                () = cancel.cancelled() => return Err(LlmError::fatal("Cancelled.")),
                chunk = stream.next() => chunk,
            };
            let Some(chunk) = next_chunk else {
                break;
            };
            let bytes = chunk.map_err(|error| {
                LlmError::transient(
                    redact_key(&format!("AI stream interrupted: {error}"), key),
                    None,
                )
            })?;
            for event in parser.push(&bytes) {
                let data = event.data.trim();
                if data.is_empty() || data == "[DONE]" {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(data) else {
                    continue;
                };
                decoder.push_event(&value, &on_delta)?;
            }
        }
        decoder.finish()
    }
}

fn same_origin_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.error("Too many redirects from AI provider.");
        }
        let origin = attempt.previous().first().map(|u| (u.scheme(), u.host_str(), u.port_or_known_default()));
        let next = Some((
            attempt.url().scheme(),
            attempt.url().host_str(),
            attempt.url().port_or_known_default(),
        ));
        if origin == next {
            attempt.follow()
        } else {
            attempt.error("Refusing cross-origin redirect on AI request.")
        }
    })
}

pub fn redact_key(text: &str, api_key: &str) -> String {
    let key = api_key.trim();
    if key.is_empty() {
        text.to_string()
    } else {
        text.replace(key, "[key removed]")
    }
}

fn parse_retry_after(headers: &reqwest::header::HeaderMap) -> Option<Duration> {
    if let Some(ms) = headers
        .get("retry-after-ms")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
    {
        return Some(Duration::from_millis(ms).min(LONGEST_WAIT));
    }
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|secs| Duration::from_secs(secs).min(LONGEST_WAIT))
}

fn extract_provider_error(body: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(body).ok()?;
    let msg = parsed
        .get("error")
        .and_then(|e| e.get("message").and_then(Value::as_str).or_else(|| e.as_str()))
        .or_else(|| parsed.get("message").and_then(Value::as_str))?;
    let trimmed: String = msg.trim().chars().take(240).collect();
    (!trimmed.is_empty()).then_some(trimmed)
}

fn next_wait(attempt: u32, retry_after: Option<Duration>) -> Duration {
    let base = retry_after.unwrap_or_else(|| {
        let secs = BACKOFF_SECS
            .get(attempt.saturating_sub(1) as usize)
            .copied()
            .unwrap_or(LONGEST_WAIT.as_secs());
        Duration::from_secs(secs)
    });
    let unit = jitter_unit();
    let factor = 0.75 + 0.5 * unit;
    Duration::from_millis((base.as_millis() as f64 * factor).round() as u64).min(LONGEST_WAIT)
}

fn jitter_unit() -> f64 {
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(n);
    hasher.write_u64(nanos);
    let bits = hasher.finish() >> 11;
    (bits as f64) / ((1u64 << 53) as f64)
}

fn build_request_body(
    model: &str,
    messages: &[ChatMessage],
    tools: &[ToolDefinition],
    compat: &Compat,
) -> Value {
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("stream".into(), json!(true));
    if compat.supports_stream_options {
        body.insert("stream_options".into(), json!({ "include_usage": true }));
    }
    let max_tokens_key = match compat.max_tokens_field {
        MaxTokensField::MaxCompletionTokens => "max_completion_tokens",
        MaxTokensField::MaxTokens => "max_tokens",
    };
    body.insert(max_tokens_key.into(), json!(4096));

    let mut wire_messages = Vec::new();
    for message in messages {
        match message {
            ChatMessage::System(text) => {
                wire_messages.push(json!({ "role": "system", "content": text }));
            }
            ChatMessage::User(text) => {
                wire_messages.push(json!({ "role": "user", "content": text }));
            }
            ChatMessage::Assistant {
                text,
                thinking,
                tool_calls,
            } => {
                let mut entry = json!({
                    "role": "assistant",
                    "content": if text.is_empty() { Value::Null } else { json!(text) },
                });
                if compat.replay_reasoning_content
                    && let Some((field, reasoning_text)) = thinking
                    && !reasoning_text.is_empty()
                {
                    entry[field] = json!(reasoning_text);
                }
                if !tool_calls.is_empty() {
                    let calls: Vec<Value> = tool_calls
                        .iter()
                        .map(|call| {
                            let args = if call.arguments.is_object() {
                                call.arguments.to_string()
                            } else {
                                "{}".to_string()
                            };
                            let mut obj = json!({
                                "id": call.id,
                                "type": "function",
                                "function": { "name": call.name, "arguments": args }
                            });
                            if compat.replay_tool_call_extra_content
                                && let Some(extra) = &call.extra_content
                            {
                                obj["extra_content"] = extra.clone();
                            }
                            obj
                        })
                        .collect();
                    entry["tool_calls"] = Value::Array(calls);
                }
                wire_messages.push(entry);
            }
            ChatMessage::ToolResult {
                tool_call_id,
                content,
                is_error,
            } => {
                let text = if *is_error {
                    format!("[Tool error]\n{content}")
                } else {
                    content.clone()
                };
                wire_messages.push(json!({
                    "role": "tool",
                    "tool_call_id": tool_call_id,
                    "content": text,
                }));
            }
        }
    }
    body.insert("messages".into(), Value::Array(wire_messages));

    if !tools.is_empty() {
        let wire_tools: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.input_schema,
                    }
                })
            })
            .collect();
        body.insert("tools".into(), Value::Array(wire_tools));
    }

    if compat.chat_anthropic_cache_control {
        mark_openrouter_cache_breakpoints(&mut body);
    }

    Value::Object(body)
}

fn mark_openrouter_cache_breakpoints(body: &mut Map<String, Value>) {
    let ephemeral = json!({ "type": "ephemeral" });
    if let Some(Value::Array(messages)) = body.get_mut("messages") {
        if let Some(system) = messages.iter_mut().find(|m| m["role"] == "system") {
            mark_last_text(system, &ephemeral);
        }
        for message in messages.iter_mut().rev() {
            if matches!(message["role"].as_str(), Some("user" | "assistant" | "tool"))
                && mark_last_text(message, &ephemeral)
            {
                break;
            }
        }
    }
    if let Some(Value::Array(tools)) = body.get_mut("tools")
        && let Some(Value::Object(last)) = tools.last_mut()
    {
        last.insert("cache_control".into(), ephemeral);
    }
}

fn mark_last_text(message: &mut Value, cache_control: &Value) -> bool {
    match &mut message["content"] {
        Value::String(text) if !text.is_empty() => {
            let owned = std::mem::take(text);
            message["content"] =
                json!([{ "type": "text", "text": owned, "cache_control": cache_control }]);
            true
        }
        _ => false,
    }
}

fn decode_non_streaming(
    payload: &Value,
    on_delta: &dyn Fn(StreamDelta),
) -> Result<ChatCompletionResponse, LlmError> {
    if let Some(err) = payload.get("error").filter(|v| !v.is_null()) {
        let msg = err["message"]
            .as_str()
            .or_else(|| err.as_str())
            .unwrap_or("The AI provider returned an error.");
        return Err(LlmError::fatal(msg));
    }
    let choice = &payload["choices"][0];
    let message = &choice["message"];
    let text = message["content"].as_str().unwrap_or_default().to_string();
    if !text.is_empty() {
        on_delta(StreamDelta::Text(text.clone()));
    }
    let mut thinking = None;
    for key in ["reasoning_content", "reasoning", "reasoning_text"] {
        if let Some(piece) = message[key].as_str().filter(|s| !s.is_empty()) {
            on_delta(StreamDelta::Thinking(piece.to_string()));
            thinking = Some((key.to_string(), piece.to_string()));
            break;
        }
    }
    let mut tool_calls = Vec::new();
    for call in message["tool_calls"].as_array().into_iter().flatten() {
        let id = call["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(synthetic_call_id);
        let name = call["function"]["name"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let raw_args = call["function"]["arguments"].as_str().unwrap_or("{}");
        let extra_content = call.get("extra_content").filter(|v| !v.is_null()).cloned();
        if !name.is_empty() {
            tool_calls.push(ToolCall {
                id,
                name,
                arguments: parse_tool_arguments(raw_args),
                extra_content,
            });
        }
    }
    Ok(ChatCompletionResponse {
        text,
        thinking,
        tool_calls,
    })
}

// ── SSE parser & streaming Chat Completions decoder ──────────────────────────

#[derive(Default)]
pub struct SseParser {
    buffer: Vec<u8>,
    event: String,
    data: String,
}

#[derive(Debug, PartialEq, Eq)]
pub struct SseEvent {
    pub event: String,
    pub data: String,
}

impl SseParser {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        self.buffer.extend_from_slice(chunk);
        let mut events = Vec::new();
        while let Some(end) = self.buffer.iter().position(|&b| b == b'\n') {
            let mut line: Vec<u8> = self.buffer.drain(..=end).collect();
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            let line = String::from_utf8_lossy(&line);
            if line.is_empty() {
                if !self.data.is_empty() || !self.event.is_empty() {
                    events.push(SseEvent {
                        event: std::mem::take(&mut self.event),
                        data: std::mem::take(&mut self.data),
                    });
                }
            } else if let Some(value) = sse_field(&line, "data") {
                if !self.data.is_empty() {
                    self.data.push('\n');
                }
                self.data.push_str(value);
            } else if let Some(value) = sse_field(&line, "event") {
                self.event = value.to_string();
            }
        }
        events
    }
}

fn sse_field<'a>(line: &'a str, name: &str) -> Option<&'a str> {
    let rest = line.strip_prefix(name)?.strip_prefix(':')?;
    Some(rest.strip_prefix(' ').unwrap_or(rest))
}

#[derive(Default)]
struct StreamCall {
    id: String,
    name: String,
    arguments: String,
    extra_content: Option<Value>,
}

#[derive(Default)]
struct ChatDecoder {
    text: String,
    thinking: String,
    reasoning_field: Option<String>,
    calls: BTreeMap<u64, StreamCall>,
    finish: Option<String>,
}

impl ChatDecoder {
    fn push_event(
        &mut self,
        data: &Value,
        on_delta: &dyn Fn(StreamDelta),
    ) -> Result<(), LlmError> {
        if let Some(error) = data.get("error").filter(|v| !v.is_null()) {
            let msg = error["message"]
                .as_str()
                .or_else(|| error.as_str())
                .unwrap_or("The AI stream returned an error.");
            return Err(LlmError::fatal(msg));
        }
        let choice = &data["choices"][0];
        if let Some(finish) = choice["finish_reason"].as_str() {
            self.finish = Some(finish.to_string());
        }
        let delta = &choice["delta"];
        if let Some(piece) = delta["content"].as_str().filter(|s| !s.is_empty()) {
            self.text.push_str(piece);
            on_delta(StreamDelta::Text(piece.to_string()));
        } else if let Some(parts) = delta["content"].as_array() {
            for part in parts {
                match part["type"].as_str().unwrap_or_default() {
                    "text" => {
                        if let Some(piece) = part["text"].as_str().filter(|s| !s.is_empty()) {
                            self.text.push_str(piece);
                            on_delta(StreamDelta::Text(piece.to_string()));
                        }
                    }
                    "thinking" => {
                        if let Some(piece) = part["thinking"].as_str().filter(|s| !s.is_empty()) {
                            self.thinking.push_str(piece);
                            on_delta(StreamDelta::Thinking(piece.to_string()));
                        }
                    }
                    _ => {}
                }
            }
        }

        for key in ["reasoning_content", "reasoning", "reasoning_text"] {
            if let Some(piece) = delta[key].as_str().filter(|s| !s.is_empty()) {
                self.reasoning_field.get_or_insert_with(|| key.to_string());
                self.thinking.push_str(piece);
                on_delta(StreamDelta::Thinking(piece.to_string()));
            }
        }

        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let slot = resolve_call_slot(&self.calls, call);
            let entry = self.calls.entry(slot).or_default();
            if let Some(id) = call["id"].as_str().filter(|s| !s.is_empty()) {
                entry.id = id.to_string();
            }
            if let Some(extra) = call.get("extra_content").filter(|v| !v.is_null()) {
                entry.extra_content = Some(extra.clone());
            }
            if let Some(name) = call["function"]["name"].as_str().filter(|s| !s.is_empty()) {
                if entry.name.is_empty() {
                    entry.name = name.to_string();
                } else if entry.name != name && !name.starts_with(&entry.name) {
                    entry.name.push_str(name);
                } else {
                    entry.name = name.to_string();
                }
            }
            if let Some(piece) = call["function"]["arguments"]
                .as_str()
                .filter(|s| !s.is_empty())
            {
                entry.arguments.push_str(piece);
            }
        }
        Ok(())
    }

    fn finish(self) -> Result<ChatCompletionResponse, LlmError> {
        let tool_calls: Vec<ToolCall> = self
            .calls
            .into_values()
            .filter(|c| !c.name.is_empty())
            .map(|c| ToolCall {
                id: if c.id.is_empty() {
                    synthetic_call_id()
                } else {
                    c.id
                },
                name: c.name,
                arguments: parse_tool_arguments(&c.arguments),
                extra_content: c.extra_content,
            })
            .collect();

        if self.finish.is_none() && self.text.is_empty() && tool_calls.is_empty() {
            return Err(LlmError::transient(
                "The AI provider ended the stream before sending a response.",
                None,
            ));
        }

        let thinking = (!self.thinking.is_empty()).then(|| {
            (
                self.reasoning_field
                    .unwrap_or_else(|| "reasoning_content".to_string()),
                self.thinking,
            )
        });
        Ok(ChatCompletionResponse {
            text: self.text,
            thinking,
            tool_calls,
        })
    }
}

fn resolve_call_slot(existing: &BTreeMap<u64, StreamCall>, call: &Value) -> u64 {
    if let Some(idx) = call["index"].as_u64() {
        return idx;
    }
    if let Some(id) = call["id"].as_str().filter(|s| !s.is_empty()) {
        if let Some((&slot, _)) = existing.iter().find(|(_, entry)| entry.id == id) {
            return slot;
        }
        return existing.keys().next_back().map_or(0, |k| k + 1);
    }
    existing.keys().next_back().copied().unwrap_or(0)
}

fn synthetic_call_id() -> String {
    format!("call_{}", &Uuid::new_v4().simple().to_string()[..12])
}

/// Parses streamed tool arguments, repairing common unescaped newlines inside
/// JSON strings emitted by weaker local models.
fn parse_tool_arguments(raw: &str) -> Value {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return json!({});
    }
    if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
        return if parsed.is_object() {
            parsed
        } else {
            json!({})
        };
    }
    let repaired = escape_raw_controls_in_strings(trimmed);
    serde_json::from_str::<Value>(&repaired)
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn escape_raw_controls_in_strings(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_string = false;
    let mut escaped = false;
    for ch in raw.chars() {
        if in_string {
            if escaped {
                out.push(ch);
                escaped = false;
            } else if ch == '\\' {
                out.push(ch);
                escaped = true;
            } else if ch == '"' {
                out.push(ch);
                in_string = false;
            } else if ch == '\n' {
                out.push_str("\\n");
            } else if ch == '\r' {
                out.push_str("\\r");
            } else if ch == '\t' {
                out.push_str("\\t");
            } else {
                out.push(ch);
            }
        } else {
            if ch == '"' {
                in_string = true;
            }
            out.push(ch);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_parser_reassembles_split_utf8_and_tool_calls() {
        let mut parser = SseParser::default();
        let stream = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"lo!\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"search_library\",\"arguments\":\"{\\\"text\\\":\\\"Cu\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"re\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n",
            "data: [DONE]\n\n"
        );
        let bytes = stream.as_bytes();
        let mid = bytes.len() / 2;
        let mut events = parser.push(&bytes[..mid]);
        events.extend(parser.push(&bytes[mid..]));

        let mut decoder = ChatDecoder::default();
        for ev in events {
            if ev.data != "[DONE]" {
                let val: Value = serde_json::from_str(&ev.data).unwrap();
                decoder.push_event(&val, &|_| {}).unwrap();
            }
        }
        let resp = decoder.finish().unwrap();
        assert_eq!(resp.text, "Hello!");
        assert_eq!(resp.tool_calls.len(), 1);
        assert_eq!(resp.tool_calls[0].name, "search_library");
        assert_eq!(resp.tool_calls[0].arguments, json!({ "text": "Cure" }));
    }

    #[test]
    fn compat_and_redaction_behave_as_expected() {
        let openrouter = Compat::resolve("https://openrouter.ai/api/v1", "anthropic/claude-sonnet-4");
        assert!(openrouter.chat_anthropic_cache_control);
        assert_eq!(openrouter.max_tokens_field, MaxTokensField::MaxTokens);

        let openai = Compat::resolve("https://api.openai.com/v1", "gpt-5");
        assert_eq!(openai.max_tokens_field, MaxTokensField::MaxCompletionTokens);
        assert!(!openai.replay_reasoning_content);

        assert_eq!(
            redact_key("failed with sk-secret-123", "sk-secret-123"),
            "failed with [key removed]"
        );
    }
}
