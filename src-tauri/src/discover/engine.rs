//! Multi-seed recommendation engine with deduplication, negative-signal
//! weighting, and an obscurity dial (`popular` / `balanced` / `deep_cuts`).
//!
//! Feeds come in sets, identified by the time the set began. A new set rotates
//! the seeds and moves on from titles seen in earlier sets. Within a set, the
//! feed is refetched whenever the library or backlog changes, so everything
//! here is keyed to the set's start and never to "now" or to the set's own
//! views: otherwise the page would reshuffle under the user.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::Semaphore;

use crate::cover_search::CoverSearchState;

use super::{
    library::{
        SeedEntry, SeedSource, query_dedup_index, query_disliked_genres, query_seed_entries,
    },
    providers::{
        ProviderCredentials, ProviderTypeStatus, SUPPORTED_DISCOVER_TYPES, fetch_seed_neighbors,
        provider_key_for_type, provider_statuses, resolve_seed_link,
    },
    store::{
        CatalogItem, DiscoverRecommendation, DiscoverStore, ImpressionHistory, SeedMatch,
        now_rfc3339, parse_timestamp,
    },
};

const MAX_PROVIDER_CONCURRENCY: usize = 4;
const MAX_FEED_RESULTS: usize = 60;
/// Below this many titles, resting ones come back early to fill the page.
const MIN_FEED_RESULTS: usize = 12;
/// For You draws its rotating seeds from this many top entries per type.
const SEED_POOL_PER_TYPE: usize = 25;

