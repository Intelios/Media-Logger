//! Dedicated SQLite storage (`discover.db`) kept beside `media_logger.db`.
//!
//! Keeping recommendations, external ID links, dismissals, API caches, and
//! saved AI chat threads out of `media_logger.db` keeps backups and the user's
//! personal log lean. Tables split cleanly into durable user state
//! (`entry_links`, `dismissed_items`, `impressions`, `chat_threads`,
//! `chat_messages`) and disposable API caches (`catalog_items`,
//! `recommendation_edges`).

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    time::Duration,
};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};
use uuid::Uuid;

pub const DISCOVER_DB_FILENAME: &str = "discover.db";
const DISCOVER_SCHEMA_VERSION: i64 = 3;
const CACHE_TTL_DAYS: i64 = 7;
/// How long a "Not now" dismissal keeps a title off the feed.
const NOT_NOW_DAYS: i64 = 30;
/// Views older than this are forgotten, comfortably past the longest rest.
const IMPRESSION_RETENTION_DAYS: i64 = 180;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryLink {
    pub entry_id: i64,
    pub provider: String,
    pub external_id: String,
    pub canonical_title: String,
    pub alt_titles: Vec<String>,
    pub release_year: Option<i32>,
    pub confidence: f64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    pub provider: String,
    pub external_id: String,
    pub entry_type: String,
    pub title: String,
    pub alt_titles: Vec<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub original_poster_url: Option<String>,
    pub release_year: Option<i32>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub vote_average: Option<f64>,
    pub vote_count: Option<i64>,
    pub popularity: Option<f64>,
    pub source_url: String,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendationEdge {
    pub provider: String,
    pub seed_external_id: String,
    pub target_external_id: String,
    pub edge_kind: String,
    pub weight: f64,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DismissedItem {
    pub provider: String,
    pub external_id: String,
    pub entry_type: String,
    pub title: String,
    pub poster_url: Option<String>,
    pub release_year: Option<i32>,
    /// One of `not_interested`, `tried_dropped`, `already_seen`, or `not_now`.
    pub reason: String,
    pub dismissed_at: String,
    /// When a `not_now` title comes back. `None` for permanent dismissals.
    #[serde(default)]
    pub returns_at: Option<String>,
}

/// How often, and how recently, a title was seen in earlier Discover sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImpressionHistory {
    pub views: u32,
    /// Start of the last set the title was seen in.
    pub last_seen: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedMatch {
    pub entry_id: i64,
    pub title: String,
    pub score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverRecommendation {
    pub provider: String,
    pub external_id: String,
    pub entry_type: String,
    pub title: String,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub original_poster_url: Option<String>,
    pub release_year: Option<i32>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub vote_average: Option<f64>,
    pub vote_count: Option<i64>,
    pub source_url: String,
    pub match_score: f64,
    pub reason: String,
    pub matched_seeds: Vec<SeedMatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolEventSummary {
    pub call_id: String,
    pub name: String,
    pub label: String,
    pub ok: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatThreadSummary {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub message_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageRecord {
    pub id: i64,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub reasoning: Option<String>,
    pub tool_events: Vec<ToolEventSummary>,
    pub cards: Vec<DiscoverRecommendation>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatThreadDetail {
    pub thread: ChatThreadSummary,
    pub messages: Vec<ChatMessageRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverCacheStats {
    pub cached_items: i64,
    pub cached_edges: i64,
    pub linked_entries: i64,
    pub dismissed_count: i64,
    pub thread_count: i64,
}

#[derive(Debug, Clone)]
pub struct DiscoverStore {
    pool: SqlitePool,
}

/// The one timestamp format stored in discover.db, so text comparison in SQL
/// orders timestamps correctly.
pub fn format_timestamp(value: DateTime<Utc>) -> String {
    value.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn parse_timestamp(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value.trim())
        .ok()
        .map(|parsed| parsed.with_timezone(&Utc))
}

pub fn now_rfc3339() -> String {
    format_timestamp(Utc::now())
}

pub fn is_fresh_timestamp(timestamp: &str, ttl_days: i64) -> bool {
    let Some(parsed) = parse_timestamp(timestamp) else {
        return false;
    };
    let age = Utc::now().signed_duration_since(parsed);
    age.num_seconds() >= 0 && age <= chrono::Duration::days(ttl_days)
}

pub fn normalize_dismiss_reason(reason: Option<&str>) -> &'static str {
    match reason.map(str::trim).unwrap_or("not_interested") {
        "tried_dropped" => "tried_dropped",
        "already_seen" => "already_seen",
        "not_now" => "not_now",
        _ => "not_interested",
    }
}

/// When a dismissal lapses: `not_now` is a snooze, every other reason is final.
fn dismissal_returns_at(reason: &str, dismissed_at: &str) -> Option<DateTime<Utc>> {
    (reason == "not_now")
        .then(|| parse_timestamp(dismissed_at))
        .flatten()
        .map(|at| at + chrono::Duration::days(NOT_NOW_DAYS))
}

impl DiscoverStore {
    pub async fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create Discover data folder: {error}"))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .min_connections(1)
            .acquire_timeout(Duration::from_secs(5))
            .connect_with(options)
            .await
            .map_err(|error| format!("Could not open discover.db: {error}"))?;
        let store = Self { pool };
        store.migrate().await?;
        Ok(store)
    }

    pub async fn close(&self) {
        self.pool.close().await;
    }

    async fn migrate(&self) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to start discover.db migration: {error}"))?;

        let statements = [
            "CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS entry_links (
                entry_id INTEGER NOT NULL,
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                canonical_title TEXT NOT NULL,
                alt_titles_json TEXT NOT NULL DEFAULT '[]',
                release_year INTEGER,
                confidence REAL NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (entry_id, provider)
            )",
            "CREATE INDEX IF NOT EXISTS idx_entry_links_external
                ON entry_links(provider, external_id)",
            "CREATE TABLE IF NOT EXISTS dismissed_items (
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                entry_type TEXT NOT NULL,
                title TEXT NOT NULL,
                poster_url TEXT,
                release_year INTEGER,
                reason TEXT NOT NULL DEFAULT 'not_interested',
                dismissed_at TEXT NOT NULL,
                PRIMARY KEY (provider, external_id)
            )",
            // One row per title per set it was seen in, so recording is idempotent
            // and a feed can ask what had been seen before its own set began.
            "CREATE TABLE IF NOT EXISTS impressions (
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                batch_started_at TEXT NOT NULL,
                PRIMARY KEY (provider, external_id, batch_started_at)
            ) WITHOUT ROWID",
            "CREATE TABLE IF NOT EXISTS chat_threads (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                reasoning TEXT,
                tool_events_json TEXT,
                cards_json TEXT,
                created_at TEXT NOT NULL
            )",
            "CREATE INDEX IF NOT EXISTS idx_chat_messages_thread
                ON chat_messages(thread_id, id)",
            "CREATE TABLE IF NOT EXISTS catalog_items (
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                entry_type TEXT NOT NULL,
                title TEXT NOT NULL,
                alt_titles_json TEXT NOT NULL DEFAULT '[]',
                overview TEXT,
                poster_url TEXT,
                original_poster_url TEXT,
                release_year INTEGER,
                genres_json TEXT NOT NULL DEFAULT '[]',
                tags_json TEXT NOT NULL DEFAULT '[]',
                vote_average REAL,
                vote_count INTEGER,
                popularity REAL,
                source_url TEXT NOT NULL,
                fetched_at TEXT NOT NULL,
                PRIMARY KEY (provider, external_id)
            )",
            "CREATE TABLE IF NOT EXISTS recommendation_edges (
                provider TEXT NOT NULL,
                seed_external_id TEXT NOT NULL,
                target_external_id TEXT NOT NULL,
                edge_kind TEXT NOT NULL,
                weight REAL NOT NULL,
                fetched_at TEXT NOT NULL,
                PRIMARY KEY (provider, seed_external_id, target_external_id, edge_kind)
            )",
            "CREATE INDEX IF NOT EXISTS idx_rec_edges_seed
                ON recommendation_edges(provider, seed_external_id)",
        ];

        for sql in statements {
            sqlx::query(sql)
                .execute(&mut *tx)
                .await
                .map_err(|error| format!("Failed to initialize discover.db schema: {error}"))?;
        }

        // Schema v2 upgrade: add `reasoning` column to pre-existing chat_messages tables.
        let existing_cols: Vec<(i64, String)> =
            sqlx::query_as("SELECT cid, name FROM pragma_table_info('chat_messages')")
                .fetch_all(&mut *tx)
                .await
                .map_err(|error| format!("Failed to inspect chat_messages columns: {error}"))?;
        if !existing_cols.iter().any(|(_, name)| name == "reasoning") {
            sqlx::query("ALTER TABLE chat_messages ADD COLUMN reasoning TEXT")
                .execute(&mut *tx)
                .await
                .map_err(|error| format!("Failed to add reasoning column to chat_messages: {error}"))?;
        }

        sqlx::query("DELETE FROM impressions WHERE batch_started_at < ?")
            .bind(format_timestamp(
                Utc::now() - chrono::Duration::days(IMPRESSION_RETENTION_DAYS),
            ))
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to prune old Discover views: {error}"))?;

        sqlx::query(
            "INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .bind(DISCOVER_SCHEMA_VERSION.to_string())
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("Failed to stamp discover.db schema version: {error}"))?;

        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit discover.db migration: {error}"))?;
        Ok(())
    }

    // ── Entry links ──────────────────────────────────────────────────────

    pub async fn upsert_entry_link(&self, link: &EntryLink) -> Result<(), String> {
        let alt_json = serde_json::to_string(&link.alt_titles).unwrap_or_else(|_| "[]".to_string());
        sqlx::query(
            "INSERT INTO entry_links
             (entry_id, provider, external_id, canonical_title, alt_titles_json, release_year, confidence, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(entry_id, provider) DO UPDATE SET
                external_id = excluded.external_id,
                canonical_title = excluded.canonical_title,
                alt_titles_json = excluded.alt_titles_json,
                release_year = excluded.release_year,
                confidence = excluded.confidence,
                updated_at = excluded.updated_at",
        )
        .bind(link.entry_id)
        .bind(&link.provider)
        .bind(&link.external_id)
        .bind(&link.canonical_title)
        .bind(alt_json)
        .bind(link.release_year)
        .bind(link.confidence)
        .bind(&link.updated_at)
        .execute(&self.pool)
        .await
        .map_err(|error| format!("Failed to save entry link: {error}"))?;
        Ok(())
    }

    pub async fn get_entry_link(
        &self,
        entry_id: i64,
        provider: &str,
    ) -> Result<Option<EntryLink>, String> {
        let row = sqlx::query_as::<_, EntryLinkRow>(
            "SELECT entry_id, provider, external_id, canonical_title, alt_titles_json,
                    release_year, confidence, updated_at
             FROM entry_links WHERE entry_id = ? AND provider = ?",
        )
        .bind(entry_id)
        .bind(provider)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| format!("Failed to read entry link: {error}"))?;
        Ok(row.map(EntryLink::from))
    }

    pub async fn all_linked_external_ids(&self) -> Result<HashSet<(String, String)>, String> {
        let rows: Vec<(String, String)> =
            sqlx::query_as("SELECT provider, external_id FROM entry_links")
                .fetch_all(&self.pool)
                .await
                .map_err(|error| format!("Failed to read linked IDs: {error}"))?;
        Ok(rows.into_iter().collect())
    }

    // ── Dismissed items ──────────────────────────────────────────────────

    pub async fn dismiss_item(&self, item: &DismissedItem) -> Result<DismissedItem, String> {
        let reason = normalize_dismiss_reason(Some(&item.reason)).to_string();
        let dismissed_at = if item.dismissed_at.trim().is_empty() {
            now_rfc3339()
        } else {
            item.dismissed_at.clone()
        };
        sqlx::query(
            "INSERT INTO dismissed_items
             (provider, external_id, entry_type, title, poster_url, release_year, reason, dismissed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(provider, external_id) DO UPDATE SET
                entry_type = excluded.entry_type,
                title = excluded.title,
                poster_url = COALESCE(excluded.poster_url, dismissed_items.poster_url),
                release_year = COALESCE(excluded.release_year, dismissed_items.release_year),
                reason = excluded.reason,
                dismissed_at = excluded.dismissed_at",
        )
        .bind(&item.provider)
        .bind(&item.external_id)
        .bind(&item.entry_type)
        .bind(&item.title)
        .bind(&item.poster_url)
        .bind(item.release_year)
        .bind(&reason)
        .bind(&dismissed_at)
        .execute(&self.pool)
        .await
        .map_err(|error| format!("Failed to dismiss recommendation: {error}"))?;

        Ok(DismissedItem {
            returns_at: dismissal_returns_at(&reason, &dismissed_at).map(format_timestamp),
            reason,
            dismissed_at,
            ..item.clone()
        })
    }

    pub async fn undismiss_item(&self, provider: &str, external_id: &str) -> Result<bool, String> {
        let result = sqlx::query(
            "DELETE FROM dismissed_items WHERE provider = ? AND external_id = ?",
        )
        .bind(provider)
        .bind(external_id)
        .execute(&self.pool)
        .await
        .map_err(|error| format!("Failed to restore dismissed item: {error}"))?;
        Ok(result.rows_affected() > 0)
    }

    /// Dismissals still in force. A lapsed `not_now` is left out, which is what
    /// lets the title back into the feed and the AI agent's catalog results.
    pub async fn list_dismissed(&self) -> Result<Vec<DismissedItem>, String> {
        let rows = sqlx::query_as::<_, DismissedItemRow>(
            "SELECT provider, external_id, entry_type, title, poster_url,
                    release_year, reason, dismissed_at
             FROM dismissed_items
             ORDER BY dismissed_at DESC, title COLLATE NOCASE ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|error| format!("Failed to list dismissed recommendations: {error}"))?;
        let now = Utc::now();
        Ok(rows
            .into_iter()
            .filter(|row| {
                dismissal_returns_at(&row.reason, &row.dismissed_at)
                    .is_none_or(|returns_at| returns_at > now)
            })
            .map(DismissedItem::from)
            .collect())
    }

    // ── Impressions ──────────────────────────────────────────────────────

    /// Records that titles were seen in the set that began at `batch`. Seeing a
    /// title again in the same set changes nothing.
    pub async fn record_impressions(
        &self,
        batch: DateTime<Utc>,
        keys: &[(String, String)],
    ) -> Result<(), String> {
        if keys.is_empty() {
            return Ok(());
        }
        let batch = format_timestamp(batch);
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to begin saving Discover views: {error}"))?;
        for (provider, external_id) in keys {
            sqlx::query(
                "INSERT OR IGNORE INTO impressions (provider, external_id, batch_started_at)
                 VALUES (?, ?, ?)",
            )
            .bind(provider)
            .bind(external_id)
            .bind(&batch)
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to save Discover view: {error}"))?;
        }
        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit Discover views: {error}"))?;
        Ok(())
    }

    /// What had been seen before the set that began at `batch`. Views from that
    /// set itself are excluded, so refetching it never changes its order.
    pub async fn impressions_before(
        &self,
        batch: DateTime<Utc>,
    ) -> Result<HashMap<(String, String), ImpressionHistory>, String> {
        let rows: Vec<(String, String, i64, String)> = sqlx::query_as(
            "SELECT provider, external_id, COUNT(*), MAX(batch_started_at)
             FROM impressions
             WHERE batch_started_at < ?
             GROUP BY provider, external_id",
        )
        .bind(format_timestamp(batch))
        .fetch_all(&self.pool)
        .await
        .map_err(|error| format!("Failed to read Discover views: {error}"))?;
        Ok(rows
            .into_iter()
            .filter_map(|(provider, external_id, views, last_seen)| {
                let history = ImpressionHistory {
                    views: u32::try_from(views).unwrap_or(u32::MAX),
                    last_seen: parse_timestamp(&last_seen)?,
                };
                Some(((provider, external_id), history))
            })
            .collect())
    }

    // ── Catalog & edges cache ────────────────────────────────────────────

    pub async fn upsert_catalog_items(&self, items: &[CatalogItem]) -> Result<(), String> {
        if items.is_empty() {
            return Ok(());
        }
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to begin catalog cache transaction: {error}"))?;
        for item in items {
            let alt_json = serde_json::to_string(&item.alt_titles).unwrap_or_else(|_| "[]".into());
            let genres_json = serde_json::to_string(&item.genres).unwrap_or_else(|_| "[]".into());
            let tags_json = serde_json::to_string(&item.tags).unwrap_or_else(|_| "[]".into());
            sqlx::query(
                "INSERT INTO catalog_items
                 (provider, external_id, entry_type, title, alt_titles_json, overview, poster_url,
                  original_poster_url, release_year, genres_json, tags_json, vote_average,
                  vote_count, popularity, source_url, fetched_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(provider, external_id) DO UPDATE SET
                    entry_type = excluded.entry_type,
                    title = excluded.title,
                    alt_titles_json = excluded.alt_titles_json,
                    overview = COALESCE(excluded.overview, catalog_items.overview),
                    poster_url = COALESCE(excluded.poster_url, catalog_items.poster_url),
                    original_poster_url = COALESCE(excluded.original_poster_url, catalog_items.original_poster_url),
                    release_year = COALESCE(excluded.release_year, catalog_items.release_year),
                    genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE catalog_items.genres_json END,
                    tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE catalog_items.tags_json END,
                    vote_average = COALESCE(excluded.vote_average, catalog_items.vote_average),
                    vote_count = COALESCE(excluded.vote_count, catalog_items.vote_count),
                    popularity = COALESCE(excluded.popularity, catalog_items.popularity),
                    source_url = excluded.source_url,
                    fetched_at = excluded.fetched_at",
            )
            .bind(&item.provider)
            .bind(&item.external_id)
            .bind(&item.entry_type)
            .bind(&item.title)
            .bind(alt_json)
            .bind(&item.overview)
            .bind(&item.poster_url)
            .bind(&item.original_poster_url)
            .bind(item.release_year)
            .bind(genres_json)
            .bind(tags_json)
            .bind(item.vote_average)
            .bind(item.vote_count)
            .bind(item.popularity)
            .bind(&item.source_url)
            .bind(&item.fetched_at)
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to cache catalog item: {error}"))?;
        }
        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit catalog cache: {error}"))?;
        Ok(())
    }

    pub async fn get_catalog_item(
        &self,
        provider: &str,
        external_id: &str,
    ) -> Result<Option<CatalogItem>, String> {
        let row = sqlx::query_as::<_, CatalogItemRow>(
            "SELECT provider, external_id, entry_type, title, alt_titles_json, overview,
                    poster_url, original_poster_url, release_year, genres_json, tags_json,
                    vote_average, vote_count, popularity, source_url, fetched_at
             FROM catalog_items WHERE provider = ? AND external_id = ?",
        )
        .bind(provider)
        .bind(external_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| format!("Failed to read cached catalog item: {error}"))?;
        Ok(row.map(CatalogItem::from))
    }

    pub async fn get_catalog_items_batch(
        &self,
        keys: &[(String, String)],
    ) -> Result<HashMap<(String, String), CatalogItem>, String> {
        let mut map = HashMap::new();
        for (provider, external_id) in keys {
            if let Some(item) = self.get_catalog_item(provider, external_id).await? {
                map.insert((item.provider.clone(), item.external_id.clone()), item);
            }
        }
        Ok(map)
    }

    pub async fn replace_seed_edges(
        &self,
        provider: &str,
        seed_external_id: &str,
        edges: &[RecommendationEdge],
    ) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to begin recommendation edge update: {error}"))?;
        sqlx::query(
            "DELETE FROM recommendation_edges WHERE provider = ? AND seed_external_id = ?",
        )
        .bind(provider)
        .bind(seed_external_id)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("Failed to clear stale recommendation edges: {error}"))?;
        for edge in edges {
            sqlx::query(
                "INSERT INTO recommendation_edges
                 (provider, seed_external_id, target_external_id, edge_kind, weight, fetched_at)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(provider, seed_external_id, target_external_id, edge_kind) DO UPDATE SET
                    weight = excluded.weight,
                    fetched_at = excluded.fetched_at",
            )
            .bind(&edge.provider)
            .bind(&edge.seed_external_id)
            .bind(&edge.target_external_id)
            .bind(&edge.edge_kind)
            .bind(edge.weight)
            .bind(&edge.fetched_at)
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to cache recommendation edge: {error}"))?;
        }
        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit recommendation edges: {error}"))?;
        Ok(())
    }

    /// Returns cached edges for a seed when fresh within the 7-day TTL.
    pub async fn get_fresh_seed_edges(
        &self,
        provider: &str,
        seed_external_id: &str,
    ) -> Result<Option<Vec<RecommendationEdge>>, String> {
        let rows = sqlx::query_as::<_, RecommendationEdgeRow>(
            "SELECT provider, seed_external_id, target_external_id, edge_kind, weight, fetched_at
             FROM recommendation_edges
             WHERE provider = ? AND seed_external_id = ?",
        )
        .bind(provider)
        .bind(seed_external_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| format!("Failed to read cached recommendation edges: {error}"))?;
        if rows.is_empty() {
            return Ok(None);
        }
        let all_fresh = rows
            .iter()
            .all(|row| is_fresh_timestamp(&row.fetched_at, CACHE_TTL_DAYS));
        if !all_fresh {
            return Ok(None);
        }
        Ok(Some(rows.into_iter().map(RecommendationEdge::from).collect()))
    }

    /// Clears only disposable API caches, preserving dismissals, views, links, and saved chats.
    pub async fn clear_cache(&self) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to begin cache clear: {error}"))?;
        sqlx::query("DELETE FROM recommendation_edges")
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to clear recommendation edges: {error}"))?;
        sqlx::query("DELETE FROM catalog_items")
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to clear catalog cache: {error}"))?;
        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit cache clear: {error}"))?;
        Ok(())
    }

    pub async fn cache_stats(&self) -> Result<DiscoverCacheStats, String> {
        let cached_items: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM catalog_items")
            .fetch_one(&self.pool)
            .await
            .unwrap_or(0);
        let cached_edges: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM recommendation_edges")
            .fetch_one(&self.pool)
            .await
            .unwrap_or(0);
        let linked_entries: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM entry_links")
            .fetch_one(&self.pool)
            .await
            .unwrap_or(0);
        let dismissed_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM dismissed_items")
            .fetch_one(&self.pool)
            .await
            .unwrap_or(0);
        let thread_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chat_threads")
            .fetch_one(&self.pool)
            .await
            .unwrap_or(0);
        Ok(DiscoverCacheStats {
            cached_items,
            cached_edges,
            linked_entries,
            dismissed_count,
            thread_count,
        })
    }

    // ── Saved AI chat threads & messages ─────────────────────────────────

    pub async fn create_thread(&self, title: Option<&str>) -> Result<ChatThreadSummary, String> {
        let id = Uuid::new_v4().to_string();
        let now = now_rfc3339();
        let title = title
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("New conversation")
            .chars()
            .take(120)
            .collect::<String>();
        sqlx::query(
            "INSERT INTO chat_threads (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&title)
        .bind(&now)
        .bind(&now)
        .execute(&self.pool)
        .await
        .map_err(|error| format!("Failed to create chat thread: {error}"))?;
        Ok(ChatThreadSummary {
            id,
            title,
            created_at: now.clone(),
            updated_at: now,
            message_count: 0,
        })
    }

    pub async fn list_threads(&self) -> Result<Vec<ChatThreadSummary>, String> {
        let rows = sqlx::query_as::<_, ChatThreadRow>(
            "SELECT t.id, t.title, t.created_at, t.updated_at,
                    (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count
             FROM chat_threads t
             ORDER BY t.updated_at DESC, t.created_at DESC
             LIMIT 100",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|error| format!("Failed to list chat threads: {error}"))?;
        Ok(rows.into_iter().map(ChatThreadSummary::from).collect())
    }

    pub async fn get_thread(&self, thread_id: &str) -> Result<Option<ChatThreadDetail>, String> {
        let Some(thread) = sqlx::query_as::<_, ChatThreadRow>(
            "SELECT t.id, t.title, t.created_at, t.updated_at,
                    (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count
             FROM chat_threads t WHERE t.id = ?",
        )
        .bind(thread_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| format!("Failed to load chat thread: {error}"))?
        else {
            return Ok(None);
        };

        let messages = sqlx::query_as::<_, ChatMessageRow>(
            "SELECT id, thread_id, role, content, reasoning, tool_events_json, cards_json, created_at
             FROM chat_messages
             WHERE thread_id = ?
             ORDER BY id ASC",
        )
        .bind(thread_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| format!("Failed to load chat messages: {error}"))?;

        Ok(Some(ChatThreadDetail {
            thread: ChatThreadSummary::from(thread),
            messages: messages.into_iter().map(ChatMessageRecord::from).collect(),
        }))
    }

    pub async fn update_thread_title(&self, thread_id: &str, title: &str) -> Result<(), String> {
        let trimmed: String = title.trim().chars().take(120).collect();
        if trimmed.is_empty() {
            return Ok(());
        }
        sqlx::query("UPDATE chat_threads SET title = ?, updated_at = ? WHERE id = ?")
            .bind(trimmed)
            .bind(now_rfc3339())
            .bind(thread_id)
            .execute(&self.pool)
            .await
            .map_err(|error| format!("Failed to update chat title: {error}"))?;
        Ok(())
    }

    pub async fn append_message(
        &self,
        thread_id: &str,
        role: &str,
        content: &str,
        reasoning: Option<&str>,
        tool_events: &[ToolEventSummary],
        cards: &[DiscoverRecommendation],
    ) -> Result<ChatMessageRecord, String> {
        let created_at = now_rfc3339();
        let cleaned_reasoning = reasoning
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let tool_events_json = (!tool_events.is_empty())
            .then(|| serde_json::to_string(tool_events).ok())
            .flatten();
        let cards_json = (!cards.is_empty())
            .then(|| serde_json::to_string(cards).ok())
            .flatten();

        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| format!("Failed to start message save: {error}"))?;

        let result = sqlx::query(
            "INSERT INTO chat_messages
             (thread_id, role, content, reasoning, tool_events_json, cards_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(thread_id)
        .bind(role)
        .bind(content)
        .bind(&cleaned_reasoning)
        .bind(&tool_events_json)
        .bind(&cards_json)
        .bind(&created_at)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("Failed to save chat message: {error}"))?;

        sqlx::query("UPDATE chat_threads SET updated_at = ? WHERE id = ?")
            .bind(&created_at)
            .bind(thread_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| format!("Failed to update thread timestamp: {error}"))?;

        tx.commit()
            .await
            .map_err(|error| format!("Failed to commit chat message: {error}"))?;

        Ok(ChatMessageRecord {
            id: result.last_insert_rowid(),
            thread_id: thread_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            reasoning: cleaned_reasoning,
            tool_events: tool_events.to_vec(),
            cards: cards.to_vec(),
            created_at,
        })
    }

    pub async fn delete_thread(&self, thread_id: &str) -> Result<bool, String> {
        let result = sqlx::query("DELETE FROM chat_threads WHERE id = ?")
            .bind(thread_id)
            .execute(&self.pool)
            .await
            .map_err(|error| format!("Failed to delete chat thread: {error}"))?;
        Ok(result.rows_affected() > 0)
    }
}

#[derive(Debug, sqlx::FromRow)]
struct EntryLinkRow {
    entry_id: i64,
    provider: String,
    external_id: String,
    canonical_title: String,
    alt_titles_json: String,
    release_year: Option<i32>,
    confidence: f64,
    updated_at: String,
}

impl From<EntryLinkRow> for EntryLink {
    fn from(row: EntryLinkRow) -> Self {
        Self {
            entry_id: row.entry_id,
            provider: row.provider,
            external_id: row.external_id,
            canonical_title: row.canonical_title,
            alt_titles: serde_json::from_str(&row.alt_titles_json).unwrap_or_default(),
            release_year: row.release_year,
            confidence: row.confidence,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct CatalogItemRow {
    provider: String,
    external_id: String,
    entry_type: String,
    title: String,
    alt_titles_json: String,
    overview: Option<String>,
    poster_url: Option<String>,
    original_poster_url: Option<String>,
    release_year: Option<i32>,
    genres_json: String,
    tags_json: String,
    vote_average: Option<f64>,
    vote_count: Option<i64>,
    popularity: Option<f64>,
    source_url: String,
    fetched_at: String,
}

impl From<CatalogItemRow> for CatalogItem {
    fn from(row: CatalogItemRow) -> Self {
        Self {
            provider: row.provider,
            external_id: row.external_id,
            entry_type: row.entry_type,
            title: row.title,
            alt_titles: serde_json::from_str(&row.alt_titles_json).unwrap_or_default(),
            overview: row.overview,
            poster_url: row.poster_url,
            original_poster_url: row.original_poster_url,
            release_year: row.release_year,
            genres: serde_json::from_str(&row.genres_json).unwrap_or_default(),
            tags: serde_json::from_str(&row.tags_json).unwrap_or_default(),
            vote_average: row.vote_average,
            vote_count: row.vote_count,
            popularity: row.popularity,
            source_url: row.source_url,
            fetched_at: row.fetched_at,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct RecommendationEdgeRow {
    provider: String,
    seed_external_id: String,
    target_external_id: String,
    edge_kind: String,
    weight: f64,
    fetched_at: String,
}

impl From<RecommendationEdgeRow> for RecommendationEdge {
    fn from(row: RecommendationEdgeRow) -> Self {
        Self {
            provider: row.provider,
            seed_external_id: row.seed_external_id,
            target_external_id: row.target_external_id,
            edge_kind: row.edge_kind,
            weight: row.weight,
            fetched_at: row.fetched_at,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct DismissedItemRow {
    provider: String,
    external_id: String,
    entry_type: String,
    title: String,
    poster_url: Option<String>,
    release_year: Option<i32>,
    reason: String,
    dismissed_at: String,
}

impl From<DismissedItemRow> for DismissedItem {
    fn from(row: DismissedItemRow) -> Self {
        Self {
            returns_at: dismissal_returns_at(&row.reason, &row.dismissed_at).map(format_timestamp),
            provider: row.provider,
            external_id: row.external_id,
            entry_type: row.entry_type,
            title: row.title,
            poster_url: row.poster_url,
            release_year: row.release_year,
            reason: row.reason,
            dismissed_at: row.dismissed_at,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct ChatThreadRow {
    id: String,
    title: String,
    created_at: String,
    updated_at: String,
    message_count: i64,
}

impl From<ChatThreadRow> for ChatThreadSummary {
    fn from(row: ChatThreadRow) -> Self {
        Self {
            id: row.id,
            title: row.title,
            created_at: row.created_at,
            updated_at: row.updated_at,
            message_count: row.message_count,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct ChatMessageRow {
    id: i64,
    thread_id: String,
    role: String,
    content: String,
    reasoning: Option<String>,
    tool_events_json: Option<String>,
    cards_json: Option<String>,
    created_at: String,
}

impl From<ChatMessageRow> for ChatMessageRecord {
    fn from(row: ChatMessageRow) -> Self {
        Self {
            id: row.id,
            thread_id: row.thread_id,
            role: row.role,
            content: row.content,
            reasoning: row.reasoning,
            tool_events: row
                .tool_events_json
                .as_deref()
                .and_then(|json| serde_json::from_str(json).ok())
                .unwrap_or_default(),
            cards: row
                .cards_json
                .as_deref()
                .and_then(|json| serde_json::from_str(json).ok())
                .unwrap_or_default(),
            created_at: row.created_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use super::*;

    fn temp_db_path(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "media-logger-discover-test-{label}-{}.db",
            Uuid::new_v4()
        ))
    }

    #[tokio::test]
    async fn durable_tables_survive_cache_clear_and_threads_cascade_delete() {
        let path = temp_db_path("store");
        let store = DiscoverStore::open(&path).await.unwrap();

        let now = now_rfc3339();
        store
            .upsert_entry_link(&EntryLink {
                entry_id: 42,
                provider: "tmdb_movie".into(),
                external_id: "550".into(),
                canonical_title: "Fight Club".into(),
                alt_titles: vec![],
                release_year: Some(1999),
                confidence: 1.0,
                updated_at: now.clone(),
            })
            .await
            .unwrap();

        store
            .dismiss_item(&DismissedItem {
                provider: "tmdb_tv".into(),
                external_id: "62560".into(),
                entry_type: "Show".into(),
                title: "Mr. Robot".into(),
                poster_url: None,
                release_year: Some(2015),
                reason: "tried_dropped".into(),
                dismissed_at: now.clone(),
                returns_at: None,
            })
            .await
            .unwrap();

        store
            .upsert_catalog_items(&[CatalogItem {
                provider: "tmdb_movie".into(),
                external_id: "807".into(),
                entry_type: "Movie".into(),
                title: "Se7en".into(),
                alt_titles: vec![],
                overview: Some("Detectives hunt a killer.".into()),
                poster_url: None,
                original_poster_url: None,
                release_year: Some(1995),
                genres: vec!["Crime".into(), "Thriller".into()],
                tags: vec!["neo-noir".into()],
                vote_average: Some(8.4),
                vote_count: Some(20_000),
                popularity: Some(60.0),
                source_url: "https://www.themoviedb.org/movie/807".into(),
                fetched_at: now.clone(),
            }])
            .await
            .unwrap();

        store
            .replace_seed_edges(
                "tmdb_movie",
                "550",
                &[RecommendationEdge {
                    provider: "tmdb_movie".into(),
                    seed_external_id: "550".into(),
                    target_external_id: "807".into(),
                    edge_kind: "recommendation".into(),
                    weight: 0.95,
                    fetched_at: now.clone(),
                }],
            )
            .await
            .unwrap();

        let thread = store.create_thread(Some("Thriller night")).await.unwrap();
        store
            .append_message(&thread.id, "user", "Give me dark thrillers", None, &[], &[])
            .await
            .unwrap();

        let viewed_at = Utc::now() - chrono::Duration::days(1);
        store
            .record_impressions(viewed_at, &[("tmdb_movie".into(), "807".into())])
            .await
            .unwrap();

        assert!(store.get_fresh_seed_edges("tmdb_movie", "550").await.unwrap().is_some());
        store.clear_cache().await.unwrap();

        // Cache is wiped, durable state remains intact.
        assert!(store.get_fresh_seed_edges("tmdb_movie", "550").await.unwrap().is_none());
        assert!(store.get_catalog_item("tmdb_movie", "807").await.unwrap().is_none());
        assert!(store.get_entry_link(42, "tmdb_movie").await.unwrap().is_some());
        assert_eq!(store.list_dismissed().await.unwrap().len(), 1);
        assert_eq!(store.impressions_before(Utc::now()).await.unwrap().len(), 1);
        assert_eq!(store.get_thread(&thread.id).await.unwrap().unwrap().messages.len(), 1);

        assert!(store.undismiss_item("tmdb_tv", "62560").await.unwrap());
        assert!(store.list_dismissed().await.unwrap().is_empty());

        assert!(store.delete_thread(&thread.id).await.unwrap());
        assert!(store.get_thread(&thread.id).await.unwrap().is_none());

        store.close().await;
        remove_db(&path);
    }

    fn remove_db(path: &Path) {
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }

    fn dismissal(external_id: &str, reason: &str, dismissed_at: DateTime<Utc>) -> DismissedItem {
        DismissedItem {
            provider: "tmdb_tv".into(),
            external_id: external_id.into(),
            entry_type: "Show".into(),
            title: format!("Show {external_id}"),
            poster_url: None,
            release_year: None,
            reason: reason.into(),
            dismissed_at: format_timestamp(dismissed_at),
            returns_at: None,
        }
    }

    #[tokio::test]
    async fn views_count_once_per_set_and_only_from_earlier_sets() {
        let path = temp_db_path("impressions");
        let store = DiscoverStore::open(&path).await.unwrap();
        let key = ("tmdb_tv".to_string(), "1".to_string());
        // Stored to the millisecond, so compare against that precision.
        let today = parse_timestamp(&now_rfc3339()).unwrap();
        let yesterday = today - chrono::Duration::days(1);

        store.record_impressions(today, std::slice::from_ref(&key)).await.unwrap();
        assert!(store.impressions_before(today).await.unwrap().is_empty());

        store.record_impressions(yesterday, std::slice::from_ref(&key)).await.unwrap();
        store.record_impressions(yesterday, std::slice::from_ref(&key)).await.unwrap();
        assert_eq!(
            store.impressions_before(today).await.unwrap()[&key],
            ImpressionHistory { views: 1, last_seen: yesterday },
        );

        let tomorrow = today + chrono::Duration::days(1);
        assert_eq!(
            store.impressions_before(tomorrow).await.unwrap()[&key],
            ImpressionHistory { views: 2, last_seen: today },
        );

        // Reopening forgets views past the retention window and keeps the rest.
        let ancient = today - chrono::Duration::days(IMPRESSION_RETENTION_DAYS + 1);
        store.record_impressions(ancient, std::slice::from_ref(&key)).await.unwrap();
        store.close().await;
        let store = DiscoverStore::open(&path).await.unwrap();
        assert_eq!(store.impressions_before(tomorrow).await.unwrap()[&key].views, 2);

        store.close().await;
        remove_db(&path);
    }

    #[tokio::test]
    async fn not_now_lapses_while_other_dismissals_stay() {
        let path = temp_db_path("not-now");
        let store = DiscoverStore::open(&path).await.unwrap();
        let now = parse_timestamp(&now_rfc3339()).unwrap();
        let recent = now - chrono::Duration::days(NOT_NOW_DAYS - 1);
        let lapsed = now - chrono::Duration::days(NOT_NOW_DAYS + 1);

        let saved = store.dismiss_item(&dismissal("recent", "not_now", recent)).await.unwrap();
        let returns_at = format_timestamp(recent + chrono::Duration::days(NOT_NOW_DAYS));
        assert_eq!(saved.returns_at.as_deref(), Some(returns_at.as_str()));
        store.dismiss_item(&dismissal("lapsed", "not_now", lapsed)).await.unwrap();
        store.dismiss_item(&dismissal("final", "not_interested", lapsed)).await.unwrap();

        let listed: HashMap<String, Option<String>> = store
            .list_dismissed()
            .await
            .unwrap()
            .into_iter()
            .map(|item| (item.external_id, item.returns_at))
            .collect();
        assert_eq!(
            listed,
            HashMap::from([
                ("recent".to_string(), Some(returns_at)),
                ("final".to_string(), None),
            ]),
        );

        store.close().await;
        remove_db(&path);
    }

    #[tokio::test]
    async fn upgrading_from_v2_keeps_dismissals_and_chats() {
        let path = temp_db_path("upgrade");
        let store = DiscoverStore::open(&path).await.unwrap();
        store.dismiss_item(&dismissal("1", "not_interested", Utc::now())).await.unwrap();
        let thread = store.create_thread(Some("Keep me")).await.unwrap();
        // v2 is today's schema without the impressions table.
        sqlx::query("DROP TABLE impressions").execute(&store.pool).await.unwrap();
        sqlx::query("UPDATE schema_meta SET value = '2' WHERE key = 'schema_version'")
            .execute(&store.pool)
            .await
            .unwrap();
        store.close().await;

        let store = DiscoverStore::open(&path).await.unwrap();
        let version: String =
            sqlx::query_scalar("SELECT value FROM schema_meta WHERE key = 'schema_version'")
                .fetch_one(&store.pool)
                .await
                .unwrap();
        assert_eq!(version, "3");
        assert_eq!(store.list_dismissed().await.unwrap().len(), 1);
        assert!(store.get_thread(&thread.id).await.unwrap().is_some());
        assert!(store.impressions_before(Utc::now()).await.unwrap().is_empty());

        store.close().await;
        remove_db(&path);
    }
}
