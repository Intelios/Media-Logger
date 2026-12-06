//! Persisted BYOK AI assistant settings (`discover-ai.json`), stored in the
//! app config directory with `0o600` permissions (never in `localStorage`).

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const DISCOVER_AI_CONFIG_FILENAME: &str = "discover-ai.json";
const CONFIG_VERSION: u8 = 1;
const MAX_CONFIG_BYTES: u64 = 128 * 1024;
const MAX_FIELD_CHARS: usize = 512;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverAiConfig {
    pub version: u8,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    #[serde(default)]
    pub include_notes: bool,
    #[serde(default)]
    pub adult_opt_in: bool,
}

impl Default for DiscoverAiConfig {
    fn default() -> Self {
        Self {
            version: CONFIG_VERSION,
            base_url: String::new(),
            api_key: String::new(),
            model: String::new(),
            include_notes: false,
            adult_opt_in: false,
        }
    }
}

impl DiscoverAiConfig {
    pub fn is_ready(&self) -> bool {
        if self.base_url.trim().is_empty() || self.model.trim().is_empty() {
            return false;
        }
        is_local_url(&self.base_url) || !self.api_key.trim().is_empty()
    }

    pub fn to_view(&self, global_adult_enabled: bool) -> DiscoverAiConfigView {
        let local = is_local_url(&self.base_url);
        let has_key = !self.api_key.trim().is_empty();
        DiscoverAiConfigView {
            base_url: self.base_url.clone(),
            model: self.model.clone(),
            has_api_key: has_key,
            api_key_preview: has_key.then(|| mask_secret(&self.api_key)),
            is_local_endpoint: local,
            is_ready: self.is_ready(),
            include_notes: self.include_notes,
            adult_opt_in: self.adult_opt_in,
            global_adult_enabled,
            adult_media_included: global_adult_enabled && self.adult_opt_in,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverAiConfigView {
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub api_key_preview: Option<String>,
    pub is_local_endpoint: bool,
    pub is_ready: bool,
    pub include_notes: bool,
    pub adult_opt_in: bool,
    pub global_adult_enabled: bool,
    pub adult_media_included: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverAiConfigUpdate {
    pub base_url: Option<String>,
    /// `None` leaves the existing key untouched; `Some("")` clears it.
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub include_notes: Option<bool>,
    pub adult_opt_in: Option<bool>,
}

/// Whether `base_url` points to loopback (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`).
/// Local servers such as Ollama, LM Studio, and vLLM typically run without an API key.
pub fn is_local_url(base_url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(base_url.trim()) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    if let Some(bracketed) = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        return bracketed
            .parse::<std::net::Ipv6Addr>()
            .is_ok_and(|ip| ip.is_loopback());
    }
    if let Ok(ip) = host.parse::<std::net::Ipv4Addr>() {
        return ip.is_loopback();
    }
    let lower = host.to_ascii_lowercase();
    lower == "localhost" || (lower.ends_with(".localhost") && lower.len() > ".localhost".len())
}

/// Validates and canonicalizes an OpenAI-compatible Chat Completions base URL,
/// trimming pasted `/chat/completions` suffixes so requests never double the path.
pub fn validate_and_normalize_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.chars().count() > MAX_FIELD_CHARS || trimmed.chars().any(char::is_control) {
        return Err("Base URL is invalid.".to_string());
    }
    let stripped = strip_chat_completions_suffix(trimmed);
    let parsed = reqwest::Url::parse(&stripped)
        .map_err(|_| "Enter a valid base URL, such as https://api.openai.com/v1 or http://localhost:11434/v1.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Base URL must start with https:// (or http:// for localhost).".to_string());
    }
    if parsed.scheme() == "http" && !is_local_url(&stripped) {
        return Err("Remote AI endpoints must use https://. Plain http:// is only allowed for localhost.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Base URL cannot include embedded credentials. Put the key in the API key field instead.".to_string());
    }
    Ok(stripped)
}

fn strip_chat_completions_suffix(raw: &str) -> String {
    let mut current = raw.trim().trim_end_matches('/').to_string();
    loop {
        let lower = current.to_ascii_lowercase();
        if lower.ends_with("/chat/completions") {
            let keep = current.len() - "/chat/completions".len();
            current = current[..keep].trim_end_matches('/').to_string();
            continue;
        }
        break;
    }
    current
}

pub fn mask_secret(secret: &str) -> String {
    let trimmed = secret.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

pub fn config_path_in(config_dir: &Path) -> PathBuf {
    config_dir.join(DISCOVER_AI_CONFIG_FILENAME)
}

pub fn load_ai_config(path: &Path) -> Result<DiscoverAiConfig, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => Some(metadata),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return Err("AI assistant configuration could not be inspected.".to_string()),
    };
    if let Some(metadata) = metadata {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("AI assistant configuration is not a regular file.".to_string());
        }
        if metadata.len() > MAX_CONFIG_BYTES {
            return Err("AI assistant configuration is unexpectedly large.".to_string());
        }
    }
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(DiscoverAiConfig::default());
        }
        Err(_) => return Err("AI assistant configuration could not be read.".to_string()),
    };
    let mut config: DiscoverAiConfig = serde_json::from_slice(&bytes)
        .map_err(|_| "AI assistant configuration is corrupt.".to_string())?;
    if config.version != CONFIG_VERSION {
        return Err("AI assistant configuration uses an unsupported version.".to_string());
    }
    config.base_url = validate_and_normalize_base_url(&config.base_url)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(config)
}

