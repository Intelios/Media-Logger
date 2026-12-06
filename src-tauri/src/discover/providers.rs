//! External provider graph & live-discovery clients for Discover.
//!
//! Reuses `CoverSearchState` (HTTP/IPv4 fallback + IGDB Twitch token cache)
//! and the credentials already configured in Settings → Cover Art. Every
//! request enforces non-adult filtering and sanitizes errors so keys or raw
//! upstream URLs never leak to the UI or model.

use serde::{Deserialize, Serialize};

use crate::cover_search::{
    CoverSearchState, clean_overview, fetch_json, igdb_query_raw, igdb_search_term, igdb_year,
    year_from_date,
};

use super::{
    library::{SeedEntry, normalize_core_title, strip_season_markers},
    store::{CatalogItem, EntryLink, RecommendationEdge, now_rfc3339},
};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCredentials {
    pub tmdb_api_key: Option<String>,
    pub igdb_client_id: Option<String>,
    pub igdb_client_secret: Option<String>,
    pub rawg_api_key: Option<String>,
    pub game_provider: Option<String>,
}

impl ProviderCredentials {
    pub fn tmdb(&self) -> Option<&str> {
        self.tmdb_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    pub fn igdb(&self) -> Option<(&str, &str)> {
        let id = self
            .igdb_client_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())?;
        let secret = self
            .igdb_client_secret
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())?;
        Some((id, secret))
    }

    pub fn rawg(&self) -> Option<&str> {
        self.rawg_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    pub fn use_rawg(&self) -> bool {
        self.game_provider
            .as_deref()
            .is_some_and(|p| p.eq_ignore_ascii_case("rawg"))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTypeStatus {
    pub entry_type: String,
    pub provider_name: String,
    pub ready: bool,
    pub needs_key: bool,
}

pub const SUPPORTED_DISCOVER_TYPES: [&str; 5] = ["Movie", "Show", "K-Drama", "Anime", "Game"];

pub fn provider_statuses(creds: &ProviderCredentials) -> Vec<ProviderTypeStatus> {
    let tmdb_ready = creds.tmdb().is_some();
    let game_use_rawg = creds.use_rawg();
    let game_ready = if game_use_rawg {
        creds.rawg().is_some()
    } else {
        creds.igdb().is_some()
    };

    vec![
        ProviderTypeStatus {
            entry_type: "Movie".into(),
            provider_name: "TMDB".into(),
            ready: tmdb_ready,
            needs_key: !tmdb_ready,
        },
        ProviderTypeStatus {
            entry_type: "Show".into(),
            provider_name: "TMDB".into(),
            ready: tmdb_ready,
            needs_key: !tmdb_ready,
        },
        ProviderTypeStatus {
            entry_type: "K-Drama".into(),
            provider_name: "TMDB".into(),
            ready: tmdb_ready,
            needs_key: !tmdb_ready,
        },
        ProviderTypeStatus {
            entry_type: "Anime".into(),
            provider_name: "AniList".into(),
            ready: true,
            needs_key: false,
        },
        ProviderTypeStatus {
            entry_type: "Game".into(),
            provider_name: if game_use_rawg { "RAWG" } else { "IGDB" }.into(),
            ready: game_ready,
            needs_key: !game_ready,
        },
    ]
}

pub fn provider_key_for_type(
    entry_type: &str,
    creds: &ProviderCredentials,
) -> Option<&'static str> {
    match entry_type.trim().to_ascii_lowercase().as_str() {
        "movie" => creds.tmdb().map(|_| "tmdb_movie"),
        "show" | "k-drama" => creds.tmdb().map(|_| "tmdb_tv"),
        "anime" => Some("anilist"),
        "game" => {
            if creds.use_rawg() {
                creds.rawg().map(|_| "rawg")
            } else {
                creds.igdb().map(|_| "igdb")
            }
        }
        _ => None,
    }
}

pub fn canonical_provider_from_cover(entry_type: &str, game_provider: Option<&str>) -> Option<&'static str> {
    match entry_type.trim().to_ascii_lowercase().as_str() {
        "movie" => Some("tmdb_movie"),
        "show" | "k-drama" => Some("tmdb_tv"),
        "anime" => Some("anilist"),
        "game" => {
            if game_provider.is_some_and(|p| p.eq_ignore_ascii_case("rawg")) {
                Some("rawg")
            } else {
                Some("igdb")
            }
        }
        _ => None,
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDiscoverQuery {
    pub entry_type: String,
    pub text: Option<String>,
    pub genre: Option<String>,
    pub tag: Option<String>,
    pub language: Option<String>,
    pub year_min: Option<i32>,
    pub year_max: Option<i32>,
    pub min_rating: Option<f64>,
    pub max_popularity: Option<i64>,
    pub limit: Option<usize>,
}

/// Resolves a local `SeedEntry` to its best matching external provider record.
pub async fn resolve_seed_link(
    state: &CoverSearchState,
    creds: &ProviderCredentials,
    seed: &SeedEntry,
) -> Result<Option<(EntryLink, CatalogItem)>, String> {
    let Some(provider) = provider_key_for_type(&seed.entry_type, creds) else {
        return Ok(None);
    };
    let item = match provider {
        "tmdb_movie" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            resolve_tmdb_seed(state, key, false, seed).await?
        }
        "tmdb_tv" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            resolve_tmdb_seed(state, key, true, seed).await?
        }
        "anilist" => resolve_anilist_seed(state, seed).await?,
        "igdb" => {
            let (id, secret) = creds
                .igdb()
                .ok_or_else(|| "IGDB credentials are missing.".to_string())?;
            resolve_igdb_seed(state, id, secret, seed).await?
        }
        "rawg" => {
            let key = creds.rawg().ok_or_else(|| "RAWG key is missing.".to_string())?;
            resolve_rawg_seed(state, key, seed).await?
        }
        _ => None,
    };

    Ok(item.map(|catalog| {
        let confidence = title_match_confidence(&seed.title, &catalog.title, &catalog.alt_titles);
        let link = EntryLink {
            entry_id: seed.id,
            provider: catalog.provider.clone(),
            external_id: catalog.external_id.clone(),
            canonical_title: catalog.title.clone(),
            alt_titles: catalog.alt_titles.clone(),
            release_year: catalog.release_year,
            confidence,
            updated_at: now_rfc3339(),
        };
        (link, catalog)
    }))
}

/// Generates ordered search query candidates for a library entry title:
/// 1. Title with trailing season/part markers removed (`"Severance: S1"` -> `"Severance"`).
/// 2. Explicit `series` field if populated and distinct.
/// 3. Subtitle after a franchise prefix (`"Star Wars: Andor"` -> `"Andor"`,
///    `"Star Wars: Episode IV: A New Hope"` -> `"A New Hope"`).
/// 4. Separator-normalized variant (`"Persona 3 - Reload"` -> `"Persona 3 Reload"`,
///    `"The Perfect Neighbour"` -> `"The Perfect Neighbor"`).
pub(crate) fn search_query_candidates(seed: &SeedEntry) -> Vec<String> {
    let mut out = Vec::new();
    let mut push_unique = |candidate: String| {
        let trimmed = candidate.trim();
        if trimmed.len() >= 2
            && !out
                .iter()
                .any(|existing: &String| existing.eq_ignore_ascii_case(trimmed))
        {
            out.push(trimmed.to_string());
        }
    };

    let stripped = strip_season_markers(&seed.title);
    push_unique(stripped.clone());

    if let Some(series) = seed.series.as_deref() {
        push_unique(strip_season_markers(series));
    }

    // Dash-separated titles like "Persona 3 - Reload" or "K-Pop Demon Hunters".
    if stripped.contains(" - ") {
        push_unique(stripped.replace(" - ", " "));
    }

    // Franchise-prefixed titles like "Star Wars: Andor" -> "Andor".
    if let Some((_, tail)) = stripped.rsplit_once(':') {
        let tail = tail.trim();
        if tail.len() >= 3 {
            push_unique(tail.to_string());
        }
    }

    // Common British -> US spelling fallback (e.g. "Neighbour" -> "Neighbor").
    let us_spelled = stripped
        .replace("Neighbour", "Neighbor")
        .replace("neighbour", "neighbor")
        .replace("Colour", "Color")
        .replace("colour", "color");
    if us_spelled != stripped {
        push_unique(us_spelled);
    }

    out
}

