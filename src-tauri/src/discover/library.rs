//! Read-only (`PRAGMA query_only = ON`) queries over `media_logger.db` powering
//! both the Discover recommendation engine and the in-app AI assistant.
//!
//! Adult filtering mirrors `mcp.rs`, and personal `notes` are never selected
//! unless the caller explicitly passes `include_notes = true`.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use sqlx::{
    QueryBuilder, Sqlite, SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};

const ADULT_ENTRY_TYPES: [&str; 3] = ["JAV", "Hentai", "Adult Visual Novel"];
const SERIES_ENTRY_TYPES: [&str; 3] = ["Show", "K-Drama", "Anime"];
const CREATOR_ROLES: [&str; 7] = [
    "author",
    "artist",
    "director",
    "actress",
    "platform",
    "franchise",
    "series",
];
const MAX_DETAIL_IDS: usize = 20;
const MAX_DESCRIPTION_CHARS: usize = 3_000;
const MAX_NOTES_CHARS: usize = 3_000;

pub fn normalize_database_path(raw: &str) -> Result<PathBuf, String> {
    let path = raw.strip_prefix("sqlite:").unwrap_or(raw);
    if path.contains('?') || path.contains('#') || path.is_empty() {
        return Err("The Media Logger database path is invalid".to_string());
    }
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err("The Media Logger database path must be absolute".to_string());
    }
    let path = fs::canonicalize(path)
        .map_err(|_| "The Media Logger database file is unavailable".to_string())?;
    let metadata = fs::metadata(&path)
        .map_err(|_| "The Media Logger database file is unavailable".to_string())?;
    if !metadata.is_file() {
        return Err("The Media Logger database path is not a file".to_string());
    }
    Ok(path)
}

