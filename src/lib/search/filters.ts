import type { ScoreRange } from "../../components/ScoreRangeSlider";

export const SEARCH_FILTERS_KEY = "search-filters";

/** The chip groups whose values are lists of text. */
export type SearchListField =
  | "entryTypes"
  | "platforms"
  | "actresses"
  | "directors"
  | "authors"
  | "franchises"
  | "series";

/**
 * What narrows a search beyond its text. Values inside one group match any of
 * them; groups combine with AND. Remembered between visits.
 */
export interface SearchFilters {
  entryTypes: string[];
  platforms: string[];
  actresses: string[];
  directors: string[];
  authors: string[];
  franchises: string[];
  series: string[];
  years: number[];
  replaysOnly: boolean;
  /** Inclusive score bounds (0–10); null means no rating filter. */
  scoreRange: ScoreRange | null;
}

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  entryTypes: [],
  platforms: [],
  actresses: [],
  directors: [],
  authors: [],
  franchises: [],
  series: [],
  years: [],
  replaysOnly: false,
  scoreRange: null,
};

export const SEARCH_LIST_FIELDS: readonly SearchListField[] = [
  "entryTypes",
  "platforms",
  "actresses",
  "directors",
  "authors",
  "franchises",
  "series",
];

const isScoreRange = (value: unknown): value is ScoreRange => {
  if (typeof value !== "object" || value === null) return false;
  const { min, max } = value as ScoreRange;
  return (
    typeof min === "number" &&
    typeof max === "number" &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    min >= 0 &&
    max <= 10 &&
    min <= max
  );
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function loadSearchFilters(): SearchFilters {
  try {
    const stored = localStorage.getItem(SEARCH_FILTERS_KEY);
    if (!stored) return DEFAULT_SEARCH_FILTERS;
    const raw = JSON.parse(stored) as Record<string, unknown>;
    if (typeof raw !== "object" || raw === null) return DEFAULT_SEARCH_FILTERS;
    return {
      entryTypes: strings(raw.entryTypes),
      platforms: strings(raw.platforms),
      actresses: strings(raw.actresses),
      directors: strings(raw.directors),
      authors: strings(raw.authors),
      franchises: strings(raw.franchises),
      series: strings(raw.series),
      years: Array.isArray(raw.years)
        ? raw.years.filter((year): year is number => typeof year === "number" && Number.isInteger(year))
        : [],
      replaysOnly: raw.replaysOnly === true,
      scoreRange: isScoreRange(raw.scoreRange) ? raw.scoreRange : null,
    };
  } catch {
    // Fall back to defaults if local storage is unavailable or malformed.
    return DEFAULT_SEARCH_FILTERS;
  }
}

export function saveSearchFilters(filters: SearchFilters): void {
  try {
    localStorage.setItem(SEARCH_FILTERS_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage failures.
  }
}

export function countSearchFilters(filters: SearchFilters): number {
  return (
    SEARCH_LIST_FIELDS.reduce((count, field) => count + filters[field].length, 0) +
    filters.years.length +
    (filters.replaysOnly ? 1 : 0) +
    (filters.scoreRange ? 1 : 0)
  );
}

/** Adds the value when absent, removes it when present. */
export function toggleValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}