/// Fetches candidate neighbors and edges for one linked seed item.
pub async fn fetch_seed_neighbors(
    state: &CoverSearchState,
    creds: &ProviderCredentials,
    provider: &str,
    entry_type: &str,
    seed_external_id: &str,
) -> Result<(Vec<CatalogItem>, Vec<RecommendationEdge>), String> {
    match provider {
        "tmdb_movie" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            fetch_tmdb_neighbors(state, key, false, entry_type, seed_external_id).await
        }
        "tmdb_tv" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            fetch_tmdb_neighbors(state, key, true, entry_type, seed_external_id).await
        }
        "anilist" => fetch_anilist_neighbors(state, seed_external_id).await,
        "igdb" => {
            let (id, secret) = creds
                .igdb()
                .ok_or_else(|| "IGDB credentials are missing.".to_string())?;
            fetch_igdb_neighbors(state, id, secret, seed_external_id).await
        }
        "rawg" => {
            let key = creds.rawg().ok_or_else(|| "RAWG key is missing.".to_string())?;
            fetch_rawg_neighbors(state, key, seed_external_id).await
        }
        _ => Ok((Vec::new(), Vec::new())),
    }
}

/// Live catalog search/discover used by the in-app AI agent so it can query
/// real, filtered candidates instead of pulling mainstream picks from memory.
pub async fn discover_catalog(
    state: &CoverSearchState,
    creds: &ProviderCredentials,
    query: &CatalogDiscoverQuery,
) -> Result<Vec<CatalogItem>, String> {
    let limit = query.limit.unwrap_or(15).clamp(1, 24);
    let Some(provider) = provider_key_for_type(&query.entry_type, creds) else {
        return Err(format!(
            "No configured catalog provider for {} (check Settings → Cover art).",
            query.entry_type
        ));
    };
    let mut items = match provider {
        "tmdb_movie" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            discover_tmdb(state, key, false, query).await?
        }
        "tmdb_tv" => {
            let key = creds.tmdb().ok_or_else(|| "TMDB key is missing.".to_string())?;
            discover_tmdb(state, key, true, query).await?
        }
        "anilist" => discover_anilist(state, query).await?,
        "igdb" => {
            let (id, secret) = creds
                .igdb()
                .ok_or_else(|| "IGDB credentials are missing.".to_string())?;
            discover_igdb(state, id, secret, query).await?
        }
        "rawg" => {
            let key = creds.rawg().ok_or_else(|| "RAWG key is missing.".to_string())?;
            discover_rawg(state, key, query).await?
        }
        _ => Vec::new(),
    };
    items.truncate(limit);
    Ok(items)
}

/// Hydrates a single provider item by ID (used when the AI presents a pick
/// that wasn't already cached in `discover.db`).
pub async fn hydrate_catalog_item(
    state: &CoverSearchState,
    creds: &ProviderCredentials,
    provider: &str,
    external_id: &str,
    entry_type: &str,
) -> Result<Option<CatalogItem>, String> {
    match provider {
        "tmdb_movie" => {
            let Some(key) = creds.tmdb() else {
                return Ok(None);
            };
            let id: u64 = external_id.trim().parse().map_err(|_| "Invalid TMDB ID.".to_string())?;
            let item: TmdbDetailItem = fetch_json(state, "TMDB", |client| {
                client
                    .get(format!("https://api.themoviedb.org/3/movie/{id}"))
                    .query(&[("api_key", key)])
            })
            .await?;
            Ok(Some(tmdb_detail_to_catalog(item, false, entry_type)))
        }
        "tmdb_tv" => {
            let Some(key) = creds.tmdb() else {
                return Ok(None);
            };
            let id: u64 = external_id.trim().parse().map_err(|_| "Invalid TMDB ID.".to_string())?;
            let item: TmdbDetailItem = fetch_json(state, "TMDB", |client| {
                client
                    .get(format!("https://api.themoviedb.org/3/tv/{id}"))
                    .query(&[("api_key", key)])
            })
            .await?;
            Ok(Some(tmdb_detail_to_catalog(item, true, entry_type)))
        }
        "anilist" => {
            let id: u64 = external_id
                .trim()
                .parse()
                .map_err(|_| "Invalid AniList ID.".to_string())?;
            hydrate_anilist(state, id).await
        }
        "igdb" => {
            let Some((cid, secret)) = creds.igdb() else {
                return Ok(None);
            };
            let id: u64 = external_id
                .trim()
                .parse()
                .map_err(|_| "Invalid IGDB ID.".to_string())?;
            let body = format!(
                "where id = {id}; fields id,name,slug,summary,first_release_date,total_rating,total_rating_count,cover.image_id,genres.name,themes.name; limit 1;"
            );
            let games: Vec<IgdbDiscoverGame> = igdb_query_raw(state, cid, secret, &body).await?;
            Ok(games.into_iter().next().and_then(igdb_game_to_catalog))
        }
        "rawg" => {
            let Some(key) = creds.rawg() else {
                return Ok(None);
            };
            let id: u64 = external_id
                .trim()
                .parse()
                .map_err(|_| "Invalid RAWG ID.".to_string())?;
            let game: RawgDiscoverGame = fetch_json(state, "RAWG", |client| {
                client
                    .get(format!("https://api.rawg.io/api/games/{id}"))
                    .query(&[("key", key)])
            })
            .await?;
            Ok(Some(rawg_game_to_catalog(game)))
        }
        _ => Ok(None),
    }
}

fn title_match_confidence(seed_title: &str, candidate_title: &str, alt_titles: &[String]) -> f64 {
    let wanted = normalize_core_title(&strip_season_markers(seed_title));
    if wanted.is_empty() {
        return 0.5;
    }
    let cand = normalize_core_title(candidate_title);
    if cand == wanted
        || alt_titles
            .iter()
            .any(|alt| normalize_core_title(alt) == wanted)
    {
        return 1.0;
    }
    if wanted.ends_with(&format!(" {cand}")) && cand.len() >= 4 {
        return 0.95;
    }
    0.75
}

// ── TMDB ─────────────────────────────────────────────────────────────────────

