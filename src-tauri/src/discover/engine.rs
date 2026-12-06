//! Multi-seed recommendation engine with deduplication, negative-signal
//! weighting, and an obscurity dial (`popular` / `balanced` / `deep_cuts`).

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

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
        CatalogItem, DiscoverRecommendation, DiscoverStore, SeedMatch,
        now_rfc3339,
    },
};

const MAX_PROVIDER_CONCURRENCY: usize = 4;
const MAX_FEED_RESULTS: usize = 60;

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

    // Select balanced distinct seeds per requested entry type so one prolific
    // type or multi-season show does not crowd out the rest of the library.
    let per_type_limit = if matches!(seed_source, SeedSource::ForYou) {
        if requested_types.len() > 1 { 5 } else { 10 }
    } else {
        10
    };

    let mut seeds: Vec<SeedEntry> = Vec::new();
    if matches!(seed_source, SeedSource::ForYou) && requested_types.len() > 1 {
        for entry_type in &requested_types {
            let bucket_seeds = query_seed_entries(
                library_pool,
                &seed_source,
                std::slice::from_ref(entry_type),
                per_type_limit,
            )
            .await?;
            seeds.extend(bucket_seeds);
        }
    } else {
        seeds = query_seed_entries(library_pool, &seed_source, &requested_types, per_type_limit)
            .await?;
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

    let (dedup_index, disliked_genres, linked_ids, dismissed_list) = tokio::try_join!(
        query_dedup_index(library_pool),
        query_disliked_genres(library_pool),
        store.all_linked_external_ids(),
        store.list_dismissed(),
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
    let mut ranked: Vec<DiscoverRecommendation> = accumulators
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

    ranked.sort_by(|a, b| {
        b.match_score
            .total_cmp(&a.match_score)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    ranked.truncate(MAX_FEED_RESULTS);

    Ok(DiscoverFeedResponse {
        items: ranked,
        seeds_used,
        provider_statuses: statuses,
        warnings,
        generated_at: now_rfc3339(),
    })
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
}