pub async fn open_library_read_only_pool(path: &Path) -> Result<SqlitePool, String> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .create_if_missing(false)
        .busy_timeout(Duration::from_secs(2))
        .pragma("query_only", "ON");
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .min_connections(1)
        .acquire_timeout(Duration::from_secs(3))
        .after_connect(|connection, _metadata| {
            Box::pin(async move {
                let query_only: i64 = sqlx::query_scalar("PRAGMA query_only")
                    .fetch_one(&mut *connection)
                    .await?;
                if query_only == 1 {
                    Ok(())
                } else {
                    Err(sqlx::Error::Protocol(
                        "Discover library pool is not query-only".to_string(),
                    ))
                }
            })
        })
        .connect_with(options)
        .await
        .map_err(|_| "The read-only Media Logger database could not be opened".to_string())?;
    Ok(pool)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedEntry {
    pub id: i64,
    pub title: String,
    pub entry_type: String,
    pub score: Option<f64>,
    pub completion_year: Option<i32>,
    pub genres: Vec<String>,
    pub series: Option<String>,
    pub director: Option<String>,
    pub author: Option<String>,
    pub artist: Option<String>,
    pub is_rewatch: bool,
    pub is_platinum: bool,
    pub award_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreDistribution {
    pub average: f64,
    pub median: f64,
    pub p10: f64,
    pub p90: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountedItem {
    pub value: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatorStat {
    pub name: String,
    pub count: usize,
    pub rated_count: usize,
    pub average_score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleCreatorGroup {
    pub role: String,
    pub by_score: Vec<CreatorStat>,
    pub by_count: Vec<CreatorStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntrySummary {
    pub id: i64,
    pub title: String,
    pub entry_type: Option<String>,
    pub genres: Vec<String>,
    pub score: Option<f64>,
    pub completion_date: Option<String>,
    pub completion_year: Option<i32>,
    pub author: Option<String>,
    pub artist: Option<String>,
    pub director: Option<String>,
    pub actress: Option<String>,
    pub platform: Option<String>,
    pub series: Option<String>,
    pub franchise: Option<String>,
    pub is_rewatch: bool,
    pub is_platinum: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntryDetail {
    #[serde(flatten)]
    pub entry: LibraryEntrySummary,
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCollectionSummary {
    pub id: i64,
    pub name: String,
    pub description: Option<String>,
    pub item_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCollectionItem {
    #[serde(flatten)]
    pub entry: LibraryEntrySummary,
    pub era: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryAwardWinner {
    pub year: i32,
    pub category: String,
    pub entry_id: i64,
    pub title: String,
    pub entry_type: Option<String>,
    pub score: Option<f64>,
    pub credited_person: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBacklogItem {
    pub title: String,
    pub entry_type: String,
    pub genres: Vec<String>,
    pub status: String,
    pub release_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContrastiveTasteProfile {
    pub total_count: usize,
    pub rated_count: usize,
    pub score_distribution: Option<ScoreDistribution>,
    pub type_counts: Vec<CountedItem>,
    pub top_genres: Vec<CountedItem>,
    pub top_rated: Vec<LibraryEntrySummary>,
    pub low_rated: Vec<LibraryEntrySummary>,
    pub obsessions: Vec<LibraryEntrySummary>,
    pub recent_favorites: Vec<LibraryEntrySummary>,
    pub recent_award_winners: Vec<LibraryAwardWinner>,
    pub collections: Vec<LibraryCollectionSummary>,
    pub favorite_creators: Vec<RoleCreatorGroup>,
    pub backlog: Vec<LibraryBacklogItem>,
    pub notes_enabled: bool,
    pub adult_media_included: bool,
}

#[derive(Debug, Clone, Default)]
pub struct DedupIndex {
    /// Normalized titles per canonical bucket (`movie`, `tv`, `anime`, `game`, `any`).
    by_bucket: HashMap<String, HashSet<String>>,
    all_normalized: HashSet<String>,
}

impl DedupIndex {
    pub fn insert(&mut self, entry_type: Option<&str>, title: &str) {
        let bucket = type_bucket(entry_type.unwrap_or_default());
        for variant in normalized_title_variants(title) {
            self.by_bucket
                .entry(bucket.to_string())
                .or_default()
                .insert(variant.clone());
            self.all_normalized.insert(variant);
        }
    }

    pub fn contains_any(&self, entry_type: &str, titles: &[&str]) -> bool {
        let bucket = type_bucket(entry_type);
        let bucket_set = self.by_bucket.get(bucket);
        for title in titles {
            for variant in normalized_title_variants(title) {
                if variant.len() < 2 {
                    continue;
                }
                if bucket_set.is_some_and(|set| set.contains(&variant)) {
                    return true;
                }
                // Shows, K-Dramas, and Anime occasionally cross buckets when a user logs
                // an animated series as Show or a K-Drama as Show.
                if matches!(bucket, "tv" | "anime") {
                    if self
                        .by_bucket
                        .get("tv")
                        .is_some_and(|set| set.contains(&variant))
                        || self
                            .by_bucket
                            .get("anime")
                            .is_some_and(|set| set.contains(&variant))
                    {
                        return true;
                    }
                }
            }
        }
        false
    }
}

pub fn type_bucket(entry_type: &str) -> &'static str {
    let lower = entry_type.trim().to_ascii_lowercase();
    if lower.contains("movie") {
        "movie"
    } else if lower.contains("anime") {
        "anime"
    } else if lower.contains("k-drama") || lower.contains("show") {
        "tv"
    } else if lower.contains("game") {
        "game"
    } else if lower.contains("book") {
        "book"
    } else if lower.contains("album") {
        "album"
    } else {
        "other"
    }
}

/// Produces canonical normalized title forms so `"The Witcher 3: Wild Hunt"` or
/// `"Mr. Robot Season 1"` reliably deduplicate against `"Mr. Robot"`.
pub fn normalized_title_variants(raw: &str) -> Vec<String> {
    let cleaned = normalize_core_title(raw);
    if cleaned.is_empty() {
        return Vec::new();
    }
    let mut variants = Vec::with_capacity(3);
    variants.push(cleaned.clone());

    if let Some(without_the) = cleaned.strip_prefix("the ")
        && !without_the.is_empty()
    {
        variants.push(without_the.to_string());
    }

    let stripped_season = strip_trailing_season(&cleaned);
    if !stripped_season.is_empty() && stripped_season != cleaned {
        variants.push(stripped_season.clone());
        if let Some(without_the) = stripped_season.strip_prefix("the ")
            && !without_the.is_empty()
        {
            variants.push(without_the.to_string());
        }
    }
    variants
}

pub fn normalize_core_title(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars() {
        if ch.is_alphanumeric() {
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

/// Strips trailing season/part/cour markers (`: S1`, `- S2`, `Season 3`,
/// `Part 2`, `2nd Season`, `(S1)`, etc.) while preserving display casing so
/// provider searches (TMDB, AniList, IGDB) match the canonical show/series.
pub fn strip_season_markers(raw: &str) -> String {
    let mut current = raw.trim().to_string();
    loop {
        let trimmed = current.trim_end();
        let stripped = strip_one_trailing_season(trimmed);
        if stripped.len() == trimmed.len() {
            break;
        }
        let cleaned = stripped
            .trim_end_matches(|c: char| matches!(c, ':' | '-' | '–' | '—' | '/' | '|' | ' '))
            .trim();
        if cleaned.is_empty() {
            break;
        }
        current = cleaned.to_string();
    }
    current
}

fn strip_one_trailing_season(text: &str) -> &str {
    // Handle parenthesized trailing marker like "(S1)" or "(Season 2)".
    if let Some(open) = text.rfind('(')
        && text.ends_with(')')
    {
        let inner = text[open + 1..text.len() - 1].trim();
        if is_season_phrase(inner) {
            return &text[..open];
        }
    }

    // Handle trailing segment after a separator like ": S1", " - Season 2".
    for sep in [":", " - ", " – ", " — "] {
        if let Some(pos) = text.rfind(sep) {
            let tail = text[pos + sep.len()..].trim();
            if is_season_phrase(tail) {
                return &text[..pos];
            }
        }
    }

    // Handle bare trailing tokens like "Severance S1" or "Attack on Titan Season 4".
    let words: Vec<(usize, &str)> = text
        .split_whitespace()
        .map(|w| {
            let offset = w.as_ptr() as usize - text.as_ptr() as usize;
            (offset, w)
        })
        .collect();
    if words.len() >= 3 {
        let tail2 = &text[words[words.len() - 2].0..];
        if is_season_phrase(tail2) {
            return &text[..words[words.len() - 2].0];
        }
    }
    if words.len() >= 2 {
        let tail1 = words[words.len() - 1].1;
        if is_season_phrase(tail1) {
            return &text[..words[words.len() - 1].0];
        }
    }
    text
}

fn is_season_phrase(raw: &str) -> bool {
    let norm = normalize_core_title(raw);
    if norm.is_empty() {
        return false;
    }
    let parts: Vec<&str> = norm.split_whitespace().collect();
    match parts.as_slice() {
        [single] => {
            if let Some(digits) = single.strip_prefix('s') {
                !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
            } else {
                false
            }
        }
        [kind, num] => {
            let is_kind = matches!(*kind, "season" | "part" | "series" | "cour" | "vol" | "volume");
            let is_num = num.chars().all(|c| c.is_ascii_digit())
                || matches!(*num, "i" | "ii" | "iii" | "iv" | "v" | "vi");
            if is_kind && is_num {
                return true;
            }
            // "2nd season", "3rd season", "final season"
            let is_ordinal = *kind == "final"
                || kind.ends_with("st")
                || kind.ends_with("nd")
                || kind.ends_with("rd")
                || kind.ends_with("th");
            is_ordinal && matches!(*num, "season" | "part" | "cour")
        }
        ["final", "season", "part", num] => num.chars().all(|c| c.is_ascii_digit()),
        _ => false,
    }
}

fn strip_trailing_season(normalized: &str) -> String {
    normalize_core_title(&strip_season_markers(normalized))
}

fn push_adult_filter(query: &mut QueryBuilder<'_, Sqlite>, column: &str, include_adult: bool) {
    if include_adult {
        return;
    }
    query.push(" AND (");
    query.push(column);
    query.push(" IS NULL OR ");
    query.push(column);
    query.push(" NOT IN (");
    let mut sep = query.separated(", ");
    for entry_type in ADULT_ENTRY_TYPES {
        sep.push_bind(entry_type);
    }
    query.push("))");
}

fn push_string_set_filter(query: &mut QueryBuilder<'_, Sqlite>, column: &str, values: &[String]) {
    let cleaned: Vec<&str> = values
        .iter()
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
        .collect();
    if cleaned.is_empty() {
        return;
    }
    query.push(" AND LOWER(COALESCE(");
    query.push(column);
    query.push(", '')) IN (");
    let mut sep = query.separated(", ");
    for value in cleaned {
        sep.push_bind(value.to_lowercase());
    }
    query.push(")");
}

fn normalize_genres(raw: Option<&str>) -> Vec<String> {
    let mut seen = HashSet::new();
    raw.into_iter()
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter_map(|value| {
            let key = value.to_lowercase();
            seen.insert(key).then(|| value.to_string())
        })
        .collect()
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let rank = p.clamp(0.0, 1.0) * (sorted.len() - 1) as f64;
    let low = rank.floor() as usize;
    let high = rank.ceil() as usize;
    let frac = rank - low as f64;
    sorted[low] + (sorted[high] - sorted[low]) * frac
}

fn truncate_str(value: Option<String>, max_chars: usize) -> Option<String> {
    let text = value?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().count() <= max_chars {
        return Some(trimmed.to_string());
    }
    let cut: String = trimmed.chars().take(max_chars).collect();
    Some(format!("{cut}…"))
}

pub async fn query_dedup_index(pool: &SqlitePool) -> Result<DedupIndex, String> {
    let mut index = DedupIndex::default();
    let entries: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT name, entry_type FROM entries")
            .fetch_all(pool)
            .await
            .map_err(|_| "Failed to read library titles for deduplication.".to_string())?;
    for (name, entry_type) in entries {
        index.insert(entry_type.as_deref(), &name);
    }
    let backlog: Vec<(String, String)> =
        sqlx::query_as("SELECT name, entry_type FROM backlog_items")
            .fetch_all(pool)
            .await
            .map_err(|_| "Failed to read backlog titles for deduplication.".to_string())?;
    for (name, entry_type) in backlog {
        index.insert(Some(&entry_type), &name);
    }
    Ok(index)
}

#[derive(Debug, Clone)]
pub enum SeedSource {
    ForYou,
    Collection(i64),
    Custom(Vec<i64>),
}

/// Fetches non-adult library entries eligible as recommendation seeds for the
/// Discover feed, ordered by signal strength. In `ForYou` mode, multiple
/// seasons of the same show/anime are collapsed into one distinct seed so
/// multi-season series don't crowd out the rest of the library.
pub async fn query_seed_entries(
    pool: &SqlitePool,
    source: &SeedSource,
    entry_types: &[String],
    limit: usize,
) -> Result<Vec<SeedEntry>, String> {
    let fetch_limit = if matches!(source, SeedSource::ForYou) {
        (limit * 5).max(40)
    } else {
        limit
    };
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT e.id, e.name, COALESCE(e.entry_type, '') AS entry_type, \
         CAST(e.review_score AS REAL) AS review_score, e.year_completed, \
         e.genre, e.series, e.director, e.author, e.artist, \
         COALESCE(e.is_rewatch, 0) AS is_rewatch, COALESCE(e.is_platinum, 0) AS is_platinum, \
         (SELECT COUNT(*) FROM award_winners aw WHERE aw.media_id = e.id) AS award_count \
         FROM entries e ",
    );
    match source {
        SeedSource::Collection(collection_id) => {
            query.push("JOIN collection_items ci ON ci.media_id = e.id WHERE ci.collection_id = ");
            query.push_bind(*collection_id);
        }
        SeedSource::Custom(ids) => {
            if ids.is_empty() {
                return Ok(Vec::new());
            }
            query.push("WHERE e.id IN (");
            let mut sep = query.separated(", ");
            for id in ids.iter().take(10) {
                sep.push_bind(*id);
            }
            query.push(")");
        }
        SeedSource::ForYou => {
            query.push("WHERE 1 = 1");
        }
    }
    push_adult_filter(&mut query, "e.entry_type", false);
    push_string_set_filter(&mut query, "e.entry_type", entry_types);

    match source {
        SeedSource::Collection(_) => {
            query.push(
                " ORDER BY (e.review_score IS NULL) ASC, e.review_score DESC, ci.sort_order ASC, e.id DESC",
            );
        }
        SeedSource::Custom(_) => {
            query.push(" ORDER BY (e.review_score IS NULL) ASC, e.review_score DESC, e.id DESC");
        }
        SeedSource::ForYou => {
            // Prioritise high-rated entries, award winners, rewatches/platinums, and recent logs.
            query.push(
                " AND (e.review_score IS NULL OR e.review_score >= 6.5) \
                 ORDER BY \
                   (COALESCE(e.review_score, 7.5) \
                    + CASE WHEN award_count > 0 THEN 1.25 ELSE 0 END \
                    + CASE WHEN COALESCE(e.is_rewatch, 0) = 1 OR COALESCE(e.is_platinum, 0) = 1 THEN 0.75 ELSE 0 END) DESC, \
                   (e.completion_date IS NULL) ASC, e.completion_date DESC, e.id DESC",
            );
        }
    }
    query.push(" LIMIT ").push_bind(fetch_limit as i64);

    let rows = query
        .build_query_as::<SeedRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to read library seeds.".to_string())?;

    let mut seeds: Vec<SeedEntry> = rows
        .into_iter()
        .map(|row| SeedEntry {
            id: row.id,
            title: row.name,
            entry_type: row.entry_type,
            score: row.review_score.filter(|v| v.is_finite()),
            completion_year: row.year_completed,
            genres: normalize_genres(row.genre.as_deref()),
            series: row.series.filter(|s| !s.trim().is_empty()),
            director: row.director.filter(|s| !s.trim().is_empty()),
            author: row.author.filter(|s| !s.trim().is_empty()),
            artist: row.artist.filter(|s| !s.trim().is_empty()),
            is_rewatch: row.is_rewatch != 0,
            is_platinum: row.is_platinum != 0,
            award_count: row.award_count,
        })
        .collect();

    if matches!(source, SeedSource::ForYou) {
        seeds = dedupe_distinct_series(seeds, limit);
    } else {
        seeds.truncate(limit);
    }
    Ok(seeds)
}

pub fn dedupe_distinct_series(seeds: Vec<SeedEntry>, limit: usize) -> Vec<SeedEntry> {
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut out = Vec::with_capacity(limit.min(seeds.len()));
    for seed in seeds {
        let base_title = seed
            .series
            .as_deref()
            .map(strip_season_markers)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| strip_season_markers(&seed.title));
        let key = (
            type_bucket(&seed.entry_type).to_string(),
            normalize_core_title(&base_title),
        );
        if !key.1.is_empty() && !seen.insert(key) {
            continue;
        }
        out.push(seed);
        if out.len() >= limit {
            break;
        }
    }
    out
}

/// Genres heavily represented in the user's low-rated entries (<= 5.5) for soft
/// negative-profile weighting in the recommendation engine.
pub async fn query_disliked_genres(pool: &SqlitePool) -> Result<HashSet<String>, String> {
    let rows: Vec<(Option<String>,)> = sqlx::query_as(
        "SELECT genre FROM entries WHERE review_score IS NOT NULL AND review_score <= 5.5",
    )
    .fetch_all(pool)
    .await
    .map_err(|_| "Failed to inspect low-rated genres.".to_string())?;
    let mut counts: HashMap<String, usize> = HashMap::new();
    for (genre,) in rows {
        for g in normalize_genres(genre.as_deref()) {
            *counts.entry(g.to_lowercase()).or_default() += 1;
        }
    }
    Ok(counts
        .into_iter()
        .filter(|(_, count)| *count >= 2)
        .map(|(genre, _)| genre)
        .collect())
}

pub async fn query_contrastive_taste_profile(
    pool: &SqlitePool,
    entry_types: &[String],
    include_adult: bool,
    include_notes: bool,
) -> Result<ContrastiveTasteProfile, String> {
    let mut all_query = QueryBuilder::<Sqlite>::new(
        "SELECT id, name, genre, completion_date, CAST(review_score AS REAL) AS review_score, \
         year_completed, entry_type, platform, author, artist, director, actress, franchise, series, \
         COALESCE(is_rewatch, 0) AS is_rewatch, COALESCE(is_platinum, 0) AS is_platinum \
         FROM entries WHERE 1 = 1",
    );
    push_adult_filter(&mut all_query, "entry_type", include_adult);
    push_string_set_filter(&mut all_query, "entry_type", entry_types);
    let rows = all_query
        .build_query_as::<EntrySummaryRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to read library entries for taste profile.".to_string())?;

    let total_count = rows.len();
    let mut scores: Vec<f64> = Vec::new();
    let mut type_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut genre_counts: BTreeMap<String, usize> = BTreeMap::new();

    for row in &rows {
        if let Some(score) = row.review_score.filter(|v| v.is_finite()) {
            scores.push(score);
        }
        let kind = row
            .entry_type
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("Unknown")
            .to_string();
        *type_counts.entry(kind).or_default() += 1;
        for g in normalize_genres(row.genre.as_deref()) {
            *genre_counts.entry(g).or_default() += 1;
        }
    }

    let rated_count = scores.len();
    let score_distribution = if !scores.is_empty() {
        scores.sort_by(|a, b| a.total_cmp(b));
        let sum: f64 = scores.iter().sum();
        Some(ScoreDistribution {
            average: round2(sum / scores.len() as f64),
            median: round2(percentile(&scores, 0.5)),
            p10: round2(percentile(&scores, 0.1)),
            p90: round2(percentile(&scores, 0.9)),
            min: round2(scores[0]),
            max: round2(*scores.last().unwrap()),
        })
    } else {
        None
    };

    let entries: Vec<LibraryEntrySummary> = rows.iter().map(LibraryEntrySummary::from).collect();

    let mut top_rated: Vec<LibraryEntrySummary> = entries
        .iter()
        .filter(|e| e.score.is_some())
        .cloned()
        .collect();
    top_rated.sort_by(|a, b| {
        b.score
            .unwrap_or(f64::NEG_INFINITY)
            .total_cmp(&a.score.unwrap_or(f64::NEG_INFINITY))
            .then_with(|| b.id.cmp(&a.id))
    });
    top_rated.truncate(15);

    let mut low_rated: Vec<LibraryEntrySummary> = entries
        .iter()
        .filter(|e| e.score.is_some())
        .cloned()
        .collect();
    low_rated.sort_by(|a, b| {
        a.score
            .unwrap_or(f64::INFINITY)
            .total_cmp(&b.score.unwrap_or(f64::INFINITY))
            .then_with(|| b.id.cmp(&a.id))
    });
    // Avoid overlapping with top_rated on tiny libraries.
    let top_ids: HashSet<i64> = top_rated.iter().map(|e| e.id).collect();
    low_rated.retain(|e| !top_ids.contains(&e.id));
    low_rated.truncate(12);

    let mut obsessions: Vec<LibraryEntrySummary> = entries
        .iter()
        .filter(|e| e.is_rewatch || e.is_platinum)
        .cloned()
        .collect();
    obsessions.sort_by(|a, b| {
        b.score
            .unwrap_or(f64::NEG_INFINITY)
            .total_cmp(&a.score.unwrap_or(f64::NEG_INFINITY))
            .then_with(|| b.id.cmp(&a.id))
    });
    obsessions.truncate(12);

    let cutoff_date = (chrono::Utc::now() - chrono::Duration::days(365))
        .format("%Y-%m-%d")
        .to_string();
    let mut recent_favorites: Vec<LibraryEntrySummary> = entries
        .iter()
        .filter(|e| {
            e.completion_date
                .as_deref()
                .is_some_and(|date| date >= cutoff_date.as_str())
        })
        .cloned()
        .collect();
    recent_favorites.sort_by(|a, b| {
        b.score
            .unwrap_or(f64::NEG_INFINITY)
            .total_cmp(&a.score.unwrap_or(f64::NEG_INFINITY))
            .then_with(|| b.completion_date.cmp(&a.completion_date))
    });
    recent_favorites.truncate(10);

    let hidden_profiles: HashSet<(String, String)> =
        sqlx::query_as::<_, (String, String)>("SELECT type, name FROM hidden_profiles")
            .fetch_all(pool)
            .await
            .unwrap_or_default()
            .into_iter()
            .collect();

    let favorite_creators = compute_role_creators(&rows, &hidden_profiles);
    let recent_award_winners = query_awards(pool, entry_types, include_adult, 15).await?;
    let collections = query_collections(pool, include_adult, 20).await?;
    let backlog = query_backlog(pool, entry_types, include_adult, 80).await?;

    let mut type_counts: Vec<CountedItem> = type_counts
        .into_iter()
        .map(|(value, count)| CountedItem { value, count })
        .collect();
    type_counts.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));

    let mut top_genres: Vec<CountedItem> = genre_counts
        .into_iter()
        .map(|(value, count)| CountedItem { value, count })
        .collect();
    top_genres.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
    top_genres.truncate(12);

    Ok(ContrastiveTasteProfile {
        total_count,
        rated_count,
        score_distribution,
        type_counts,
        top_genres,
        top_rated,
        low_rated,
        obsessions,
        recent_favorites,
        recent_award_winners,
        collections,
        favorite_creators,
        backlog,
        notes_enabled: include_notes,
        adult_media_included: include_adult,
    })
}

pub async fn search_library(
    pool: &SqlitePool,
    text: Option<&str>,
    entry_types: &[String],
    genres: &[String],
    rating_min: Option<f64>,
    rating_max: Option<f64>,
    sort: &str,
    limit: u32,
    include_adult: bool,
) -> Result<Vec<LibraryEntrySummary>, String> {
    let limit = limit.clamp(1, 50);
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT id, name, genre, completion_date, CAST(review_score AS REAL) AS review_score, \
         year_completed, entry_type, platform, author, artist, director, actress, franchise, series, \
         COALESCE(is_rewatch, 0) AS is_rewatch, COALESCE(is_platinum, 0) AS is_platinum \
         FROM entries WHERE 1 = 1",
    );
    push_adult_filter(&mut query, "entry_type", include_adult);
    push_string_set_filter(&mut query, "entry_type", entry_types);
    if let Some(text) = text.map(str::trim).filter(|s| !s.is_empty()) {
        let pattern = format!(
            "%{}%",
            text.replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        query.push(" AND (");
        for (index, col) in [
            "name",
            "genre",
            "author",
            "artist",
            "director",
            "actress",
            "platform",
            "series",
            "franchise",
        ]
        .iter()
        .enumerate()
        {
            if index > 0 {
                query.push(" OR ");
            }
            query.push("LOWER(COALESCE(");
            query.push(*col);
            query.push(", '')) LIKE LOWER(");
            query.push_bind(pattern.clone());
            query.push(") ESCAPE '\\'");
        }
        query.push(")");
    }
    if !genres.is_empty() {
        query.push(" AND (");
        for (index, genre) in genres.iter().enumerate() {
            if index > 0 {
                query.push(" OR ");
            }
            query.push(
                "INSTR(',' || REPLACE(REPLACE(LOWER(COALESCE(genre, '')), ', ', ','), ' ,', ',') || ',', LOWER(",
            );
            query.push_bind(format!(",{},", genre.trim()));
            query.push(")) > 0");
        }
        query.push(")");
    }
    if let Some(min) = rating_min {
        query.push(" AND review_score >= ").push_bind(min);
    }
    if let Some(max) = rating_max {
        query.push(" AND review_score <= ").push_bind(max);
    }
    match sort {
        "rating_desc" => {
            query.push(" ORDER BY (review_score IS NULL) ASC, review_score DESC, id DESC")
        }
        "rating_asc" => {
            query.push(" ORDER BY (review_score IS NULL) ASC, review_score ASC, id ASC")
        }
        "title_asc" => query.push(" ORDER BY name COLLATE NOCASE ASC, id ASC"),
        _ => query.push(" ORDER BY (completion_date IS NULL) ASC, completion_date DESC, id DESC"),
    };
    query.push(" LIMIT ").push_bind(i64::from(limit));

    let rows = query
        .build_query_as::<EntrySummaryRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to search library entries.".to_string())?;
    Ok(rows.iter().map(LibraryEntrySummary::from).collect())
}

pub async fn get_library_details(
    pool: &SqlitePool,
    ids: &[i64],
    include_adult: bool,
    include_notes: bool,
) -> Result<Vec<LibraryEntryDetail>, String> {
    let unique: Vec<i64> = {
        let mut seen = HashSet::new();
        ids.iter()
            .copied()
            .filter(|id| *id > 0 && seen.insert(*id))
            .take(MAX_DETAIL_IDS)
            .collect()
    };
    if unique.is_empty() {
        return Ok(Vec::new());
    }

    let select_sql = if include_notes {
        "SELECT id, name, genre, completion_date, CAST(review_score AS REAL) AS review_score, \
         SUBSTR(description, 1, 3001) AS description, SUBSTR(notes, 1, 3001) AS notes, \
         year_completed, entry_type, platform, author, artist, director, actress, franchise, series, \
         COALESCE(is_rewatch, 0) AS is_rewatch, COALESCE(is_platinum, 0) AS is_platinum \
         FROM entries WHERE id IN ("
    } else {
        "SELECT id, name, genre, completion_date, CAST(review_score AS REAL) AS review_score, \
         SUBSTR(description, 1, 3001) AS description, NULL AS notes, \
         year_completed, entry_type, platform, author, artist, director, actress, franchise, series, \
         COALESCE(is_rewatch, 0) AS is_rewatch, COALESCE(is_platinum, 0) AS is_platinum \
         FROM entries WHERE id IN ("
    };

    let mut query = QueryBuilder::<Sqlite>::new(select_sql);
    {
        let mut sep = query.separated(", ");
        for id in &unique {
            sep.push_bind(*id);
        }
    }
    query.push(")");
    push_adult_filter(&mut query, "entry_type", include_adult);

    let rows = query
        .build_query_as::<EntryDetailRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to load library entry details.".to_string())?;

    let mut by_id: HashMap<i64, EntryDetailRow> = rows.into_iter().map(|r| (r.id, r)).collect();
    let mut out = Vec::new();
    for id in unique {
        let Some(row) = by_id.remove(&id) else {
            continue;
        };
        let summary = LibraryEntrySummary {
            id: row.id,
            title: row.name,
            entry_type: row.entry_type,
            genres: normalize_genres(row.genre.as_deref()),
            score: row.review_score.filter(|v| v.is_finite()),
            completion_date: row.completion_date,
            completion_year: row.year_completed,
            author: row.author,
            artist: row.artist,
            director: row.director,
            actress: row.actress,
            platform: row.platform,
            series: row.series,
            franchise: row.franchise,
            is_rewatch: row.is_rewatch != 0,
            is_platinum: row.is_platinum != 0,
        };
        out.push(LibraryEntryDetail {
            entry: summary,
            description: truncate_str(row.description, MAX_DESCRIPTION_CHARS),
            notes: if include_notes {
                truncate_str(row.notes, MAX_NOTES_CHARS)
            } else {
                None
            },
        });
    }
    Ok(out)
}

pub async fn query_collections(
    pool: &SqlitePool,
    include_adult: bool,
    limit: u32,
) -> Result<Vec<LibraryCollectionSummary>, String> {
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT id, name, description, item_count FROM (\
         SELECT c.id AS id, c.name AS name, SUBSTR(c.description, 1, 500) AS description, \
         c.sort_order AS sort_order, \
         (SELECT COUNT(*) FROM collection_items ci JOIN entries e ON e.id = ci.media_id \
          WHERE ci.collection_id = c.id) AS total_count, \
         (SELECT COUNT(*) FROM collection_items ci JOIN entries e ON e.id = ci.media_id \
          WHERE ci.collection_id = c.id",
    );
    push_adult_filter(&mut query, "e.entry_type", include_adult);
    query.push(") AS item_count FROM collections c) WHERE 1 = 1");
    if !include_adult {
        query.push(" AND NOT (total_count > 0 AND item_count = 0)");
    }
    query
        .push(" ORDER BY sort_order ASC, id ASC LIMIT ")
        .push_bind(i64::from(limit.clamp(1, 50)));

    let rows = query
        .build_query_as::<CollectionSummaryRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to list collections.".to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| LibraryCollectionSummary {
            id: row.id,
            name: row.name,
            description: row.description.filter(|s| !s.trim().is_empty()),
            item_count: usize::try_from(row.item_count).unwrap_or_default(),
        })
        .collect())
}

pub async fn query_collection_items(
    pool: &SqlitePool,
    collection_id: i64,
    include_adult: bool,
    limit: u32,
) -> Result<Vec<LibraryCollectionItem>, String> {
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT e.id, e.name, e.genre, e.completion_date, \
         CAST(e.review_score AS REAL) AS review_score, e.year_completed, e.entry_type, \
         e.platform, e.author, e.artist, e.director, e.actress, e.franchise, e.series, \
         COALESCE(e.is_rewatch, 0) AS is_rewatch, COALESCE(e.is_platinum, 0) AS is_platinum, \
         ce.name AS era_name \
         FROM collection_items ci \
         JOIN entries e ON e.id = ci.media_id \
         LEFT JOIN collection_eras ce ON ce.id = ci.era_id AND ce.collection_id = ci.collection_id \
         WHERE ci.collection_id = ",
    );
    query.push_bind(collection_id);
    push_adult_filter(&mut query, "e.entry_type", include_adult);
    query
        .push(" ORDER BY ci.sort_order ASC, ci.id ASC LIMIT ")
        .push_bind(i64::from(limit.clamp(1, 100)));

    let rows = query
        .build_query_as::<CollectionItemJoinRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to list collection items.".to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| LibraryCollectionItem {
            entry: LibraryEntrySummary::from(&row.entry),
            era: row.era_name,
        })
        .collect())
}

pub async fn query_awards(
    pool: &SqlitePool,
    entry_types: &[String],
    include_adult: bool,
    limit: u32,
) -> Result<Vec<LibraryAwardWinner>, String> {
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT ac.year AS year, ac.name AS category, e.id AS media_id, e.name AS title, \
         e.entry_type AS entry_type, CAST(e.review_score AS REAL) AS review_score, \
         aw.credited_person AS credited_person \
         FROM award_winners aw \
         JOIN award_categories ac ON ac.id = aw.category_id \
         JOIN entries e ON e.id = aw.media_id WHERE 1 = 1",
    );
    push_adult_filter(&mut query, "e.entry_type", include_adult);
    push_string_set_filter(&mut query, "e.entry_type", entry_types);
    query
        .push(" ORDER BY ac.year DESC, ac.sort_order ASC, ac.id ASC LIMIT ")
        .push_bind(i64::from(limit.clamp(1, 50)));

    let rows = query
        .build_query_as::<AwardWinnerRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to list award winners.".to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| LibraryAwardWinner {
            year: row.year,
            category: row.category,
            entry_id: row.media_id,
            title: row.title,
            entry_type: row.entry_type,
            score: row.review_score.filter(|v| v.is_finite()),
            credited_person: row.credited_person.filter(|s| !s.trim().is_empty()),
        })
        .collect())
}