async fn resolve_tmdb_seed(
    state: &CoverSearchState,
    api_key: &str,
    tv: bool,
    seed: &SeedEntry,
) -> Result<Option<CatalogItem>, String> {
    let endpoint = if tv { "tv" } else { "movie" };
    let is_kdrama = seed.entry_type.eq_ignore_ascii_case("K-Drama");
    let queries = search_query_candidates(seed);

    let mut best_overall: Option<(f64, TmdbListItem)> = None;
    for query in &queries {
        let payload: TmdbListResponse = fetch_json(state, "TMDB", |client| {
            client
                .get(format!("https://api.themoviedb.org/3/search/{endpoint}"))
                .query(&[
                    ("query", query.as_str()),
                    ("api_key", api_key),
                    ("include_adult", "false"),
                    ("page", "1"),
                ])
        })
        .await?;

        let wanted = normalize_core_title(query);
        for item in payload.results {
            if item.adult.unwrap_or(false) {
                continue;
            }
            let title = item.title.as_deref().or(item.name.as_deref()).unwrap_or("");
            let orig = item
                .original_title
                .as_deref()
                .or(item.original_name.as_deref())
                .unwrap_or("");
            let exact =
                normalize_core_title(title) == wanted || normalize_core_title(orig) == wanted;
            let lang_bonus = if is_kdrama && item.original_language.as_deref() == Some("ko") {
                50.0
            } else {
                0.0
            };
            let vote_count = item.vote_count.unwrap_or(0);
            let votes = (vote_count as f64 + 1.0).ln() * 6.0;
            let score = (if exact { 100.0 } else { 0.0 }) + lang_bonus + votes;
            if best_overall
                .as_ref()
                .is_none_or(|(best_score, _)| score > *best_score)
            {
                best_overall = Some((score, item));
            }
        }

        // Stop early once we have an exact match with real community signal.
        if let Some((score, ref candidate)) = best_overall
            && score >= 110.0
            && candidate.vote_count.unwrap_or(0) >= 15
        {
            break;
        }
    }

    Ok(best_overall.and_then(|(_, item)| tmdb_item_to_catalog(item, tv, &seed.entry_type)))
}

async fn fetch_tmdb_neighbors(
    state: &CoverSearchState,
    api_key: &str,
    tv: bool,
    entry_type: &str,
    seed_external_id: &str,
) -> Result<(Vec<CatalogItem>, Vec<RecommendationEdge>), String> {
    let id: u64 = seed_external_id
        .trim()
        .parse()
        .map_err(|_| "Invalid TMDB seed ID.".to_string())?;
    let endpoint = if tv { "tv" } else { "movie" };
    let provider = if tv { "tmdb_tv" } else { "tmdb_movie" };
    let is_kdrama = entry_type.eq_ignore_ascii_case("K-Drama");
    let now = now_rfc3339();

    let (recs_res, similar_res) = tokio::join!(
        fetch_json::<TmdbListResponse>(state, "TMDB", |client| {
            client
                .get(format!("https://api.themoviedb.org/3/{endpoint}/{id}/recommendations"))
                .query(&[("api_key", api_key), ("include_adult", "false"), ("page", "1")])
        }),
        fetch_json::<TmdbListResponse>(state, "TMDB", |client| {
            client
                .get(format!("https://api.themoviedb.org/3/{endpoint}/{id}/similar"))
                .query(&[("api_key", api_key), ("include_adult", "false"), ("page", "1")])
        }),
    );

    let mut catalog = Vec::new();
    let mut edges = Vec::new();

    if let Ok(recs) = recs_res {
        for (idx, item) in recs.results.into_iter().take(20).enumerate() {
            if item.adult.unwrap_or(false) {
                continue;
            }
            let target_type = if is_kdrama && item.original_language.as_deref() == Some("ko") {
                "K-Drama"
            } else if tv {
                "Show"
            } else {
                "Movie"
            };
            let lang_boost = if is_kdrama && item.original_language.as_deref() == Some("ko") {
                1.25
            } else {
                1.0
            };
            let Some(cat) = tmdb_item_to_catalog(item, tv, target_type) else {
                continue;
            };
            if cat.external_id == seed_external_id {
                continue;
            }
            let rank_weight = (1.0 - (idx as f64 * 0.025)).max(0.45) * lang_boost;
            edges.push(RecommendationEdge {
                provider: provider.to_string(),
                seed_external_id: seed_external_id.to_string(),
                target_external_id: cat.external_id.clone(),
                edge_kind: "recommendation".to_string(),
                weight: rank_weight,
                fetched_at: now.clone(),
            });
            catalog.push(cat);
        }
    }

    if let Ok(similar) = similar_res {
        for (idx, item) in similar.results.into_iter().take(12).enumerate() {
            if item.adult.unwrap_or(false) {
                continue;
            }
            let target_type = if is_kdrama && item.original_language.as_deref() == Some("ko") {
                "K-Drama"
            } else if tv {
                "Show"
            } else {
                "Movie"
            };
            let Some(cat) = tmdb_item_to_catalog(item, tv, target_type) else {
                continue;
            };
            if cat.external_id == seed_external_id {
                continue;
            }
            let rank_weight = (0.6 - (idx as f64 * 0.02)).max(0.25);
            edges.push(RecommendationEdge {
                provider: provider.to_string(),
                seed_external_id: seed_external_id.to_string(),
                target_external_id: cat.external_id.clone(),
                edge_kind: "similar".to_string(),
                weight: rank_weight,
                fetched_at: now.clone(),
            });
            catalog.push(cat);
        }
    }

    Ok((catalog, edges))
}

async fn discover_tmdb(
    state: &CoverSearchState,
    api_key: &str,
    tv: bool,
    query: &CatalogDiscoverQuery,
) -> Result<Vec<CatalogItem>, String> {
    let endpoint = if tv { "tv" } else { "movie" };
    let is_kdrama = query.entry_type.eq_ignore_ascii_case("K-Drama");

    if let Some(text) = query.text.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let payload: TmdbListResponse = fetch_json(state, "TMDB", |client| {
            client
                .get(format!("https://api.themoviedb.org/3/search/{endpoint}"))
                .query(&[
                    ("query", text),
                    ("api_key", api_key),
                    ("include_adult", "false"),
                    ("page", "1"),
                ])
        })
        .await?;
        return Ok(payload
            .results
            .into_iter()
            .filter(|item| !item.adult.unwrap_or(false))
            .filter_map(|item| {
                let kind = if is_kdrama && item.original_language.as_deref() == Some("ko") {
                    "K-Drama"
                } else if tv {
                    "Show"
                } else {
                    "Movie"
                };
                tmdb_item_to_catalog(item, tv, kind)
            })
            .collect());
    }

    let mut params: Vec<(String, String)> = vec![
        ("api_key".into(), api_key.to_string()),
        ("include_adult".into(), "false".into()),
        ("sort_by".into(), "vote_average.desc".into()),
        ("vote_count.gte".into(), "40".into()),
        ("page".into(), "1".into()),
    ];
    if let Some(max_votes) = query.max_popularity.filter(|&v| v > 0) {
        params.push(("vote_count.lte".into(), max_votes.to_string()));
    }
    if let Some(min_rating) = query.min_rating.filter(|v| v.is_finite()) {
        params.push(("vote_average.gte".into(), format!("{min_rating:.1}")));
    }
    if let Some(lang) = query
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        params.push(("with_original_language".into(), lang.to_ascii_lowercase()));
    } else if is_kdrama {
        params.push(("with_original_language".into(), "ko".into()));
    }
    if let Some(genre) = query.genre.as_deref().and_then(|g| tmdb_genre_id(g, tv)) {
        params.push(("with_genres".into(), genre.to_string()));
    }
    let date_gte_key = if tv {
        "first_air_date.gte"
    } else {
        "primary_release_date.gte"
    };
    let date_lte_key = if tv {
        "first_air_date.lte"
    } else {
        "primary_release_date.lte"
    };
    if let Some(year_min) = query.year_min {
        params.push((date_gte_key.into(), format!("{year_min:04}-01-01")));
    }
    if let Some(year_max) = query.year_max {
        params.push((date_lte_key.into(), format!("{year_max:04}-12-31")));
    }

    let payload: TmdbListResponse = fetch_json(state, "TMDB", |client| {
        client
            .get(format!("https://api.themoviedb.org/3/discover/{endpoint}"))
            .query(&params)
    })
    .await?;

    Ok(payload
        .results
        .into_iter()
        .filter(|item| !item.adult.unwrap_or(false))
        .filter_map(|item| {
            let kind = if is_kdrama {
                "K-Drama"
            } else if tv {
                "Show"
            } else {
                "Movie"
            };
            tmdb_item_to_catalog(item, tv, kind)
        })
        .collect())
}