/// First rest for a title passed over in two sets; doubles with each further set.
const BASE_REST_DAYS: i64 = 21;
const MAX_REST_DAYS: i64 = 90;
/// Applied to a title seen in one recent set. Unseen titles go first, but a
/// very strong match still gets a second look.
const SEEN_ONCE_FACTOR: f64 = 0.35;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ObscurityMode {
    Popular,
    #[default]
    Balanced,
    DeepCuts,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverFeedRequest {
    #[serde(default)]
    pub entry_types: Vec<String>,
    /// `for_you` | `collection` | `custom`
    #[serde(default = "default_seed_mode")]
    pub seed_mode: String,
    pub collection_id: Option<i64>,
    #[serde(default)]
    pub seed_entry_ids: Vec<i64>,
    #[serde(default)]
    pub obscurity: ObscurityMode,
    #[serde(default)]
    pub force_refresh: bool,
    /// Start of the set being shown (RFC 3339). Missing or invalid means now.
    #[serde(default)]
    pub batch_started_at: Option<String>,
    #[serde(flatten)]
    pub credentials: ProviderCredentials,
}

fn default_seed_mode() -> String {
    "for_you".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverFeedResponse {
    pub items: Vec<DiscoverRecommendation>,
    pub seeds_used: Vec<SeedMatch>,
    pub provider_statuses: Vec<ProviderTypeStatus>,
    pub warnings: Vec<String>,
    pub generated_at: String,
}

struct CandidateAccumulator {
    item: CatalogItem,
    edge_score_sum: f64,
    seeds: Vec<SeedMatch>,
    seen_seed_ids: HashSet<i64>,
}

pub async fn build_discover_feed(
    library_pool: &SqlitePool,
    store: &DiscoverStore,
    cover_state: &CoverSearchState,
    request: &DiscoverFeedRequest,
) -> Result<DiscoverFeedResponse, String> {
    let batch = request
        .batch_started_at
        .as_deref()
        .and_then(parse_timestamp)
        .unwrap_or_else(Utc::now);
    let statuses = provider_statuses(&request.credentials);
    let requested_types: Vec<String> = if request.entry_types.is_empty() {
        SUPPORTED_DISCOVER_TYPES
            .iter()
            .filter(|t| provider_key_for_type(t, &request.credentials).is_some())
            .map(|t| (*t).to_string())
            .collect()
    } else {
        request
            .entry_types
            .iter()
            .filter(|t| provider_key_for_type(t, &request.credentials).is_some())
            .cloned()
            .collect()
    };

    if requested_types.is_empty() {
        return Ok(DiscoverFeedResponse {
            items: Vec::new(),
            seeds_used: Vec::new(),
            provider_statuses: statuses,
            warnings: vec![
                "Add a TMDB or IGDB/RAWG key in Settings → Cover art to unlock Movies, Shows, K-Dramas, and Games. Anime (AniList) works with no key.".to_string(),
            ],
            generated_at: now_rfc3339(),
        });
    }

    let seed_source = match request.seed_mode.trim().to_ascii_lowercase().as_str() {
        "collection" => match request.collection_id {
            Some(id) if id > 0 => SeedSource::Collection(id),
            _ => return Err("Choose a collection to seed recommendations.".to_string()),
        },
        "custom" => {
            if request.seed_entry_ids.is_empty() {
                return Err("Pick at least one library entry as a seed.".to_string());
            }
            SeedSource::Custom(request.seed_entry_ids.clone())
        }
        _ => SeedSource::ForYou,
    };

    let is_for_you = matches!(seed_source, SeedSource::ForYou);
    let mut seeds: Vec<SeedEntry> = Vec::new();
    if is_for_you {
        // Select balanced distinct seeds per requested entry type so one prolific
        // type or multi-season show does not crowd out the rest of the library.
        let (per_type_limit, anchors) = if requested_types.len() > 1 { (5, 2) } else { (10, 4) };
        for entry_type in &requested_types {
            let pool = query_seed_entries(
                library_pool,
                &seed_source,
                std::slice::from_ref(entry_type),
                SEED_POOL_PER_TYPE,
            )
            .await?;
            seeds.extend(rotate_seeds(pool, per_type_limit, anchors, batch));
        }
    } else {
        seeds = query_seed_entries(library_pool, &seed_source, &requested_types, 10).await?;
    }

    if seeds.is_empty() {
        return Ok(DiscoverFeedResponse {
            items: Vec::new(),
            seeds_used: Vec::new(),
            provider_statuses: statuses,
            warnings: vec![
                "Log a few titles in the selected media types first so Discover has seeds to build from.".to_string(),
            ],
            generated_at: now_rfc3339(),
        });
    }

    let (dedup_index, disliked_genres, linked_ids, dismissed_list, history) = tokio::try_join!(
        query_dedup_index(library_pool),
        query_disliked_genres(library_pool),
        store.all_linked_external_ids(),
        store.list_dismissed(),
        store.impressions_before(batch),
    )?;

    let mut excluded_external: HashSet<(String, String)> = linked_ids;
    let mut dropped_titles: Vec<String> = Vec::new();
    for dismissed in &dismissed_list {
        excluded_external.insert((dismissed.provider.clone(), dismissed.external_id.clone()));
        if dismissed.reason == "tried_dropped" {
            dropped_titles.push(dismissed.title.to_lowercase());
        }
    }

    // Collect tags/genres from `tried_dropped` items if they are in catalog cache.
    let mut negative_tags: HashSet<String> = disliked_genres;
    let dropped_keys: Vec<(String, String)> = dismissed_list
        .iter()
        .filter(|d| d.reason == "tried_dropped")
        .map(|d| (d.provider.clone(), d.external_id.clone()))
        .collect();
    if !dropped_keys.is_empty() {
        let dropped_items = store.get_catalog_items_batch(&dropped_keys).await?;
        for item in dropped_items.values() {
            for tag in item.tags.iter().chain(item.genres.iter()) {
                negative_tags.insert(tag.to_lowercase());
            }
        }
    }

    let semaphore = Arc::new(Semaphore::new(MAX_PROVIDER_CONCURRENCY));
    let mut warnings: Vec<String> = Vec::new();
    let mut seeds_used: Vec<SeedMatch> = Vec::new();
    let mut linked_seeds: Vec<(SeedEntry, String, String)> = Vec::new();

    // 1. Resolve or load external links for selected seeds.
    let mut link_tasks = Vec::new();
    for seed in seeds {
        let Some(provider) = provider_key_for_type(&seed.entry_type, &request.credentials) else {
            continue;
        };
        let store_ref = store.clone();
        let creds = request.credentials.clone();
        let sem = Arc::clone(&semaphore);
        let force_refresh = request.force_refresh;
        link_tasks.push(async move {
            if let Ok(Some(existing)) = store_ref.get_entry_link(seed.id, provider).await
                && (!force_refresh || existing.confidence >= 0.9)
            {
                return Ok::<_, String>(Some((seed, provider.to_string(), existing.external_id)));
            }
            let _permit = sem
                .acquire()
                .await
                .map_err(|_| "Provider concurrency limiter closed.".to_string())?;
            match resolve_seed_link(cover_state, &creds, &seed).await {
                Ok(Some((link, catalog))) => {
                    let _ = store_ref.upsert_entry_link(&link).await;
                    let _ = store_ref.upsert_catalog_items(&[catalog]).await;
                    Ok(Some((seed, link.provider, link.external_id)))
                }
                Ok(None) => Ok(None),
                Err(error) => Err(error),
            }
        });
    }

    let mut seen_linked_seeds: HashSet<(String, String)> = HashSet::new();
    for result in futures::future::join_all(link_tasks).await {
        match result {
            Ok(Some((seed, provider, ext_id))) => {
                excluded_external.insert((provider.clone(), ext_id.clone()));
                if !seen_linked_seeds.insert((provider.clone(), ext_id.clone())) {
                    continue;
                }
                seeds_used.push(SeedMatch {
                    entry_id: seed.id,
                    title: super::library::strip_season_markers(&seed.title),
                    score: seed.score,
                });
                linked_seeds.push((seed, provider, ext_id));
            }
            Ok(None) => {}
            Err(error) => {
                if !warnings.contains(&error) {
                    warnings.push(error);
                }
            }
        }
    }

    // 2. Fan out neighbor graphs (using 7-day cache unless forceRefresh).
    let mut neighbor_tasks = Vec::new();
    for (seed, provider, seed_ext_id) in linked_seeds {
        let store_ref = store.clone();
        let creds = request.credentials.clone();
        let sem = Arc::clone(&semaphore);
        let force_refresh = request.force_refresh;
        neighbor_tasks.push(async move {
            if !force_refresh
                && let Ok(Some(cached_edges)) =
                    store_ref.get_fresh_seed_edges(&provider, &seed_ext_id).await
            {
                let keys: Vec<(String, String)> = cached_edges
                    .iter()
                    .map(|e| (e.provider.clone(), e.target_external_id.clone()))
                    .collect();
                let catalog_map = store_ref.get_catalog_items_batch(&keys).await?;
                return Ok::<_, String>((seed, cached_edges, catalog_map));
            }

            let _permit = sem
                .acquire()
                .await
                .map_err(|_| "Provider concurrency limiter closed.".to_string())?;
            let (catalog_items, edges) = fetch_seed_neighbors(
                cover_state,
                &creds,
                &provider,
                &seed.entry_type,
                &seed_ext_id,
            )
            .await?;
            let _ = store_ref.upsert_catalog_items(&catalog_items).await;
            let _ = store_ref
                .replace_seed_edges(&provider, &seed_ext_id, &edges)
                .await;
            let catalog_map: HashMap<(String, String), CatalogItem> = catalog_items
                .into_iter()
                .map(|item| ((item.provider.clone(), item.external_id.clone()), item))
                .collect();
            Ok((seed, edges, catalog_map))
        });
    }

    // 3. Aggregate, deduplicate, and accumulate multi-seed matches.
    let mut accumulators: HashMap<(String, String), CandidateAccumulator> = HashMap::new();
    let requested_type_set: HashSet<String> = requested_types
        .iter()
        .map(|t| t.to_ascii_lowercase())
        .collect();

    for result in futures::future::join_all(neighbor_tasks).await {
        let (seed, edges, catalog_map) = match result {
            Ok(data) => data,
            Err(error) => {
                if !warnings.contains(&error) {
                    warnings.push(error);
                }
                continue;
            }
        };
        let seed_strength = seed_weight(&seed);
        for edge in edges {
            let key = (edge.provider.clone(), edge.target_external_id.clone());
            if excluded_external.contains(&key) {
                continue;
            }
            let Some(item) = catalog_map.get(&key) else {
                continue;
            };
            if !requested_type_set.is_empty()
                && !requested_type_set.contains(&item.entry_type.to_ascii_lowercase())
            {
                // Allow K-Drama seeds to surface Show candidates if Show is selected, etc.,
                // but respect explicit single-type filtering.
                if request.entry_types.len() == 1 {
                    continue;
                }
            }
            let mut candidate_titles: Vec<&str> = Vec::with_capacity(1 + item.alt_titles.len());
            candidate_titles.push(&item.title);
            for alt in &item.alt_titles {
                candidate_titles.push(alt);
            }
            if dedup_index.contains_any(&item.entry_type, &candidate_titles) {
                continue;
            }

            let entry = accumulators.entry(key).or_insert_with(|| CandidateAccumulator {
                item: item.clone(),
                edge_score_sum: 0.0,
                seeds: Vec::new(),
                seen_seed_ids: HashSet::new(),
            });
            entry.edge_score_sum += edge.weight * seed_strength;
            if entry.seen_seed_ids.insert(seed.id) {
                entry.seeds.push(SeedMatch {
                    entry_id: seed.id,
                    title: super::library::strip_season_markers(&seed.title),
                    score: seed.score,
                });
            }
        }
    }

    // 4. Score with multi-seed boost, obscurity dial, and negative-tag penalty.
    let candidates: Vec<DiscoverRecommendation> = accumulators
        .into_values()
        .map(|mut acc| {
            acc.seeds.sort_by(|a, b| {
                b.score
                    .unwrap_or(0.0)
                    .total_cmp(&a.score.unwrap_or(0.0))
                    .then_with(|| a.title.cmp(&b.title))
            });
            let match_score = score_candidate(
                acc.edge_score_sum,
                acc.seeds.len(),
                &acc.item,
                request.obscurity,
                &negative_tags,
            );
            let reason = format_seed_reason(&acc.seeds);
            DiscoverRecommendation {
                provider: acc.item.provider,
                external_id: acc.item.external_id,
                entry_type: acc.item.entry_type,
                title: acc.item.title,
                overview: acc.item.overview,
                poster_url: acc.item.poster_url,
                original_poster_url: acc.item.original_poster_url,
                release_year: acc.item.release_year,
                genres: acc.item.genres,
                tags: acc.item.tags,
                vote_average: acc.item.vote_average,
                vote_count: acc.item.vote_count,
                source_url: acc.item.source_url,
                match_score,
                reason,
                matched_seeds: acc.seeds,
            }
        })
        .collect();

    // 5. Move on from titles the user has already been shown and passed over.
    let items = select_for_batch(candidates, &history, batch, is_for_you);

    Ok(DiscoverFeedResponse {
        items,
        seeds_used,
        provider_statuses: statuses,
        warnings,
        generated_at: now_rfc3339(),
    })
}

/// Keeps the strongest `anchors` seeds and fills the rest of `limit` from the
/// pool in an order that changes with every set. Each entry is ordered by its
/// own hash rather than by shuffling the list, so logging or rating one title
/// mid-set doesn't swap out the others.
fn rotate_seeds(
    mut ranked: Vec<SeedEntry>,
    limit: usize,
    anchors: usize,
    batch: DateTime<Utc>,
) -> Vec<SeedEntry> {
    if ranked.len() <= limit {
        return ranked;
    }
    let mut rotating = ranked.split_off(anchors.min(limit));
    rotating.sort_by_key(|seed| (rotation_key(seed.id, batch), seed.id));
    rotating.truncate(limit - ranked.len());
    ranked.extend(rotating);
    ranked
}

/// SplitMix64 finalizer over the set start and entry ID.
fn rotation_key(entry_id: i64, batch: DateTime<Utc>) -> u64 {
    let mut z = (batch.timestamp_millis() as u64)
        .wrapping_add((entry_id as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Freshness {
    /// Eligible, with this factor applied to its score.
    Active(f64),
    /// Passed over repeatedly; stays off the page until this time.
    Resting(DateTime<Utc>),
}

fn freshness(history: Option<&ImpressionHistory>, batch: DateTime<Utc>) -> Freshness {
    let Some(history) = history.filter(|h| h.views > 0) else {
        return Freshness::Active(1.0);
    };
    if history.views == 1 {
        let recent = batch - history.last_seen < Duration::days(BASE_REST_DAYS);
        return Freshness::Active(if recent { SEEN_ONCE_FACTOR } else { 1.0 });
    }
    // 21, 42, 84, then 90 days. The shift is clamped well past the cap.
    let rest_days = (BASE_REST_DAYS << (history.views - 2).min(8)).min(MAX_REST_DAYS);
    let returns_at = history.last_seen + Duration::days(rest_days);
    if returns_at > batch {
        Freshness::Resting(returns_at)
    } else {
        Freshness::Active(1.0)
    }
}

/// Orders candidates for one set. With `hide_resting`, resting titles appear
/// only to keep a thin feed from running dry, soonest to return first. Without
/// it (the user picked the seeds, so wants their matches) they go last.
fn select_for_batch(
    candidates: Vec<DiscoverRecommendation>,
    history: &HashMap<(String, String), ImpressionHistory>,
    batch: DateTime<Utc>,
    hide_resting: bool,
) -> Vec<DiscoverRecommendation> {
    let mut active: Vec<(f64, DiscoverRecommendation)> = Vec::new();
    let mut resting: Vec<(DateTime<Utc>, DiscoverRecommendation)> = Vec::new();
    for item in candidates {
        let key = (item.provider.clone(), item.external_id.clone());
        match freshness(history.get(&key), batch) {
            Freshness::Active(factor) => active.push((item.match_score * factor, item)),
            Freshness::Resting(returns_at) => resting.push((returns_at, item)),
        }
    }

    let by_title = |a: &DiscoverRecommendation, b: &DiscoverRecommendation| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.external_id.cmp(&b.external_id))
    };
    active.sort_by(|(a_score, a), (b_score, b)| {
        b_score.total_cmp(a_score).then_with(|| by_title(a, b))
    });
    resting.sort_by(|(a_returns, a), (b_returns, b)| {
        let by_score = b.match_score.total_cmp(&a.match_score);
        if hide_resting {
            a_returns.cmp(b_returns).then(by_score)
        } else {
            by_score
        }
        .then_with(|| by_title(a, b))
    });
    if hide_resting {
        resting.truncate(MIN_FEED_RESULTS.saturating_sub(active.len()));
    }

    let mut items: Vec<DiscoverRecommendation> = active
        .into_iter()
        .map(|(_, item)| item)
        .chain(resting.into_iter().map(|(_, item)| item))
        .collect();
    items.truncate(MAX_FEED_RESULTS);
    items
}

fn seed_weight(seed: &SeedEntry) -> f64 {
    let base = seed.score.unwrap_or(7.5).clamp(1.0, 10.0) / 8.0;
    let award_bonus = if seed.award_count > 0 { 0.35 } else { 0.0 };
    let obsession_bonus = if seed.is_rewatch || seed.is_platinum {
        0.25
    } else {
        0.0
    };
    base + award_bonus + obsession_bonus
}

pub fn score_candidate(
    edge_score_sum: f64,
    matched_seed_count: usize,
    item: &CatalogItem,
    obscurity: ObscurityMode,
    negative_tags: &HashSet<String>,
) -> f64 {
    // Items recommended by 2+ distinct favorites get a strong boost.
    let multi_seed_multiplier = 1.0 + 0.55 * (matched_seed_count.saturating_sub(1) as f64);
    let quality = item
        .vote_average
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| (v / 10.0).clamp(0.35, 1.0))
        .unwrap_or(0.68);

    // Popularity / obscurity curve normalized per provider scale.
    let votes = item.vote_count.unwrap_or(0).max(0) as f64;
    let high_pop_threshold = match item.provider.as_str() {
        "anilist" => 150_000.0,
        "igdb" | "rawg" => 1_500.0,
        _ => 6_000.0, // TMDB vote_count
    };
    let pop_ratio = (votes / high_pop_threshold).clamp(0.0, 4.0);
    let popularity_factor = match obscurity {
        ObscurityMode::Popular => 0.85 + 0.25 * (votes + 1.0).ln().min(10.0) / 10.0,
        ObscurityMode::Balanced => 1.0 - 0.06 * pop_ratio.min(2.0),
        ObscurityMode::DeepCuts => {
            if votes < 15.0 {
                // Keep ultra-sparse entries modest unless multi-seed strongly endorses them.
                0.95
            } else {
                // Strongly boost niche high-quality entries and dampen mega-blockbusters.
                (1.45 - 0.38 * pop_ratio).clamp(0.45, 1.45)
            }
        }
    };

    let neg_hits = item
        .tags
        .iter()
        .chain(item.genres.iter())
        .filter(|t| negative_tags.contains(&t.to_lowercase()))
        .count();
    let negative_penalty = (1.0 - 0.12 * (neg_hits.min(3) as f64)).max(0.6);

    let poster_bonus = if item.poster_url.is_some() { 1.0 } else { 0.85 };
    let score = edge_score_sum
        * multi_seed_multiplier
        * (0.65 + 0.5 * quality)
        * popularity_factor
        * negative_penalty
        * poster_bonus;
    (score * 100.0).round() / 100.0
}

fn format_seed_reason(seeds: &[SeedMatch]) -> String {
    match seeds {
        [] => "Matched from your library".to_string(),
        [one] => format!("Similar to {}", one.title),
        [first, second] => format!("Connected to {} & {}", first.title, second.title),
        [first, second, rest @ ..] => {
            format!(
                "Connected to {}, {} + {} more",
                first.title,
                second.title,
                rest.len()
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_item(provider: &str, vote_avg: f64, vote_count: i64, genres: &[&str]) -> CatalogItem {
        CatalogItem {
            provider: provider.into(),
            external_id: "1".into(),
            entry_type: "Movie".into(),
            title: "Sample".into(),
            alt_titles: vec![],
            overview: None,
            poster_url: Some("https://image.tmdb.org/t/p/w342/x.jpg".into()),
            original_poster_url: None,
            release_year: Some(2001),
            genres: genres.iter().map(|s| (*s).to_string()).collect(),
            tags: vec![],
            vote_average: Some(vote_avg),
            vote_count: Some(vote_count),
            popularity: Some(10.0),
            source_url: "https://www.themoviedb.org/movie/1".into(),
            fetched_at: now_rfc3339(),
        }
    }

    #[test]
    fn deep_cuts_boosts_niche_high_rated_above_blockbusters() {
        let blockbuster = sample_item("tmdb_movie", 8.2, 22_000, &["Thriller"]);
        let niche_gem = sample_item("tmdb_movie", 8.0, 450, &["Thriller"]);
        let neg = HashSet::new();

        let pop_block = score_candidate(1.0, 1, &blockbuster, ObscurityMode::Popular, &neg);
        let pop_niche = score_candidate(1.0, 1, &niche_gem, ObscurityMode::Popular, &neg);
        assert!(pop_block > pop_niche);

        let deep_block = score_candidate(1.0, 1, &blockbuster, ObscurityMode::DeepCuts, &neg);
        let deep_niche = score_candidate(1.0, 1, &niche_gem, ObscurityMode::DeepCuts, &neg);
        assert!(deep_niche > deep_block);
    }

    #[test]
    fn multi_seed_overlap_and_negative_tags_influence_rank() {
        let item = sample_item("tmdb_movie", 7.8, 1_200, &["Horror"]);
        let empty_neg = HashSet::new();
        let mut neg = HashSet::new();
        neg.insert("horror".to_string());

        let one_seed = score_candidate(1.0, 1, &item, ObscurityMode::Balanced, &empty_neg);
        let two_seeds = score_candidate(1.0, 2, &item, ObscurityMode::Balanced, &empty_neg);
        let penalized = score_candidate(1.0, 1, &item, ObscurityMode::Balanced, &neg);

        assert!(two_seeds > one_seed);
        assert!(penalized < one_seed);
    }

    fn batch_start() -> DateTime<Utc> {
        parse_timestamp("2026-12-22T09:00:00.000Z").unwrap()
    }

    fn seen(views: u32, days_ago: i64) -> ImpressionHistory {
        ImpressionHistory { views, last_seen: batch_start() - Duration::days(days_ago) }
    }

    fn recommendation(id: usize, match_score: f64) -> DiscoverRecommendation {
        DiscoverRecommendation {
            provider: "tmdb_tv".into(),
            external_id: id.to_string(),
            entry_type: "Show".into(),
            title: format!("Show {id:03}"),
            overview: None,
            poster_url: None,
            original_poster_url: None,
            release_year: None,
            genres: vec![],
            tags: vec![],
            vote_average: None,
            vote_count: None,
            source_url: String::new(),
            match_score,
            reason: String::new(),
            matched_seeds: vec![],
        }
    }

    fn history(rows: &[(usize, ImpressionHistory)]) -> HashMap<(String, String), ImpressionHistory> {
        rows.iter()
            .map(|(id, seen)| (("tmdb_tv".to_string(), id.to_string()), *seen))
            .collect()
    }

    fn ids(items: &[DiscoverRecommendation]) -> Vec<usize> {
        items.iter().map(|item| item.external_id.parse().unwrap()).collect()
    }

    fn seed_entry(id: i64) -> SeedEntry {
        SeedEntry {
            id,
            title: format!("Entry {id}"),
            entry_type: "Show".into(),
            score: Some(9.0),
            completion_year: None,
            genres: vec![],
            series: None,
            director: None,
            author: None,
            artist: None,
            is_rewatch: false,
            is_platinum: false,
            award_count: 0,
        }
    }

    fn seed_ids(seeds: &[SeedEntry]) -> Vec<i64> {
        seeds.iter().map(|seed| seed.id).collect()
    }

    #[test]
    fn rests_grow_with_each_pass_and_then_end() {
        let batch = batch_start();
        assert_eq!(freshness(None, batch), Freshness::Active(1.0));
        assert_eq!(freshness(Some(&seen(1, 1)), batch), Freshness::Active(SEEN_ONCE_FACTOR));
        assert_eq!(freshness(Some(&seen(1, 21)), batch), Freshness::Active(1.0));
        for (views, rest_days) in [(2, 21), (3, 42), (4, 84), (5, 90), (400, 90)] {
            assert_eq!(
                freshness(Some(&seen(views, rest_days - 1)), batch),
                Freshness::Resting(batch + Duration::days(1)),
                "{views} views",
            );
            assert_eq!(
                freshness(Some(&seen(views, rest_days)), batch),
                Freshness::Active(1.0),
                "{views} views",
            );
        }
    }

    #[test]
    fn seen_titles_yield_to_unseen_ones_and_then_leave() {
        let mut candidates: Vec<_> = (1..=20).map(|id| recommendation(id, 1.0)).collect();
        candidates.push(recommendation(100, 2.0)); // seen once: yields
        candidates.push(recommendation(101, 9.0)); // seen once, far stronger: second look
        candidates.push(recommendation(102, 9.0)); // seen twice: rests
        let history = history(&[(100, seen(1, 1)), (101, seen(1, 1)), (102, seen(2, 1))]);

        let items = ids(&select_for_batch(candidates, &history, batch_start(), true));
        assert_eq!(items.first(), Some(&101));
        assert_eq!(items.last(), Some(&100));
        assert!(!items.contains(&102));
        assert_eq!(items.len(), 22);
    }

    #[test]
    fn thin_feeds_are_topped_up_with_the_soonest_to_return() {
        let candidates: Vec<_> = (1..=30).map(|id| recommendation(id, 1.0)).collect();
        // Only 1..=5 are unseen; higher IDs were seen longer ago, so return sooner.
        let rows: Vec<_> = (6..=30).map(|id| (id, seen(2, id as i64 - 10))).collect();
        let items = ids(&select_for_batch(candidates, &history(&rows), batch_start(), true));
        assert_eq!(items, vec![1, 2, 3, 4, 5, 30, 29, 28, 27, 26, 25, 24]);
    }

    #[test]
    fn hand_picked_seeds_keep_resting_matches_at_the_end() {
        let candidates =
            vec![recommendation(1, 9.0), recommendation(2, 1.0), recommendation(3, 5.0)];
        let history = history(&[(1, seen(2, 1)), (3, seen(3, 1))]);
        let items = ids(&select_for_batch(candidates, &history, batch_start(), false));
        assert_eq!(items, vec![2, 1, 3]);
    }

    #[test]
    fn seeds_rotate_between_sets_but_hold_within_one() {
        let pool = || (1..=25).map(seed_entry).collect::<Vec<_>>();
        let batch = batch_start();
        let first = seed_ids(&rotate_seeds(pool(), 10, 4, batch));
        assert_eq!(first, seed_ids(&rotate_seeds(pool(), 10, 4, batch)));
        assert_eq!(first.len(), 10);
        assert_eq!(first[..4], [1, 2, 3, 4]);

        let next = seed_ids(&rotate_seeds(pool(), 10, 4, batch + Duration::days(1)));
        assert_eq!(next[..4], [1, 2, 3, 4]);
        assert_ne!(first[4..], next[4..]);

        // Dropping an unused entry from the pool leaves the set's seeds alone.
        let unused = (5..=25).find(|id| !first.contains(id)).unwrap();
        let trimmed = pool().into_iter().filter(|seed| seed.id != unused).collect();
        assert_eq!(first, seed_ids(&rotate_seeds(trimmed, 10, 4, batch)));

        // A small library uses everything it has.
        let small: Vec<_> = (1..=4).map(seed_entry).collect();
        assert_eq!(seed_ids(&rotate_seeds(small, 5, 2, batch)), vec![1, 2, 3, 4]);
    }
}
