//! Managed Tauri state and commands for Media Logger's Discover page and
//! optional BYOK in-app recommendation agent.

pub mod agent;
pub mod coerce;
pub mod config;
pub mod engine;
pub mod library;
pub mod llm;
pub mod providers;
pub mod store;
pub mod web_fetch;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use serde::Deserialize;
use sqlx::SqlitePool;
use tauri::{State as TauriState, ipc::Channel};
use tokio::sync::{Mutex, RwLock};
use tokio_util::sync::CancellationToken;

use crate::cover_search::CoverSearchState;

use self::{
    agent::{AgentDeps, DiscoverChatEvent, SendChatRequest, run_agent_turn},
    config::{
        DiscoverAiConfig, DiscoverAiConfigUpdate, DiscoverAiConfigView, config_path_in,
        load_ai_config, save_ai_config, validate_and_normalize_base_url,
    },
    engine::{DiscoverFeedRequest, DiscoverFeedResponse, build_discover_feed},
    library::{normalize_database_path, open_library_read_only_pool},
    llm::{LlmClient, ModelOption},
    providers::canonical_provider_from_cover,
    store::{
        ChatThreadDetail, ChatThreadSummary, DISCOVER_DB_FILENAME, DiscoverCacheStats,
        DiscoverStore, DismissedItem, EntryLink, normalize_dismiss_reason, now_rfc3339,
        parse_timestamp,
    },
    web_fetch::WebFetcher,
};

struct ActiveDatabases {
    library_path: PathBuf,
    library_pool: SqlitePool,
    store: DiscoverStore,
}

pub struct DiscoverState {
    config_path: PathBuf,
    ai_config: RwLock<DiscoverAiConfig>,
    global_adult_enabled: AtomicBool,
    databases: RwLock<Option<ActiveDatabases>>,
    sync_lock: Mutex<()>,
    active_runs: Mutex<HashMap<String, CancellationToken>>,
    llm: Arc<LlmClient>,
    web_fetcher: Arc<WebFetcher>,
}

impl DiscoverState {
    pub fn from_config_dir(config_dir: PathBuf) -> Result<Self, String> {
        let config_path = config_path_in(&config_dir);
        let ai_config = load_ai_config(&config_path).unwrap_or_default();
        let llm = Arc::new(LlmClient::new()?);
        let web_fetcher = Arc::new(WebFetcher::new()?);
        Ok(Self {
            config_path,
            ai_config: RwLock::new(ai_config),
            global_adult_enabled: AtomicBool::new(false),
            databases: RwLock::new(None),
            sync_lock: Mutex::new(()),
            active_runs: Mutex::new(HashMap::new()),
            llm,
            web_fetcher,
        })
    }

    async fn require_databases(&self) -> Result<(SqlitePool, DiscoverStore), String> {
        let guard = self.databases.read().await;
        let Some(dbs) = guard.as_ref() else {
            return Err("Discover is still initializing — try again in a moment.".to_string());
        };
        Ok((dbs.library_pool.clone(), dbs.store.clone()))
    }

    async fn cancel_all_runs(&self) {
        let tokens: Vec<CancellationToken> = self
            .active_runs
            .lock()
            .await
            .drain()
            .map(|(_, token)| token)
            .collect();
        for token in tokens {
            token.cancel();
        }
    }
}