fn tmdb_item_to_catalog(item: TmdbListItem, tv: bool, entry_type: &str) -> Option<CatalogItem> {
    let title = item.title.or(item.name)?;
    let mut alt_titles = Vec::new();
    if let Some(orig) = item.original_title.or(item.original_name)
        && !orig.eq_ignore_ascii_case(&title)
    {
        alt_titles.push(orig);
    }
    let release_year = item
        .release_date
        .as_deref()
        .or(item.first_air_date.as_deref())
        .and_then(year_from_date)
        .and_then(|y| y.parse::<i32>().ok());
    let genres = item
        .genre_ids
        .unwrap_or_default()
        .into_iter()
        .filter_map(|id| tmdb_genre_name(id, tv).map(str::to_string))
        .collect();
    let (poster_url, original_poster_url) = match item.poster_path.as_deref() {
        Some(path) if path.starts_with('/') => (
            Some(format!("https://image.tmdb.org/t/p/w342{path}")),
            Some(format!("https://image.tmdb.org/t/p/original{path}")),
        ),
        _ => (None, None),
    };
    let endpoint = if tv { "tv" } else { "movie" };
    Some(CatalogItem {
        provider: if tv { "tmdb_tv" } else { "tmdb_movie" }.into(),
        external_id: item.id.to_string(),
        entry_type: entry_type.to_string(),
        title,
        alt_titles,
        overview: clean_overview(item.overview),
        poster_url,
        original_poster_url,
        release_year,
        genres,
        tags: item
            .original_language
            .filter(|l| l != "en")
            .map(|l| vec![format!("lang:{l}")])
            .unwrap_or_default(),
        vote_average: item.vote_average.filter(|v| v.is_finite() && *v > 0.0),
        vote_count: item.vote_count,
        popularity: item.popularity,
        source_url: format!("https://www.themoviedb.org/{endpoint}/{}", item.id),
        fetched_at: now_rfc3339(),
    })
}

fn tmdb_detail_to_catalog(item: TmdbDetailItem, tv: bool, entry_type: &str) -> CatalogItem {
    let title = item
        .title
        .or(item.name)
        .unwrap_or_else(|| format!("TMDB #{}", item.id));
    let mut alt_titles = Vec::new();
    if let Some(orig) = item.original_title.or(item.original_name)
        && !orig.eq_ignore_ascii_case(&title)
    {
        alt_titles.push(orig);
    }
    let release_year = item
        .release_date
        .as_deref()
        .or(item.first_air_date.as_deref())
        .and_then(year_from_date)
        .and_then(|y| y.parse::<i32>().ok());
    let genres = item
        .genres
        .unwrap_or_default()
        .into_iter()
        .map(|g| g.name)
        .collect();
    let (poster_url, original_poster_url) = match item.poster_path.as_deref() {
        Some(path) if path.starts_with('/') => (
            Some(format!("https://image.tmdb.org/t/p/w342{path}")),
            Some(format!("https://image.tmdb.org/t/p/original{path}")),
        ),
        _ => (None, None),
    };
    let endpoint = if tv { "tv" } else { "movie" };
    CatalogItem {
        provider: if tv { "tmdb_tv" } else { "tmdb_movie" }.into(),
        external_id: item.id.to_string(),
        entry_type: entry_type.to_string(),
        title,
        alt_titles,
        overview: clean_overview(item.overview),
        poster_url,
        original_poster_url,
        release_year,
        genres,
        tags: Vec::new(),
        vote_average: item.vote_average.filter(|v| v.is_finite() && *v > 0.0),
        vote_count: item.vote_count,
        popularity: item.popularity,
        source_url: format!("https://www.themoviedb.org/{endpoint}/{}", item.id),
        fetched_at: now_rfc3339(),
    }
}

fn tmdb_genre_name(id: u32, tv: bool) -> Option<&'static str> {
    if tv {
        match id {
            10759 => Some("Action & Adventure"),
            16 => Some("Animation"),
            35 => Some("Comedy"),
            80 => Some("Crime"),
            99 => Some("Documentary"),
            18 => Some("Drama"),
            10751 => Some("Family"),
            10762 => Some("Kids"),
            9648 => Some("Mystery"),
            10765 => Some("Sci-Fi & Fantasy"),
            10768 => Some("War & Politics"),
            37 => Some("Western"),
            _ => None,
        }
    } else {
        match id {
            28 => Some("Action"),
            12 => Some("Adventure"),
            16 => Some("Animation"),
            35 => Some("Comedy"),
            80 => Some("Crime"),
            99 => Some("Documentary"),
            18 => Some("Drama"),
            10751 => Some("Family"),
            14 => Some("Fantasy"),
            36 => Some("History"),
            27 => Some("Horror"),
            10402 => Some("Music"),
            9648 => Some("Mystery"),
            10749 => Some("Romance"),
            878 => Some("Sci-Fi"),
            53 => Some("Thriller"),
            10752 => Some("War"),
            37 => Some("Western"),
            _ => None,
        }
    }
}

fn tmdb_genre_id(name: &str, tv: bool) -> Option<u32> {
    let lower = name.trim().to_ascii_lowercase();
    if tv {
        match lower.as_str() {
            "action" | "adventure" | "action & adventure" => Some(10759),
            "animation" => Some(16),
            "comedy" => Some(35),
            "crime" => Some(80),
            "documentary" => Some(99),
            "drama" => Some(18),
            "family" => Some(10751),
            "mystery" => Some(9648),
            "sci-fi" | "science fiction" | "fantasy" | "sci-fi & fantasy" => Some(10765),
            "war" | "politics" => Some(10768),
            "western" => Some(37),
            _ => None,
        }
    } else {
        match lower.as_str() {
            "action" => Some(28),
            "adventure" => Some(12),
            "animation" => Some(16),
            "comedy" => Some(35),
            "crime" => Some(80),
            "documentary" => Some(99),
            "drama" => Some(18),
            "family" => Some(10751),
            "fantasy" => Some(14),
            "history" => Some(36),
            "horror" => Some(27),
            "music" => Some(10402),
            "mystery" => Some(9648),
            "romance" => Some(10749),
            "sci-fi" | "science fiction" => Some(878),
            "thriller" => Some(53),
            "war" => Some(10752),
            "western" => Some(37),
            _ => None,
        }
    }
}

// ── AniList ──────────────────────────────────────────────────────────────────

async fn resolve_anilist_seed(
    state: &CoverSearchState,
    seed: &SeedEntry,
) -> Result<Option<CatalogItem>, String> {
    let graphql = "\
query ($search: String) {
  Page(perPage: 6) {
    media(search: $search, type: ANIME, isAdult: false) {
      id
      title { romaji english }
      description(asHtml: false)
      coverImage { large extraLarge }
      startDate { year }
      genres
      tags { name rank isMediaSpoiler }
      averageScore
      popularity
      siteUrl
    }
  }
}";
    for query in search_query_candidates(seed) {
        let body = serde_json::json!({ "query": graphql, "variables": { "search": query } });
        let payload: AnilistPageResponse = fetch_json(state, "AniList", |client| {
            client.post("https://graphql.anilist.co").json(&body)
        })
        .await?;

        let wanted = normalize_core_title(&query);
        let mut media = payload.data.page.media;
        if media.is_empty() {
            continue;
        }
        let exact = media.iter().position(|m| {
            [&m.title.english, &m.title.romaji]
                .into_iter()
                .flatten()
                .any(|t| normalize_core_title(t) == wanted)
        });
        let best = match exact {
            Some(idx) => Some(media.swap_remove(idx)),
            None => media.into_iter().max_by_key(|m| m.popularity.unwrap_or(0)),
        };
        if let Some(catalog) = best.and_then(anilist_media_to_catalog) {
            return Ok(Some(catalog));
        }
    }
    Ok(None)
}