pub fn save_ai_config(path: &Path, config: &DiscoverAiConfig) -> Result<(), String> {
    if config.model.chars().count() > MAX_FIELD_CHARS || config.model.chars().any(char::is_control)
    {
        return Err("Model identifier is invalid.".to_string());
    }
    if config.api_key.chars().count() > 2048 || config.api_key.chars().any(char::is_control) {
        return Err("API key contains invalid characters.".to_string());
    }
    let normalized = DiscoverAiConfig {
        version: CONFIG_VERSION,
        base_url: validate_and_normalize_base_url(&config.base_url)?,
        api_key: config.api_key.trim().to_string(),
        model: config.model.trim().to_string(),
        include_notes: config.include_notes,
        adult_opt_in: config.adult_opt_in,
    };

    let parent = path
        .parent()
        .ok_or_else(|| "AI assistant configuration path is invalid.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|_| "AI assistant configuration directory could not be created.".to_string())?;
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(DISCOVER_AI_CONFIG_FILENAME);
    let temporary = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));

    let write_result = (|| -> Result<(), String> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&temporary)
            .map_err(|_| "Temporary AI configuration could not be created.".to_string())?;
        serde_json::to_writer_pretty(&mut file, &normalized)
            .map_err(|_| "AI configuration could not be serialized.".to_string())?;
        file.write_all(b"\n")
            .map_err(|_| "AI configuration could not be written.".to_string())?;
        file.sync_all()
            .map_err(|_| "AI configuration could not be committed.".to_string())?;
        drop(file);
        replace_config_file(&temporary, path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o600))
                .map_err(|_| "AI configuration permissions could not be secured.".to_string())?;
        }
        Ok(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    write_result
}

#[cfg(not(windows))]
fn replace_config_file(temporary: &Path, destination: &Path) -> Result<(), String> {
    fs::rename(temporary, destination)
        .map_err(|_| "AI configuration could not be saved atomically.".to_string())
}

#[cfg(windows)]
fn replace_config_file(temporary: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
    };

    let temporary: Vec<u16> = temporary.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let replaced = unsafe {
        MoveFileExW(
            temporary.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if replaced == 0 {
        Err("AI configuration could not be saved atomically.".to_string())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_urls_and_enforces_https_except_loopback() {
        assert_eq!(
            validate_and_normalize_base_url("https://api.openai.com/v1/chat/completions/").unwrap(),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            validate_and_normalize_base_url("http://localhost:11434/v1/chat/completions").unwrap(),
            "http://localhost:11434/v1"
        );
        assert!(is_local_url("http://127.0.0.1:1234/v1"));
        assert!(is_local_url("http://[::1]:8080/v1"));
        assert!(validate_and_normalize_base_url("http://example.com/v1").is_err());
        assert!(validate_and_normalize_base_url("https://user:pass@api.openai.com/v1").is_err());
    }

    #[test]
    fn saves_and_loads_config_atomically_with_masked_view() {
        let dir = std::env::temp_dir().join(format!("media-logger-ai-cfg-{}", Uuid::new_v4()));
        let path = config_path_in(&dir);
        let config = DiscoverAiConfig {
            version: CONFIG_VERSION,
            base_url: "https://openrouter.ai/api/v1/chat/completions".into(),
            api_key: "sk-or-v1-secret-token-9876".into(),
            model: "anthropic/claude-sonnet-4".into(),
            include_notes: false,
            adult_opt_in: false,
        };
        save_ai_config(&path, &config).unwrap();

        let loaded = load_ai_config(&path).unwrap();
        assert_eq!(loaded.base_url, "https://openrouter.ai/api/v1");
        assert!(!loaded.include_notes);
        assert!(!loaded.adult_opt_in);
        let view = loaded.to_view(true);
        assert!(view.has_api_key);
        assert!(view.is_ready);
        assert_eq!(view.api_key_preview.as_deref(), Some("sk-o••••9876"));
        assert!(!view.adult_media_included);

        let _ = fs::remove_dir_all(&dir);
    }
}