pub async fn query_backlog(
    pool: &SqlitePool,
    entry_types: &[String],
    include_adult: bool,
    limit: u32,
) -> Result<Vec<LibraryBacklogItem>, String> {
    let mut query = QueryBuilder::<Sqlite>::new(
        "SELECT name, entry_type, genre, status, release_date \
         FROM backlog_items WHERE status IN ('planning', 'in_progress', 'unreleased')",
    );
    push_adult_filter(&mut query, "entry_type", include_adult);
    push_string_set_filter(&mut query, "entry_type", entry_types);
    query
        .push(
            " ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'planning' THEN 1 ELSE 2 END, \
             sort_order ASC, id DESC LIMIT ",
        )
        .push_bind(i64::from(limit.clamp(1, 100)));

    let rows = query
        .build_query_as::<BacklogItemRow>()
        .fetch_all(pool)
        .await
        .map_err(|_| "Failed to list backlog items.".to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| LibraryBacklogItem {
            title: row.name,
            entry_type: row.entry_type,
            genres: normalize_genres(row.genre.as_deref()),
            status: row.status,
            release_date: row.release_date,
        })
        .collect())
}

fn compute_role_creators(
    rows: &[EntrySummaryRow],
    hidden: &HashSet<(String, String)>,
) -> Vec<RoleCreatorGroup> {
    CREATOR_ROLES
        .iter()
        .filter_map(|role| {
            let mut tallies: HashMap<&str, (usize, usize, f64)> = HashMap::new();
            for row in rows {
                let entry_type = row.entry_type.as_deref().unwrap_or_default();
                let raw = match *role {
                    "author" => row.author.as_deref(),
                    "artist" => row.artist.as_deref(),
                    "director" => row.director.as_deref(),
                    "actress" => row.actress.as_deref(),
                    "platform" if entry_type == "Game" => row.platform.as_deref(),
                    "franchise" if entry_type == "Game" => row.franchise.as_deref(),
                    "series" if SERIES_ENTRY_TYPES.contains(&entry_type) => row.series.as_deref(),
                    _ => None,
                };
                let Some(raw) = raw else {
                    continue;
                };
                let mut seen = HashSet::new();
                for name in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                    if !seen.insert(name) {
                        continue;
                    }
                    let entry = tallies.entry(name).or_default();
                    entry.0 += 1;
                    if let Some(score) = row.review_score.filter(|v| v.is_finite()) {
                        entry.1 += 1;
                        entry.2 += score;
                    }
                }
            }

            let stats: Vec<CreatorStat> = tallies
                .into_iter()
                .filter(|(name, (count, _, _))| {
                    *count >= 2 && !hidden.contains(&((*role).to_string(), (*name).to_string()))
                })
                .map(|(name, (count, rated_count, sum))| CreatorStat {
                    name: name.to_string(),
                    count,
                    rated_count,
                    average_score: (rated_count > 0).then(|| round2(sum / rated_count as f64)),
                })
                .collect();
            if stats.is_empty() {
                return None;
            }
            let mut by_score = stats.clone();
            by_score.sort_by(|a, b| {
                b.average_score
                    .unwrap_or(f64::NEG_INFINITY)
                    .total_cmp(&a.average_score.unwrap_or(f64::NEG_INFINITY))
                    .then_with(|| b.count.cmp(&a.count))
            });
            by_score.truncate(5);

            let mut by_count = stats;
            by_count.sort_by(|a, b| {
                b.count.cmp(&a.count).then_with(|| {
                    b.average_score
                        .unwrap_or(f64::NEG_INFINITY)
                        .total_cmp(&a.average_score.unwrap_or(f64::NEG_INFINITY))
                })
            });
            by_count.truncate(5);

            Some(RoleCreatorGroup {
                role: (*role).to_string(),
                by_score,
                by_count,
            })
        })
        .collect()
}