async fn fetch_anilist_neighbors(
    state: &CoverSearchState,
    seed_external_id: &str,
) -> Result<(Vec<CatalogItem>, Vec<RecommendationEdge>), String> {
    let id: i64 = seed_external_id
        .trim()
        .parse()
        .map_err(|_| "Invalid AniList seed ID.".to_string())?;
    let graphql = "\
query ($id: Int) {
  Media(id: $id, type: ANIME, isAdult: false) {
    id
    recommendations(perPage: 20, sort: RATING_DESC) {
      nodes {
        rating
        mediaRecommendation {
          id
          isAdult
          title { romaji english }
          description(asHtml: false)
          coverImage { large extraLarge }
          startDate { year }
          genres
          tags { name rank isMediaSpoiler }
          averageScore
          popularity
          siteUrl
        }
      }
    }
  }
}";
    let body = serde_json::json!({ "query": graphql, "variables": { "id": id } });
    let payload: AnilistRecsResponse = fetch_json(state, "AniList", |client| {
        client.post("https://graphql.anilist.co").json(&body)
    })
    .await?;

    let now = now_rfc3339();
    let mut catalog = Vec::new();
    let mut edges = Vec::new();
    let Some(media) = payload.data.media else {
        return Ok((catalog, edges));
    };
    let nodes = media
        .recommendations
        .map(|r| r.nodes)
        .unwrap_or_default();
    for node in nodes {
        let Some(rec) = node.media_recommendation else {
            continue;
        };
        if rec.is_adult.unwrap_or(false) {
            continue;
        }
        let rating = node.rating.unwrap_or(0);
        if rating < 0 {
            continue;
        }
        let Some(cat) = anilist_media_to_catalog(rec) else {
            continue;
        };
        if cat.external_id == seed_external_id {
            continue;
        }
        // Normalize community recommendation upvote counts into 0.45..1.15.
        let weight = (0.45 + ((rating as f64 + 1.0).ln() * 0.14)).min(1.15);
        edges.push(RecommendationEdge {
            provider: "anilist".into(),
            seed_external_id: seed_external_id.to_string(),
            target_external_id: cat.external_id.clone(),
            edge_kind: "recommendation".into(),
            weight,
            fetched_at: now.clone(),
        });
        catalog.push(cat);
    }
    Ok((catalog, edges))
}

async fn hydrate_anilist(
    state: &CoverSearchState,
    id: u64,
) -> Result<Option<CatalogItem>, String> {
    let graphql = "\
query ($id: Int) {
  Media(id: $id, type: ANIME, isAdult: false) {
    id
    isAdult
    title { romaji english }
    description(asHtml: false)
    coverImage { large extraLarge }
    startDate { year }
    genres
    tags { name rank isMediaSpoiler }
    averageScore
    popularity
    siteUrl
  }
}";
    let body = serde_json::json!({ "query": graphql, "variables": { "id": id } });
    let payload: AnilistSingleResponse = fetch_json(state, "AniList", |client| {
        client.post("https://graphql.anilist.co").json(&body)
    })
    .await?;
    Ok(payload
        .data
        .media
        .filter(|m| !m.is_adult.unwrap_or(false))
        .and_then(anilist_media_to_catalog))
}

fn normalize_anilist_genre(raw: &str) -> String {
    let trimmed = raw.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        "action" => "Action".into(),
        "adventure" => "Adventure".into(),
        "comedy" => "Comedy".into(),
        "drama" => "Drama".into(),
        "ecchi" => "Ecchi".into(),
        "fantasy" => "Fantasy".into(),
        "horror" => "Horror".into(),
        "mahou shoujo" | "magical girl" => "Mahou Shoujo".into(),
        "mecha" => "Mecha".into(),
        "music" => "Music".into(),
        "mystery" => "Mystery".into(),
        "psychological" | "psychological thriller" => "Psychological".into(),
        "romance" => "Romance".into(),
        "sci-fi" | "scifi" | "science fiction" => "Sci-Fi".into(),
        "slice of life" => "Slice of Life".into(),
        "sports" => "Sports".into(),
        "supernatural" => "Supernatural".into(),
        "thriller" => "Thriller".into(),
        _ => trimmed.to_string(),
    }
}

fn build_anilist_discover_vars(
    query: &CatalogDiscoverQuery,
    include_genre: bool,
    include_tag: bool,
    fallback_search: Option<&str>,
) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    let search = query
        .text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| fallback_search.map(str::trim).filter(|s| !s.is_empty()));
    if let Some(s) = search {
        map.insert("search".into(), serde_json::Value::String(s.to_string()));
    }
    if include_genre
        && let Some(g) = query.genre.as_deref().map(str::trim).filter(|s| !s.is_empty())
    {
        map.insert(
            "genre".into(),
            serde_json::Value::String(normalize_anilist_genre(g)),
        );
    }
    if include_tag
        && let Some(t) = query.tag.as_deref().map(str::trim).filter(|s| !s.is_empty())
    {
        map.insert("tag".into(), serde_json::Value::String(t.to_string()));
    }
    if let Some(y) = query.year_min.filter(|&y| (1900..=2100).contains(&y)) {
        // AniList FuzzyDateInt requires valid YYYYMMDD (0101, not 0000).
        map.insert("yearMin".into(), serde_json::json!(y * 10000 + 101));
    }
    if let Some(y) = query.year_max.filter(|&y| (1900..=2100).contains(&y)) {
        map.insert("yearMax".into(), serde_json::json!(y * 10000 + 1231));
    }
    if let Some(r) = query.min_rating.filter(|v| v.is_finite() && *v > 0.0) {
        let scaled = if r > 10.0 {
            r.round() as i32
        } else {
            (r * 10.0).round() as i32
        };
        map.insert("scoreMin".into(), serde_json::json!(scaled.clamp(1, 99)));
    }
    if let Some(p) = query.max_popularity.filter(|&p| p > 0) {
        map.insert("popMax".into(), serde_json::json!(p));
    }
    serde_json::Value::Object(map)
}

async fn run_anilist_discover(
    state: &CoverSearchState,
    vars: serde_json::Value,
) -> Result<Vec<CatalogItem>, String> {
    let graphql = "\
query ($search: String, $genre: String, $tag: String, $yearMin: FuzzyDateInt, $yearMax: FuzzyDateInt, $scoreMin: Int, $popMax: Int) {
  Page(perPage: 20) {
    media(
      type: ANIME,
      isAdult: false,
      search: $search,
      genre: $genre,
      tag: $tag,
      startDate_greater: $yearMin,
      startDate_lesser: $yearMax,
      averageScore_greater: $scoreMin,
      popularity_lesser: $popMax,
      sort: [SCORE_DESC, POPULARITY_DESC]
    ) {
      id
      isAdult
      title { romaji english }
      description(asHtml: false)
      coverImage { large extraLarge }
      startDate { year }
      genres
      tags { name rank isMediaSpoiler }
      averageScore
      popularity
      siteUrl
    }
  }
}";
    let body = serde_json::json!({ "query": graphql, "variables": vars });
    let payload: AnilistPageResponse = fetch_json(state, "AniList", |client| {
        client.post("https://graphql.anilist.co").json(&body)
    })
    .await?;
    Ok(payload
        .data
        .page
        .media
        .into_iter()
        .filter(|m| !m.is_adult.unwrap_or(false))
        .filter_map(anilist_media_to_catalog)
        .collect())
}

