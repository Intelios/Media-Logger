export type PlateAccent = "purple" | "amber" | "blue" | "pink" | "green" | "cyan";

/** Tiles that open a full-size view of themselves. */
export type PlateExpandTarget = "completions" | "genres" | "catalogue" | "multi-log-days";

export const PLATE_EXPAND_TITLES: Record<PlateExpandTarget, string> = {
  completions: "Completions",
  genres: "Genres",
  catalogue: "Catalogue",
  "multi-log-days": "Multiple Logs Per Day",
};

// Metric colours. Colour on the Stats page belongs to the three stats that
// matter most; the occasional lists (genres, catalogue) stay neutral.
export const PLATE_COLORS = {
  score: "#34d399",
  completions: "#8b5cf6",
  completionsText: "#c4b5fd",
  multiLog: "#fbbf24",
  comparison: "#94a3b8",
  up: "#34d399",
  down: "#f87171",
} as const;

/**
 * The layout is fixed, so the only stored preference is comparison. Older
 * stores also carry slots/figures/layers from the customisable plate; they
 * are simply ignored.
 */
export interface PlatePreferences {
  compareEnabled: boolean;
  compareYear: string | null;
}

export const DEFAULT_PLATE_PREFERENCES: PlatePreferences = {
  compareEnabled: false,
  compareYear: null,
};

const PLATE_PREFERENCES_KEY = "media-logger-stats-plate";

export function loadPlatePreferences(): PlatePreferences {
  try {
    const stored = localStorage.getItem(PLATE_PREFERENCES_KEY);
    if (!stored) {
      return { ...DEFAULT_PLATE_PREFERENCES };
    }

    const parsed = JSON.parse(stored) as Partial<PlatePreferences>;

    return {
      compareEnabled: typeof parsed.compareEnabled === "boolean" ? parsed.compareEnabled : false,
      compareYear: typeof parsed.compareYear === "string" ? parsed.compareYear : null,
    };
  } catch {
    return { ...DEFAULT_PLATE_PREFERENCES };
  }
}

export function savePlatePreferences(preferences: PlatePreferences) {
  try {
    localStorage.setItem(PLATE_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Preferences are a convenience; a full or blocked store must not break the page.
  }
}
