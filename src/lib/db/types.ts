// Interfaces matching the original Python `database.py` schema
export interface MediaEntry {
  id: number;
  name: string;
  genre: string | null;
  completion_date: string | null;
  review_score: number | null;
  description: string | null;
  notes: string | null;
  year_completed: number | null;
  is_rewatch: number; // SQLite stores booleans as 0/1
  own_local_copy: number;
  has_subtitles: number;
  is_platinum: number;
  is_completed: number;
  is_early_access: number;
  early_access_version: string | null;
  is_expansion: number;
  parent_entry_id: number | null;
  /** Display-only: parent's name, filled by summary read projections. Not a column. */
  parent_name?: string | null;
  /** Display-only: count of expansions linked to this entry. Not a column. */
  expansion_count?: number;
  image_url: string | null;
  entry_type: string | null;
  platform: string | null;
  author: string | null;
  artist: string | null;
  director: string | null;
  actress: string | null;
  update_version: string | null;
  franchise: string | null;
  series: string | null;
  /** Poster framing JSON (`lib/cover-framing.ts`); null renders centred. */
  cover_framing: string | null;
}

/** Full row used by edit/detail surfaces. */
export type EntryDetail = MediaEntry;

/**
 * Lightweight row for cards and lists. Large free-form text fields are loaded
 * only when a detail/edit surface asks for them.
 */
export type EntryCardSummary = Omit<MediaEntry, 'description' | 'notes'>;

/**
 * Projection consumed by the in-memory Stats pipeline. Stats deliberately
 * keeps all filtering/brush derivation client-side, but does not need prose or
 * version-note fields from SQLite.
 */
export type StatsEntry = Omit<
  MediaEntry,
  'description' | 'notes' | 'early_access_version' | 'update_version' | 'cover_framing'
>;

/**
 * Keyset position for paged search: the (completion_date, id) sort key of the
 * last row a page served. Pass it back to searchEntriesPaged for the next page.
 */
export interface SearchPageCursor {
  completionDate: string | null;
  id: number;
}

/** One page of query results. Search pages are capped at 100 rows. */
export interface PagedResult<T> {
  items: T[];
  pageSize: number;
  /** Matched-row count; only the first page runs the COUNT, later pages carry it. */
  total: number | null;
  hasMore: boolean;
  /** Sort key of the final row in this page; null when the page is empty. */
  nextCursor: SearchPageCursor | null;
}

export interface BacklogItem {
  id: number;
  name: string;
  entry_type: string;
  genre: string | null;
  image_url: string | null;
  status: 'planning' | 'in_progress' | 'unreleased';
  added_date: string;
  sort_order: number;
  release_date: string | null;
  // Date the item most recently entered In Progress (schema v5). Optional
  // because items in progress before v5 have no recorded start, and the
  // column is cleared whenever the item leaves In Progress.
  in_progress_since?: string | null;
}

// A single snapshot of a profile's average rating at a point in time.
// Captured on entry mutation (source='mutation') for tracked profiles, or
// backfilled (source='backfill') when tracking is first enabled.
export interface AvgHistoryPoint {
  captured_at: string;
  average_score: number;
  rated_count: number;
  total_count: number;
  source: string;
}

export interface EntrySearchFilters {
  query?: string;
  entryTypes: string[];
  platforms: string[];
  actresses: string[];
  directors: string[];
  authors: string[];
  franchises: string[];
  series: string[];
  /** Optional inclusive score bounds (0–10). Entries with no score are never matched. */
  scoreMin?: number;
  scoreMax?: number;
  /** Years completed; matches any listed year. */
  years?: number[];
  /** Only logs marked as a replay (`is_rewatch`). */
  replaysOnly?: boolean;
}

/** One value a search's matches share, with the newest matching cover for its chip. */
export interface SearchFacet {
  value: string;
  count: number;
  /** Cover of the most recently completed match with this value; null when none has art. */
  image: string | null;
}

/**
 * What a query's matches break down into, for Search's picture chips. Counted
 * over the query alone (never the chips themselves), so the row holds still
 * while chips are toggled.
 */
export interface SearchFacets {
  total: number;
  entryTypes: SearchFacet[];
  platforms: SearchFacet[];
  years: SearchFacet[];
  franchises: SearchFacet[];
  series: SearchFacet[];
  authors: SearchFacet[];
  directors: SearchFacet[];
  actresses: SearchFacet[];
  /** Matches logged as a replay; null when there are none. */
  replays: SearchFacet | null;
}

export interface SearchFilterOptions {
  platforms: string[];
  actresses: string[];
  directors: string[];
  authors: string[];
  franchises: string[];
  series: string[];
}

/**
 * Random Pick filters. Chip filters are tri-state: a value sits in at most one
 * of the include/exclude arrays for its field. Includes match any listed value;
 * excludes drop every listed value; fields combine with AND.
 */
export interface RandomPickFilters {
  entryTypes: string[];
  excludedEntryTypes: string[];
  /** Inclusive score bounds (0–10); null means no rating filter. */
  scoreRange: { min: number; max: number } | null;
  yearMode: "any" | "exact" | "range";
  yearExact: number | null;
  yearFrom: number | null;
  yearTo: number | null;
  localCopy: "any" | "yes" | "no";
  rewatchStatus: "any" | "never" | "has";
  duplicates: "any" | "yes" | "no";
  genres: string[];
  excludedGenres: string[];
  platforms: string[];
  excludedPlatforms: string[];
  franchises: string[];
  excludedFranchises: string[];
  series: string[];
  excludedSeries: string[];
  /** Carried over from Search via "Use search filters"; no chip section of their own. */
  actresses: string[];
  directors: string[];
  authors: string[];
}

/** One cover on Random Pick's wall; the full row is fetched only for the pick. */
export type RandomPickWallItem = Pick<MediaEntry, 'id' | 'name' | 'image_url' | 'entry_type' | 'completion_date'>;

export interface RandomPickFilterOptions {
  genres: string[];
  platforms: string[];
  franchises: string[];
  series: string[];
  years: number[];
  entryTypes: string[];
}

export interface AutocompleteOptions {
  platforms: string[];
  franchises: string[];
  series: string[];
  authors: string[];
  artists: string[];
  directors: string[];
  actresses: string[];
  genres: string[];
}