async fn discover_anilist(
    state: &CoverSearchState,
    query: &CatalogDiscoverQuery,
) -> Result<Vec<CatalogItem>, String> {
    let has_tag = query
        .tag
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());
    let has_genre = query
        .genre
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());

    let primary_vars = build_anilist_discover_vars(query, true, true, None);
    match run_anilist_discover(state, primary_vars).await {
        Ok(items) => Ok(items),
        Err(first_err) => {
            // AniList rejects non-canonical tag or genre names with HTTP 400.
            // Relax tag first, then genre, so callers get real candidates instead of 400s.
            if has_tag {
                let no_tag_vars = build_anilist_discover_vars(query, true, false, None);
                if let Ok(items) = run_anilist_discover(state, no_tag_vars).await {
                    return Ok(items);
                }
            }
            if has_genre {
                let fallback_search = query.tag.as_deref().or(query.genre.as_deref());
                let relaxed_vars =
                    build_anilist_discover_vars(query, false, false, fallback_search);
                if let Ok(items) = run_anilist_discover(state, relaxed_vars).await {
                    return Ok(items);
                }
            }
            Err(first_err)
        }
    }
}

fn anilist_media_to_catalog(media: AnilistMediaItem) -> Option<CatalogItem> {
    let title = media
        .title
        .english
        .clone()
        .or_else(|| media.title.romaji.clone())?;
    let mut alt_titles = Vec::new();
    if let Some(romaji) = media.title.romaji
        && !romaji.eq_ignore_ascii_case(&title)
    {
        alt_titles.push(romaji);
    }
    let tags = media
        .tags
        .unwrap_or_default()
        .into_iter()
        .filter(|t| !t.is_media_spoiler.unwrap_or(false) && t.rank.unwrap_or(0) >= 60)
        .take(8)
        .map(|t| t.name)
        .collect();
    let poster_url = media
        .cover_image
        .as_ref()
        .and_then(|c| c.large.clone().or_else(|| c.extra_large.clone()));
    let original_poster_url = media
        .cover_image
        .as_ref()
        .and_then(|c| c.extra_large.clone().or_else(|| c.large.clone()));
    let site_url = media
        .site_url
        .filter(|u| u.starts_with("https://anilist.co/"))
        .unwrap_or_else(|| format!("https://anilist.co/anime/{}", media.id));
    Some(CatalogItem {
        provider: "anilist".into(),
        external_id: media.id.to_string(),
        entry_type: "Anime".into(),
        title,
        alt_titles,
        overview: clean_overview(media.description),
        poster_url,
        original_poster_url,
        release_year: media.start_date.and_then(|d| d.year).map(|y| y as i32),
        genres: media.genres.unwrap_or_default(),
        tags,
        vote_average: media
            .average_score
            .filter(|&s| s > 0)
            .map(|s| (s as f64) / 10.0),
        vote_count: media.popularity,
        popularity: media.popularity.map(|p| p as f64),
        source_url: site_url,
        fetched_at: now_rfc3339(),
    })
}

// ── IGDB ─────────────────────────────────────────────────────────────────────

async fn resolve_igdb_seed(
    state: &CoverSearchState,
    client_id: &str,
    client_secret: &str,
    seed: &SeedEntry,
) -> Result<Option<CatalogItem>, String> {
    for query in search_query_candidates(seed) {
        let body = format!(
            "search \"{}\"; fields id,name,slug,summary,first_release_date,total_rating,total_rating_count,cover.image_id,genres.name,themes.name; limit 6;",
            igdb_search_term(&query)
        );
        let games: Vec<IgdbDiscoverGame> =
            igdb_query_raw(state, client_id, client_secret, &body).await?;
        if games.is_empty() {
            continue;
        }
        let wanted = normalize_core_title(&query);
        let best = games.into_iter().max_by(|a, b| {
            let score_of = |g: &IgdbDiscoverGame| -> f64 {
                let exact = g
                    .name
                    .as_deref()
                    .is_some_and(|n| normalize_core_title(n) == wanted);
                let votes = (g.total_rating_count.unwrap_or(0) as f64 + 1.0).ln();
                (if exact { 100.0 } else { 0.0 }) + votes
            };
            score_of(a).total_cmp(&score_of(b))
        });
        if let Some(catalog) = best.and_then(igdb_game_to_catalog) {
            return Ok(Some(catalog));
        }
    }
    Ok(None)
}

async fn fetch_igdb_neighbors(
    state: &CoverSearchState,
    client_id: &str,
    client_secret: &str,
    seed_external_id: &str,
) -> Result<(Vec<CatalogItem>, Vec<RecommendationEdge>), String> {
    let id: u64 = seed_external_id
        .trim()
        .parse()
        .map_err(|_| "Invalid IGDB game ID.".to_string())?;
    let body = format!(
        "where id = {id}; fields id,similar_games.id,similar_games.name,similar_games.slug,similar_games.summary,similar_games.first_release_date,similar_games.total_rating,similar_games.total_rating_count,similar_games.cover.image_id,similar_games.genres.name,similar_games.themes.name; limit 1;"
    );
    let games: Vec<IgdbSeedWithSimilar> =
        igdb_query_raw(state, client_id, client_secret, &body).await?;
    let now = now_rfc3339();
    let mut catalog = Vec::new();
    let mut edges = Vec::new();
    let Some(seed_game) = games.into_iter().next() else {
        return Ok((catalog, edges));
    };
    for (idx, similar) in seed_game
        .similar_games
        .unwrap_or_default()
        .into_iter()
        .take(20)
        .enumerate()
    {
        let Some(cat) = igdb_game_to_catalog(similar) else {
            continue;
        };
        if cat.external_id == seed_external_id {
            continue;
        }
        let weight = (0.95 - (idx as f64 * 0.02)).max(0.45);
        edges.push(RecommendationEdge {
            provider: "igdb".into(),
            seed_external_id: seed_external_id.to_string(),
            target_external_id: cat.external_id.clone(),
            edge_kind: "similar".into(),
            weight,
            fetched_at: now.clone(),
        });
        catalog.push(cat);
    }
    Ok((catalog, edges))
}

async fn discover_igdb(
    state: &CoverSearchState,
    client_id: &str,
    client_secret: &str,
    query: &CatalogDiscoverQuery,
) -> Result<Vec<CatalogItem>, String> {
    let mut clauses: Vec<String> = vec!["cover != null".into()];
    if let Some(min_r) = query.min_rating {
        clauses.push(format!("total_rating >= {}", (min_r * 10.0).round() as i32));
    }
    if let Some(max_p) = query.max_popularity.filter(|&p| p > 0) {
        clauses.push(format!("total_rating_count <= {max_p}"));
        clauses.push("total_rating_count >= 5".into());
    }
    if let Some(year_min) = query.year_min
        && let Some(ts) = year_start_timestamp(year_min)
    {
        clauses.push(format!("first_release_date >= {ts}"));
    }
    if let Some(year_max) = query.year_max
        && let Some(ts) = year_end_timestamp(year_max)
    {
        clauses.push(format!("first_release_date <= {ts}"));
    }

    let body = if let Some(text) = query.text.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        format!(
            "search \"{}\"; fields id,name,slug,summary,first_release_date,total_rating,total_rating_count,cover.image_id,genres.name,themes.name; limit 20;",
            igdb_search_term(text)
        )
    } else {
        if let Some(genre) = query.genre.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            clauses.push(format!("genres.name ~ *\"{}\"*", igdb_search_term(genre)));
        }
        if let Some(tag) = query.tag.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            clauses.push(format!("themes.name ~ *\"{}\"*", igdb_search_term(tag)));
        }
        format!(
            "where {}; sort total_rating desc; fields id,name,slug,summary,first_release_date,total_rating,total_rating_count,cover.image_id,genres.name,themes.name; limit 20;",
            clauses.join(" & ")
        )
    };
    let games: Vec<IgdbDiscoverGame> = igdb_query_raw(state, client_id, client_secret, &body).await?;
    Ok(games.into_iter().filter_map(igdb_game_to_catalog).collect())
}