#[tauri::command]
pub async fn discover_sync_runtime(
    state: TauriState<'_, DiscoverState>,
    db_path: String,
    global_adult_enabled: bool,
) -> Result<(), String> {
    state
        .global_adult_enabled
        .store(global_adult_enabled, Ordering::Release);
    let _guard = state.sync_lock.lock().await;
    let normalized_library_path = normalize_database_path(&db_path)?;

    {
        let current = state.databases.read().await;
        if let Some(dbs) = current.as_ref()
            && dbs.library_path == normalized_library_path
        {
            return Ok(());
        }
    }

    state.cancel_all_runs().await;

    let discover_db_path = normalized_library_path
        .parent()
        .ok_or_else(|| "Media Logger database folder is unavailable.".to_string())?
        .join(DISCOVER_DB_FILENAME);

    let library_pool = open_library_read_only_pool(&normalized_library_path).await?;
    let store = match DiscoverStore::open(&discover_db_path).await {
        Ok(store) => store,
        Err(error) => {
            library_pool.close().await;
            return Err(error);
        }
    };

    let old = state.databases.write().await.replace(ActiveDatabases {
        library_path: normalized_library_path,
        library_pool,
        store,
    });
    if let Some(old) = old {
        old.library_pool.close().await;
        old.store.close().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn discover_suspend_runtime(state: TauriState<'_, DiscoverState>) -> Result<(), String> {
    let _guard = state.sync_lock.lock().await;
    state.cancel_all_runs().await;
    if let Some(old) = state.databases.write().await.take() {
        old.library_pool.close().await;
        old.store.close().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn discover_set_global_adult_policy(
    state: TauriState<'_, DiscoverState>,
    enabled: bool,
) -> Result<DiscoverAiConfigView, String> {
    state
        .global_adult_enabled
        .store(enabled, Ordering::Release);
    if !enabled {
        state.cancel_all_runs().await;
    }
    let config = state.ai_config.read().await;
    Ok(config.to_view(enabled))
}

#[tauri::command]
pub async fn discover_get_recommendations(
    state: TauriState<'_, DiscoverState>,
    cover_state: TauriState<'_, CoverSearchState>,
    request: DiscoverFeedRequest,
) -> Result<DiscoverFeedResponse, String> {
    let (library_pool, store) = state.require_databases().await?;
    build_discover_feed(&library_pool, &store, &cover_state, &request).await
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DismissItemRequest {
    pub provider: String,
    pub external_id: String,
    pub entry_type: String,
    pub title: String,
    pub poster_url: Option<String>,
    pub release_year: Option<i32>,
    pub reason: Option<String>,
}

#[tauri::command]
pub async fn discover_dismiss_item(
    state: TauriState<'_, DiscoverState>,
    item: DismissItemRequest,
) -> Result<DismissedItem, String> {
    let (_, store) = state.require_databases().await?;
    if item.provider.trim().is_empty() || item.external_id.trim().is_empty() {
        return Err("Recommendation identifier is missing.".to_string());
    }
    let record = DismissedItem {
        provider: item.provider.trim().to_string(),
        external_id: item.external_id.trim().to_string(),
        entry_type: item.entry_type.trim().to_string(),
        title: item.title.trim().to_string(),
        poster_url: item.poster_url,
        release_year: item.release_year,
        reason: normalize_dismiss_reason(item.reason.as_deref()).to_string(),
        dismissed_at: now_rfc3339(),
        returns_at: None,
    };
    store.dismiss_item(&record).await
}

#[tauri::command]
pub async fn discover_undismiss_item(
    state: TauriState<'_, DiscoverState>,
    provider: String,
    external_id: String,
) -> Result<bool, String> {
    let (_, store) = state.require_databases().await?;
    store.undismiss_item(provider.trim(), external_id.trim()).await
}

#[tauri::command]
pub async fn discover_list_dismissed(
    state: TauriState<'_, DiscoverState>,
) -> Result<Vec<DismissedItem>, String> {
    let (_, store) = state.require_databases().await?;
    store.list_dismissed().await
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpressionKey {
    pub provider: String,
    pub external_id: String,
}

/// Records which feed cards were actually looked at, so later sets can move on
/// from them. `batch_started_at` is the set they were shown in.
#[tauri::command]
pub async fn discover_record_impressions(
    state: TauriState<'_, DiscoverState>,
    batch_started_at: String,
    items: Vec<ImpressionKey>,
) -> Result<(), String> {
    let batch = parse_timestamp(&batch_started_at)
        .ok_or_else(|| "Discover set timestamp is invalid.".to_string())?;
    let (_, store) = state.require_databases().await?;
    let keys: Vec<(String, String)> = items
        .into_iter()
        .map(|item| (item.provider.trim().to_string(), item.external_id.trim().to_string()))
        .filter(|(provider, external_id)| !provider.is_empty() && !external_id.is_empty())
        .collect();
    store.record_impressions(batch, &keys).await
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordEntryLinkRequest {
    pub entry_id: i64,
    pub entry_type: String,
    pub game_provider: Option<String>,
    pub external_id: String,
    pub title: String,
    pub release_year: Option<i32>,
}

/// Opportunistically records a link into `discover.db` when a user picks cover
/// art from Cover Search and saves an entry.
#[tauri::command]
pub async fn discover_record_entry_link(
    state: TauriState<'_, DiscoverState>,
    request: RecordEntryLinkRequest,
) -> Result<(), String> {
    if request.entry_id <= 0 || request.external_id.trim().is_empty() {
        return Ok(());
    }
    let Some(provider) =
        canonical_provider_from_cover(&request.entry_type, request.game_provider.as_deref())
    else {
        return Ok(());
    };
    let Ok((_, store)) = state.require_databases().await else {
        return Ok(());
    };
    store
        .upsert_entry_link(&EntryLink {
            entry_id: request.entry_id,
            provider: provider.to_string(),
            external_id: request.external_id.trim().to_string(),
            canonical_title: request.title.trim().to_string(),
            alt_titles: Vec::new(),
            release_year: request.release_year,
            confidence: 1.0,
            updated_at: now_rfc3339(),
        })
        .await
}

#[tauri::command]
pub async fn discover_clear_cache(
    state: TauriState<'_, DiscoverState>,
) -> Result<DiscoverCacheStats, String> {
    let (_, store) = state.require_databases().await?;
    store.clear_cache().await?;
    store.cache_stats().await
}

#[tauri::command]
pub async fn discover_get_cache_stats(
    state: TauriState<'_, DiscoverState>,
) -> Result<DiscoverCacheStats, String> {
    let (_, store) = state.require_databases().await?;
    store.cache_stats().await
}

#[tauri::command]
pub async fn discover_get_ai_config(
    state: TauriState<'_, DiscoverState>,
) -> Result<DiscoverAiConfigView, String> {
    let config = state.ai_config.read().await;
    Ok(config.to_view(state.global_adult_enabled.load(Ordering::Acquire)))
}

#[tauri::command]
pub async fn discover_save_ai_config(
    state: TauriState<'_, DiscoverState>,
    update: DiscoverAiConfigUpdate,
) -> Result<DiscoverAiConfigView, String> {
    let mut config = state.ai_config.write().await;
    let mut next = config.clone();
    if let Some(base_url) = update.base_url {
        next.base_url = validate_and_normalize_base_url(&base_url)?;
    }
    if let Some(api_key) = update.api_key {
        next.api_key = api_key.trim().to_string();
    }
    if let Some(model) = update.model {
        next.model = model.trim().to_string();
    }
    if let Some(include_notes) = update.include_notes {
        next.include_notes = include_notes;
    }
    if let Some(adult_opt_in) = update.adult_opt_in {
        next.adult_opt_in = adult_opt_in;
    }
    save_ai_config(&state.config_path, &next)?;
    *config = next;
    Ok(config.to_view(state.global_adult_enabled.load(Ordering::Acquire)))
}

#[tauri::command]
pub async fn discover_clear_ai_key(
    state: TauriState<'_, DiscoverState>,
) -> Result<DiscoverAiConfigView, String> {
    let mut config = state.ai_config.write().await;
    let mut next = config.clone();
    next.api_key.clear();
    save_ai_config(&state.config_path, &next)?;
    *config = next;
    Ok(config.to_view(state.global_adult_enabled.load(Ordering::Acquire)))
}

#[tauri::command]
pub async fn discover_fetch_models(
    state: TauriState<'_, DiscoverState>,
    base_url: Option<String>,
    api_key: Option<String>,
) -> Result<Vec<ModelOption>, String> {
    let saved = state.ai_config.read().await.clone();
    let effective_url = base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved.base_url);
    let effective_key = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved.api_key);
    state.llm.fetch_models(effective_url, effective_key).await
}

#[tauri::command]
pub async fn discover_list_threads(
    state: TauriState<'_, DiscoverState>,
) -> Result<Vec<ChatThreadSummary>, String> {
    let (_, store) = state.require_databases().await?;
    store.list_threads().await
}

#[tauri::command]
pub async fn discover_get_thread(
    state: TauriState<'_, DiscoverState>,
    thread_id: String,
) -> Result<Option<ChatThreadDetail>, String> {
    let (_, store) = state.require_databases().await?;
    store.get_thread(thread_id.trim()).await
}

#[tauri::command]
pub async fn discover_create_thread(
    state: TauriState<'_, DiscoverState>,
    title: Option<String>,
) -> Result<ChatThreadSummary, String> {
    let (_, store) = state.require_databases().await?;
    store.create_thread(title.as_deref()).await
}

#[tauri::command]
pub async fn discover_delete_thread(
    state: TauriState<'_, DiscoverState>,
    thread_id: String,
) -> Result<bool, String> {
    let trimmed = thread_id.trim();
    if let Some(token) = state.active_runs.lock().await.remove(trimmed) {
        token.cancel();
    }
    let (_, store) = state.require_databases().await?;
    store.delete_thread(trimmed).await
}

#[tauri::command]
pub async fn discover_send_message(
    state: TauriState<'_, DiscoverState>,
    cover_state: TauriState<'_, CoverSearchState>,
    request: SendChatRequest,
    on_event: Channel<DiscoverChatEvent>,
) -> Result<(), String> {
    let (library_pool, store) = state.require_databases().await?;
    let ai_config = state.ai_config.read().await.clone();
    let include_adult =
        state.global_adult_enabled.load(Ordering::Acquire) && ai_config.adult_opt_in;

    let run_key = request
        .thread_id
        .clone()
        .unwrap_or_else(|| "__active__".to_string());
    let cancel = CancellationToken::new();
    {
        let mut runs = state.active_runs.lock().await;
        if let Some(previous) = runs.insert(run_key.clone(), cancel.clone()) {
            previous.cancel();
        }
    }

    let result = run_agent_turn(
        AgentDeps {
            library_pool: &library_pool,
            store: &store,
            cover_state: &cover_state,
            llm: &state.llm,
            web_fetcher: &state.web_fetcher,
            ai_config: &ai_config,
            include_adult,
        },
        request,
        cancel,
        on_event,
    )
    .await;

    state.active_runs.lock().await.remove(&run_key);
    result
}

#[tauri::command]
pub async fn discover_cancel_run(
    state: TauriState<'_, DiscoverState>,
    thread_id: Option<String>,
) -> Result<(), String> {
    match thread_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => {
            let mut runs = state.active_runs.lock().await;
            if let Some(token) = runs.remove(id) {
                token.cancel();
            }
            if let Some(token) = runs.remove("__active__") {
                token.cancel();
            }
        }
        None => state.cancel_all_runs().await,
    }
    Ok(())
}