#[derive(Debug, sqlx::FromRow)]
struct SeedRow {
    id: i64,
    name: String,
    entry_type: String,
    review_score: Option<f64>,
    year_completed: Option<i32>,
    genre: Option<String>,
    series: Option<String>,
    director: Option<String>,
    author: Option<String>,
    artist: Option<String>,
    is_rewatch: i64,
    is_platinum: i64,
    award_count: i64,
}

#[derive(Debug, sqlx::FromRow)]
struct EntrySummaryRow {
    id: i64,
    name: String,
    genre: Option<String>,
    completion_date: Option<String>,
    review_score: Option<f64>,
    year_completed: Option<i32>,
    entry_type: Option<String>,
    platform: Option<String>,
    author: Option<String>,
    artist: Option<String>,
    director: Option<String>,
    actress: Option<String>,
    franchise: Option<String>,
    series: Option<String>,
    is_rewatch: i64,
    is_platinum: i64,
}

impl From<&EntrySummaryRow> for LibraryEntrySummary {
    fn from(row: &EntrySummaryRow) -> Self {
        Self {
            id: row.id,
            title: row.name.clone(),
            entry_type: row.entry_type.clone(),
            genres: normalize_genres(row.genre.as_deref()),
            score: row.review_score.filter(|v| v.is_finite()),
            completion_date: row.completion_date.clone(),
            completion_year: row.year_completed,
            author: row.author.clone(),
            artist: row.artist.clone(),
            director: row.director.clone(),
            actress: row.actress.clone(),
            platform: row.platform.clone(),
            series: row.series.clone(),
            franchise: row.franchise.clone(),
            is_rewatch: row.is_rewatch != 0,
            is_platinum: row.is_platinum != 0,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
struct EntryDetailRow {
    id: i64,
    name: String,
    genre: Option<String>,
    completion_date: Option<String>,
    review_score: Option<f64>,
    description: Option<String>,
    notes: Option<String>,
    year_completed: Option<i32>,
    entry_type: Option<String>,
    platform: Option<String>,
    author: Option<String>,
    artist: Option<String>,
    director: Option<String>,
    actress: Option<String>,
    franchise: Option<String>,
    series: Option<String>,
    is_rewatch: i64,
    is_platinum: i64,
}

#[derive(Debug, sqlx::FromRow)]
struct CollectionSummaryRow {
    id: i64,
    name: String,
    description: Option<String>,
    item_count: i64,
}

#[derive(Debug, sqlx::FromRow)]
struct CollectionItemJoinRow {
    #[sqlx(flatten)]
    entry: EntrySummaryRow,
    era_name: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct AwardWinnerRow {
    year: i32,
    category: String,
    media_id: i64,
    title: String,
    entry_type: Option<String>,
    review_score: Option<f64>,
    credited_person: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct BacklogItemRow {
    name: String,
    entry_type: String,
    genre: Option<String>,
    status: String,
    release_date: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dedup_normalizes_articles_punctuation_and_season_suffixes() {
        let mut dedup = DedupIndex::default();
        dedup.insert(Some("Show"), "Mr. Robot: Season 1");
        dedup.insert(Some("Movie"), "The Matrix");
        dedup.insert(Some("Anime"), "Shingeki no Kyojin");

        assert!(dedup.contains_any("Show", &["Mr Robot"]));
        assert!(dedup.contains_any("Movie", &["Matrix"]));
        assert!(dedup.contains_any("Anime", &["Attack on Titan", "Shingeki no Kyojin"]));
        assert!(!dedup.contains_any("Game", &["Mr Robot"]));
    }

    #[test]
    fn strips_season_markers_and_dedupes_multi_season_seeds() {
        assert_eq!(strip_season_markers("Severance: S1"), "Severance");
        assert_eq!(strip_season_markers("Star Wars: Andor: S2"), "Star Wars: Andor");
        assert_eq!(strip_season_markers("Bocchi The Rock!: S1"), "Bocchi The Rock!");
        assert_eq!(strip_season_markers("Attack On Titan: Season 4 Part 2"), "Attack On Titan");
        assert_eq!(strip_season_markers("You: S5"), "You");

        let make = |id: i64, title: &str| SeedEntry {
            id,
            title: title.into(),
            entry_type: "Show".into(),
            score: Some(9.0),
            completion_year: Some(2025),
            genres: vec![],
            series: None,
            director: None,
            author: None,
            artist: None,
            is_rewatch: false,
            is_platinum: false,
            award_count: 0,
        };
        let deduped = dedupe_distinct_series(
            vec![
                make(1, "Severance: S1"),
                make(2, "Severance: S2"),
                make(3, "Star Wars: Andor: S1"),
                make(4, "Star Wars: Andor: S2"),
                make(5, "Adolescence"),
                make(6, "You: S5"),
            ],
            4,
        );
        let titles: Vec<&str> = deduped.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(
            titles,
            vec!["Severance: S1", "Star Wars: Andor: S1", "Adolescence", "You: S5"]
        );
    }

    #[test]
    fn computes_percentiles_for_score_calibration() {
        let scores = vec![4.0, 6.0, 7.0, 8.0, 9.0, 10.0];
        assert_eq!(round2(percentile(&scores, 0.5)), 7.5);
        assert_eq!(round2(percentile(&scores, 0.1)), 5.0);
        assert_eq!(round2(percentile(&scores, 0.9)), 9.5);
    }
}