fn igdb_game_to_catalog(game: IgdbDiscoverGame) -> Option<CatalogItem> {
    let title = game.name?;
    let (poster_url, original_poster_url) = match game.cover.and_then(|c| c.image_id) {
        Some(image_id) if !image_id.is_empty() => (
            Some(format!(
                "https://images.igdb.com/igdb/image/upload/t_cover_big/{image_id}.jpg"
            )),
            Some(format!(
                "https://images.igdb.com/igdb/image/upload/t_720p/{image_id}.jpg"
            )),
        ),
        _ => (None, None),
    };
    let slug = game
        .slug
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| game.id.to_string());
    let genres = game
        .genres
        .unwrap_or_default()
        .into_iter()
        .map(|g| g.name)
        .collect();
    let tags = game
        .themes
        .unwrap_or_default()
        .into_iter()
        .map(|t| t.name)
        .collect();
    Some(CatalogItem {
        provider: "igdb".into(),
        external_id: game.id.to_string(),
        entry_type: "Game".into(),
        title,
        alt_titles: Vec::new(),
        overview: clean_overview(game.summary),
        poster_url,
        original_poster_url,
        release_year: game
            .first_release_date
            .and_then(igdb_year)
            .and_then(|y| y.parse::<i32>().ok()),
        genres,
        tags,
        vote_average: game
            .total_rating
            .filter(|v| v.is_finite() && *v > 0.0)
            .map(|v| (v / 10.0 * 10.0).round() / 10.0),
        vote_count: game.total_rating_count,
        popularity: game.total_rating_count.map(|c| c as f64),
        source_url: format!("https://www.igdb.com/games/{slug}"),
        fetched_at: now_rfc3339(),
    })
}

fn year_start_timestamp(year: i32) -> Option<i64> {
    chrono::NaiveDate::from_ymd_opt(year, 1, 1)
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc().timestamp())
}

fn year_end_timestamp(year: i32) -> Option<i64> {
    chrono::NaiveDate::from_ymd_opt(year, 12, 31)
        .and_then(|d| d.and_hms_opt(23, 59, 59))
        .map(|dt| dt.and_utc().timestamp())
}

// ── RAWG ─────────────────────────────────────────────────────────────────────

async fn resolve_rawg_seed(
    state: &CoverSearchState,
    api_key: &str,
    seed: &SeedEntry,
) -> Result<Option<CatalogItem>, String> {
    for query in search_query_candidates(seed) {
        let payload: RawgListResponse = fetch_json(state, "RAWG", |client| {
            client.get("https://api.rawg.io/api/games").query(&[
                ("search", query.as_str()),
                ("page_size", "5"),
                ("key", api_key),
            ])
        })
        .await?;
        let wanted = normalize_core_title(&query);
        let mut games = payload.results;
        if games.is_empty() {
            continue;
        }
        let exact = games
            .iter()
            .position(|g| normalize_core_title(&g.name) == wanted);
        let best = match exact {
            Some(idx) => Some(games.swap_remove(idx)),
            None => games.into_iter().next(),
        };
        if let Some(game) = best {
            return Ok(Some(rawg_game_to_catalog(game)));
        }
    }
    Ok(None)
}

async fn fetch_rawg_neighbors(
    state: &CoverSearchState,
    api_key: &str,
    seed_external_id: &str,
) -> Result<(Vec<CatalogItem>, Vec<RecommendationEdge>), String> {
    let id: u64 = seed_external_id
        .trim()
        .parse()
        .map_err(|_| "Invalid RAWG game ID.".to_string())?;
    let detail: RawgDiscoverGame = fetch_json(state, "RAWG", |client| {
        client
            .get(format!("https://api.rawg.io/api/games/{id}"))
            .query(&[("key", api_key)])
    })
    .await?;

    let tag_slugs: Vec<String> = detail
        .tags
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t.language.as_deref().unwrap_or("eng") == "eng")
        .take(3)
        .map(|t| t.slug)
        .collect();
    let genre_slugs: Vec<String> = detail
        .genres
        .unwrap_or_default()
        .into_iter()
        .take(2)
        .map(|g| g.slug)
        .collect();

    let mut params: Vec<(String, String)> = vec![
        ("key".into(), api_key.to_string()),
        ("ordering".into(), "-rating".into()),
        ("page_size".into(), "20".into()),
    ];
    if !tag_slugs.is_empty() {
        params.push(("tags".into(), tag_slugs.join(",")));
    }
    if !genre_slugs.is_empty() {
        params.push(("genres".into(), genre_slugs.join(",")));
    }

    let list: RawgListResponse = fetch_json(state, "RAWG", |client| {
        client.get("https://api.rawg.io/api/games").query(&params)
    })
    .await?;

    let now = now_rfc3339();
    let mut catalog = Vec::new();
    let mut edges = Vec::new();
    for (idx, game) in list.results.into_iter().enumerate() {
        let cat = rawg_game_to_catalog(game);
        if cat.external_id == seed_external_id {
            continue;
        }
        let weight = (0.85 - (idx as f64 * 0.025)).max(0.35);
        edges.push(RecommendationEdge {
            provider: "rawg".into(),
            seed_external_id: seed_external_id.to_string(),
            target_external_id: cat.external_id.clone(),
            edge_kind: "tag_discover".into(),
            weight,
            fetched_at: now.clone(),
        });
        catalog.push(cat);
    }
    Ok((catalog, edges))
}

async fn discover_rawg(
    state: &CoverSearchState,
    api_key: &str,
    query: &CatalogDiscoverQuery,
) -> Result<Vec<CatalogItem>, String> {
    let mut params: Vec<(String, String)> = vec![
        ("key".into(), api_key.to_string()),
        ("page_size".into(), "20".into()),
        ("ordering".into(), "-rating".into()),
    ];
    if let Some(text) = query.text.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        params.push(("search".into(), text.to_string()));
    }
    if let Some(genre) = query.genre.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        params.push(("genres".into(), genre.to_ascii_lowercase().replace(' ', "-")));
    }
    if let Some(tag) = query.tag.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        params.push(("tags".into(), tag.to_ascii_lowercase().replace(' ', "-")));
    }
    if query.year_min.is_some() || query.year_max.is_some() {
        let start = query.year_min.unwrap_or(1980);
        let end = query.year_max.unwrap_or(2030);
        params.push(("dates".into(), format!("{start:04}-01-01,{end:04}-12-31")));
    }
    let list: RawgListResponse = fetch_json(state, "RAWG", |client| {
        client.get("https://api.rawg.io/api/games").query(&params)
    })
    .await?;
    Ok(list
        .results
        .into_iter()
        .map(rawg_game_to_catalog)
        .collect())
}

fn rawg_game_to_catalog(game: RawgDiscoverGame) -> CatalogItem {
    let slug = game
        .slug
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| game.id.to_string());
    let genres = game
        .genres
        .unwrap_or_default()
        .into_iter()
        .map(|g| g.name)
        .collect();
    let tags = game
        .tags
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t.language.as_deref().unwrap_or("eng") == "eng")
        .take(8)
        .map(|t| t.name)
        .collect();
    CatalogItem {
        provider: "rawg".into(),
        external_id: game.id.to_string(),
        entry_type: "Game".into(),
        title: game.name,
        alt_titles: Vec::new(),
        overview: clean_overview(game.description_raw),
        poster_url: game.background_image.clone(),
        original_poster_url: game.background_image,
        release_year: game
            .released
            .as_deref()
            .and_then(year_from_date)
            .and_then(|y| y.parse::<i32>().ok()),
        genres,
        tags,
        vote_average: game
            .rating
            .filter(|r| r.is_finite() && *r > 0.0)
            .map(|r| (r * 2.0 * 10.0).round() / 10.0),
        vote_count: game.ratings_count,
        popularity: game.ratings_count.map(|c| c as f64),
        source_url: format!("https://rawg.io/games/{slug}"),
        fetched_at: now_rfc3339(),
    }
}

