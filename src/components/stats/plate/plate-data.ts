import type { StatsEntry } from "../../../lib/db";
import {
  buildFullStatsFromDataset,
  createStatsDataset,
  delimitedFieldValues,
  selectTimelineSeriesFromEntries,
  type FullStats,
  type StatsListId,
  type StatsListRequirement,
  type TimelineBucket,
} from "../../../lib/stats-logic";

// An inclusive calendar range, both bounds stored as "YYYY-MM-DD" so they compare
// lexicographically against StatsEntry.completion_date without any Date parsing.
export interface StatsRange {
  from: string;
  to: string;
}

export interface PlateData {
  stats: FullStats;
  timeline: TimelineBucket[];
  granularity: "month" | "year";
  /** Entries inside the active range — what every panel and figure is derived from. */
  rangedEntries: StatsEntry[];
  /** True distinct genre count, uncapped by the 25-item display list. */
  genreCount: number;
}

export interface PlateComparison {
  year: string;
  stats: FullStats;
  timeline: TimelineBucket[];
}

/** Serializable worker result. Entry rows stay in the worker/main caches. */
export interface PlateAggregateData {
  stats: FullStats;
  timeline: TimelineBucket[];
  granularity: "month" | "year";
  rangedEntryIds: number[];
  genreCount: number;
}

export interface PlateSelectionResult {
  plate: PlateAggregateData;
  comparison: PlateComparison | null;
}

export function isAllTime(activeYear: string): boolean {
  return activeYear === "All Time";
}

export function getGranularity(activeYear: string): "month" | "year" {
  return isAllTime(activeYear) ? "year" : "month";
}

export function filterEntriesByRange(entries: StatsEntry[], range: StatsRange | null): StatsEntry[] {
  if (!range) {
    return entries;
  }

  return entries.filter((entry) => {
    const date = entry.completion_date;
    // Undated entries cannot belong to a range; they only appear in the unbrushed view.
    return typeof date === "string" && date >= range.from && date <= range.to;
  });
}

/**
 * Type filtering happens in memory rather than in SQL so the toolbar can show a
 * live count on every chip — including the types you have switched off — and so
 * toggling a type never costs a query.
 */
export function filterEntriesByTypes(entries: StatsEntry[], selectedTypes: string[]): StatsEntry[] {
  if (selectedTypes.length === 0) {
    return [];
  }

  const allowed = new Set(selectedTypes);
  return entries.filter((entry) => typeof entry.entry_type === "string" && allowed.has(entry.entry_type));
}

/**
 * selectGenres caps its list at 25 for display, so the headline genre count has
 * to be counted separately or it silently plateaus at 25. Reads the memoized
 * per-row genre splits, so a brush frame only merges cached arrays.
 */
export function countDistinctGenres(entries: StatsEntry[]): number {
  const genres = new Set<string>();

  for (const entry of entries) {
    for (const genre of delimitedFieldValues(entry, "genre")) {
      genres.add(genre);
    }
  }

  return genres.size;
}

export function countEntriesByType(entries: StatsEntry[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const entry of entries) {
    const type = entry.entry_type;
    if (!type) {
      continue;
    }

    counts.set(type, (counts.get(type) ?? 0) + 1);
  }

  return counts;
}

/**
 * The plate's layout is fixed, so the lists it reads are too. Every list
 * outside this set (most replayed, average by type) comes back empty — a range
 * click never pays for a list nothing on screen shows.
 */
export const PLATE_REQUIRED_LISTS: StatsListRequirement = new Set([
  "ratings",
  "genres",
  "platforms",
  "franchises",
  "series",
  "studios",
  "authors",
  "actresses",
  "mediaTypeBreakdown",
  "multiLogDays",
  "dailyCompletions",
] as const);

/**
 * The comparison year only feeds headline figures (total, average) and its own
 * timeline, so it derives no lists at all.
 */
const COMPARISON_REQUIRED_LISTS: StatsListRequirement = new Set<StatsListId>();

/**
 * Everything the plate renders, derived in memory from one already-fetched row
 * set. Picking a month re-runs this and nothing else — there is no query behind it.
 */
export function derivePlateData(
  entries: StatsEntry[],
  activeYear: string,
  range: StatsRange | null,
  requiredLists?: StatsListRequirement
): PlateData {
  const granularity = getGranularity(activeYear);
  const rangedEntries = filterEntriesByRange(entries, range);

  return {
    stats: buildFullStatsFromDataset(createStatsDataset(rangedEntries), requiredLists),
    // The charts always show the whole period, so a clicked month narrows the
    // tiles without the axis it was picked from changing under the pointer.
    // The timeline reads only the row array, so it skips the dataset build.
    timeline: selectTimelineSeriesFromEntries(entries, granularity),
    granularity,
    rangedEntries,
    genreCount: countDistinctGenres(rangedEntries),
  };
}

export function derivePlateAggregateData(
  entries: StatsEntry[],
  activeYear: string,
  range: StatsRange | null,
  requiredLists?: StatsListRequirement,
): PlateAggregateData {
  const data = derivePlateData(entries, activeYear, range, requiredLists);
  return {
    stats: data.stats,
    timeline: data.timeline,
    granularity: data.granularity,
    rangedEntryIds: data.rangedEntries.map((entry) => entry.id),
    genreCount: data.genreCount,
  };
}

/**
 * Shifts an active range onto the comparison year so "Jul–Sep vs last year"
 * compares the same months rather than the same absolute dates.
 */
export function projectRangeOntoYear(range: StatsRange | null, year: string): StatsRange | null {
  if (!range) {
    return null;
  }

  return {
    from: `${year}${range.from.slice(4)}`,
    to: `${year}${range.to.slice(4)}`,
  };
}

export function deriveComparison(
  comparisonEntries: StatsEntry[],
  comparisonYear: string,
  range: StatsRange | null,
  requiredLists?: StatsListRequirement
): PlateComparison {
  const projected = projectRangeOntoYear(range, comparisonYear);
  const rangedEntries = filterEntriesByRange(comparisonEntries, projected);

  return {
    year: comparisonYear,
    stats: buildFullStatsFromDataset(createStatsDataset(rangedEntries), requiredLists),
    timeline: selectTimelineSeriesFromEntries(comparisonEntries, "month"),
  };
}

/** Shared by the Worker and the synchronous fallback to keep results identical. */
export function derivePlateSelection(
  activeEntries: StatsEntry[],
  activeYear: string,
  selectedTypes: string[],
  range: StatsRange | null,
  comparisonDataset: { entries: StatsEntry[]; year: string } | null,
): PlateSelectionResult {
  const typedEntries = filterEntriesByTypes(activeEntries, selectedTypes);
  const comparison = comparisonDataset
    ? deriveComparison(
        filterEntriesByTypes(comparisonDataset.entries, selectedTypes),
        comparisonDataset.year,
        range,
        COMPARISON_REQUIRED_LISTS,
      )
    : null;

  return {
    plate: derivePlateAggregateData(typedEntries, activeYear, range, PLATE_REQUIRED_LISTS),
    comparison,
  };
}