// ── Deserialization DTOs ─────────────────────────────────────────────────────

#[derive(Deserialize)]
struct TmdbListResponse {
    #[serde(default)]
    results: Vec<TmdbListItem>,
}

#[derive(Deserialize)]
struct TmdbListItem {
    id: u64,
    #[serde(default)]
    adult: Option<bool>,
    title: Option<String>,
    name: Option<String>,
    original_title: Option<String>,
    original_name: Option<String>,
    original_language: Option<String>,
    poster_path: Option<String>,
    release_date: Option<String>,
    first_air_date: Option<String>,
    overview: Option<String>,
    genre_ids: Option<Vec<u32>>,
    vote_average: Option<f64>,
    vote_count: Option<i64>,
    popularity: Option<f64>,
}

#[derive(Deserialize)]
struct TmdbNamed {
    name: String,
}

#[derive(Deserialize)]
struct TmdbDetailItem {
    id: u64,
    title: Option<String>,
    name: Option<String>,
    original_title: Option<String>,
    original_name: Option<String>,
    poster_path: Option<String>,
    release_date: Option<String>,
    first_air_date: Option<String>,
    overview: Option<String>,
    genres: Option<Vec<TmdbNamed>>,
    vote_average: Option<f64>,
    vote_count: Option<i64>,
    popularity: Option<f64>,
}

#[derive(Deserialize)]
struct AnilistPageResponse {
    data: AnilistPageData,
}

#[derive(Deserialize)]
struct AnilistPageData {
    #[serde(rename = "Page")]
    page: AnilistMediaPage,
}

#[derive(Deserialize)]
struct AnilistMediaPage {
    #[serde(default)]
    media: Vec<AnilistMediaItem>,
}

#[derive(Deserialize)]
struct AnilistSingleResponse {
    data: AnilistSingleData,
}

#[derive(Deserialize)]
struct AnilistSingleData {
    #[serde(rename = "Media")]
    media: Option<AnilistMediaItem>,
}

#[derive(Deserialize)]
struct AnilistRecsResponse {
    data: AnilistRecsData,
}

#[derive(Deserialize)]
struct AnilistRecsData {
    #[serde(rename = "Media")]
    media: Option<AnilistMediaWithRecs>,
}

#[derive(Deserialize)]
struct AnilistMediaWithRecs {
    recommendations: Option<AnilistRecConnection>,
}

#[derive(Deserialize)]
struct AnilistRecConnection {
    #[serde(default)]
    nodes: Vec<AnilistRecNode>,
}

#[derive(Deserialize)]
struct AnilistRecNode {
    rating: Option<i64>,
    #[serde(rename = "mediaRecommendation")]
    media_recommendation: Option<AnilistMediaItem>,
}

#[derive(Deserialize)]
struct AnilistMediaItem {
    id: u64,
    #[serde(rename = "isAdult", default)]
    is_adult: Option<bool>,
    title: AnilistTitleObj,
    #[serde(default)]
    description: Option<String>,
    #[serde(rename = "coverImage", default)]
    cover_image: Option<AnilistCoverObj>,
    #[serde(rename = "startDate", default)]
    start_date: Option<AnilistDateObj>,
    #[serde(default)]
    genres: Option<Vec<String>>,
    #[serde(default)]
    tags: Option<Vec<AnilistTagObj>>,
    #[serde(rename = "averageScore", default)]
    average_score: Option<i64>,
    #[serde(default)]
    popularity: Option<i64>,
    #[serde(rename = "siteUrl", default)]
    site_url: Option<String>,
}

#[derive(Deserialize)]
struct AnilistTitleObj {
    romaji: Option<String>,
    english: Option<String>,
}

#[derive(Deserialize)]
struct AnilistCoverObj {
    large: Option<String>,
    #[serde(rename = "extraLarge")]
    extra_large: Option<String>,
}

#[derive(Deserialize)]
struct AnilistDateObj {
    year: Option<i64>,
}

#[derive(Deserialize)]
struct AnilistTagObj {
    name: String,
    rank: Option<i64>,
    #[serde(rename = "isMediaSpoiler")]
    is_media_spoiler: Option<bool>,
}

#[derive(Deserialize)]
struct IgdbNamed {
    name: String,
}

#[derive(Deserialize)]
struct IgdbCoverObj {
    image_id: Option<String>,
}

#[derive(Deserialize)]
struct IgdbDiscoverGame {
    id: u64,
    name: Option<String>,
    slug: Option<String>,
    summary: Option<String>,
    first_release_date: Option<i64>,
    total_rating: Option<f64>,
    total_rating_count: Option<i64>,
    cover: Option<IgdbCoverObj>,
    genres: Option<Vec<IgdbNamed>>,
    themes: Option<Vec<IgdbNamed>>,
}

#[derive(Deserialize)]
struct IgdbSeedWithSimilar {
    similar_games: Option<Vec<IgdbDiscoverGame>>,
}

#[derive(Deserialize)]
struct RawgListResponse {
    #[serde(default)]
    results: Vec<RawgDiscoverGame>,
}

#[derive(Deserialize)]
struct RawgSlugNamed {
    name: String,
    slug: String,
    #[serde(default)]
    language: Option<String>,
}

#[derive(Deserialize)]
struct RawgDiscoverGame {
    id: u64,
    name: String,
    slug: Option<String>,
    background_image: Option<String>,
    released: Option<String>,
    rating: Option<f64>,
    ratings_count: Option<i64>,
    #[serde(default)]
    description_raw: Option<String>,
    genres: Option<Vec<RawgSlugNamed>>,
    tags: Option<Vec<RawgSlugNamed>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(title: &str) -> SeedEntry {
        SeedEntry {
            id: 1,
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
        }
    }

    #[test]
    fn generates_cleaned_and_fallback_search_queries() {
        assert_eq!(search_query_candidates(&seed("Severance: S1")), vec!["Severance"]);
        assert_eq!(
            search_query_candidates(&seed("Star Wars: Andor: S1")),
            vec!["Star Wars: Andor", "Andor"]
        );
        assert_eq!(
            search_query_candidates(&seed("Persona 3 - Reload")),
            vec!["Persona 3 - Reload", "Persona 3 Reload"]
        );
        assert_eq!(
            search_query_candidates(&seed("The Perfect Neighbour")),
            vec!["The Perfect Neighbour", "The Perfect Neighbor"]
        );
    }

    #[test]
    fn builds_valid_anilist_fuzzy_dates_and_genres() {
        let query = CatalogDiscoverQuery {
            entry_type: "Anime".into(),
            genre: Some("science fiction".into()),
            tag: Some("Time Loop".into()),
            year_min: Some(2015),
            year_max: Some(2024),
            min_rating: Some(7.8),
            max_popularity: Some(50_000),
            ..Default::default()
        };
        let vars = build_anilist_discover_vars(&query, true, true, None);
        assert_eq!(vars["genre"], "Sci-Fi");
        assert_eq!(vars["tag"], "Time Loop");
        assert_eq!(vars["yearMin"], 20150101);
        assert_eq!(vars["yearMax"], 20241231);
        assert_eq!(vars["scoreMin"], 78);
        assert_eq!(vars["popMax"], 50_000);
        assert!(vars.get("search").is_none());

        let no_tag = build_anilist_discover_vars(&query, true, false, None);
        assert!(no_tag.get("tag").is_none());
        assert_eq!(no_tag["genre"], "Sci-Fi");
    }
}
