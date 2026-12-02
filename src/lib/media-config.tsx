import { useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  Clapperboard,
  Disc3,
  Film,
  Gamepad2,
  Heart,
  MessageCircleHeart,
  Shapes,
  Tv,
  createLucideIcon,
  type LucideIcon,
} from "lucide-react";
import { isAdultMediaEnabled, ADULT_MEDIA_VISIBILITY_CHANGED_EVENT } from "./settings";

export const ENTRY_TYPES: string[] = [
  "Movie",
  "Show",
  "Anime",
  "Book",
  "Album",
  "K-Drama",
  "JAV",
  "Hentai",
  "Game",
  "Adult Visual Novel",
  "Other",
];

// Lucide has no mark for either of these, so they're drawn on its 24px grid
// with 2px round strokes and built with createLucideIcon: they take the same
// size/strokeWidth/className props as the stock icons beside them. Each marks
// where the medium comes from — a torii gate for anime, the taegeuk (the
// swirl on Korea's flag) for K-dramas.
const ToriiGate = createLucideIcon({
  name: "torii-gate",
  size: 24,
  node: [
    ["path", { d: "M2 3Q12 7 22 3", key: "kasagi" }],
    ["path", { d: "M4.5 8h15", key: "shimaki" }],
    ["path", { d: "M4 12.5h16", key: "nuki" }],
    ["path", { d: "M7 8v13", key: "post-left" }],
    ["path", { d: "M17 8v13", key: "post-right" }],
    ["path", { d: "M12 8v4.5", key: "strut" }],
  ],
});

const Taegeuk = createLucideIcon({
  name: "taegeuk",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "ring" }],
    ["path", { d: "M2 12a5 5 0 0 1 10 0 5 5 0 0 0 10 0", key: "swirl" }],
  ],
});

// The one icon per entry type. Form pickers, card badges and backlog shelves
// all resolve through getEntryTypeIcon, so a type can never show one icon in
// the form and another on its card.
const ENTRY_TYPE_ICONS: Record<string, LucideIcon> = {
  Movie: Clapperboard,
  Show: Tv,
  Anime: ToriiGate,
  Book: BookOpen,
  Album: Disc3,
  "K-Drama": Taegeuk,
  JAV: Heart,
  Hentai: Heart,
  Game: Gamepad2,
  "Adult Visual Novel": MessageCircleHeart,
  Other: Shapes,
};

// Substring matching (rather than an exact lookup) keeps legacy or
// hand-edited type strings landing on the nearest canonical type. The order
// matters: it is the order the badge colours have always been matched in.
const resolveEntryType = (type: string | null | undefined): string => {
  const normalizedType = (type || "").toLowerCase();
  if (normalizedType.includes("album")) return "Album";
  if (normalizedType.includes("game")) return "Game";
  if (normalizedType.includes("anime")) return "Anime";
  if (normalizedType.includes("k-drama")) return "K-Drama";
  if (normalizedType.includes("movie")) return "Movie";
  if (normalizedType.includes("show")) return "Show";
  if (normalizedType.includes("book")) return "Book";
  if (normalizedType.includes("jav")) return "JAV";
  if (normalizedType.includes("hentai")) return "Hentai";
  if (normalizedType.includes("visual novel")) return "Adult Visual Novel";
  return "Other";
};

export const getEntryTypeIcon = (type: string | null | undefined): LucideIcon =>
  ENTRY_TYPE_ICONS[resolveEntryType(type)];

export const ENTRY_TYPE_OPTIONS: { value: string; icon: ReactNode }[] = ENTRY_TYPES.map((value) => {
  const Icon = ENTRY_TYPE_ICONS[value];
  return { value, icon: <Icon size={14} /> };
});

const TYPE_BADGE_BG: Record<string, string> = {
  Album: "bg-emerald-600",
  Game: "bg-purple-600",
  Anime: "bg-pink-500",
  "K-Drama": "bg-teal-600",
  Movie: "bg-blue-600",
  Show: "bg-cyan-600",
  Book: "bg-amber-600",
  JAV: "bg-rose-600",
  Hentai: "bg-rose-600",
  "Adult Visual Novel": "bg-indigo-600",
  Other: "bg-gray-600",
};

// Shared card display helpers live here rather than in either card component so
// lightweight consumers do not pull the full MediaCard implementation into
// their route chunk.
export const getTypeBadgeStyle = (type: string | null) => {
  const resolvedType = resolveEntryType(type);
  const Icon = ENTRY_TYPE_ICONS[resolvedType];
  return { bg: TYPE_BADGE_BG[resolvedType], icon: <Icon size={12} /> };
};

// Light tone of each getTypeBadgeStyle colour, for type labels set straight
// onto artwork rather than inside a filled badge.
export const getTypeAccentClass = (type: string | null) => {
  const normalizedType = (type || "").toLowerCase();
  if (normalizedType.includes("album")) return "text-emerald-400";
  if (normalizedType.includes("game")) return "text-purple-400";
  if (normalizedType.includes("anime")) return "text-pink-400";
  if (normalizedType.includes("k-drama")) return "text-teal-400";
  if (normalizedType.includes("movie")) return "text-blue-400";
  if (normalizedType.includes("show")) return "text-cyan-400";
  if (normalizedType.includes("book")) return "text-amber-400";
  if (normalizedType.includes("jav") || normalizedType.includes("hentai")) return "text-rose-400";
  if (normalizedType.includes("visual novel")) return "text-indigo-400";
  return "text-gray-300";
};

// The same light tones as getTypeAccentClass, as hex, for surfaces that need
// the colour in CSS (tints and rings mixed from it) rather than as a class.
export const getTypeAccentHex = (type: string | null) => {
  const normalizedType = (type || "").toLowerCase();
  if (normalizedType.includes("album")) return "#34d399";
  if (normalizedType.includes("game")) return "#c084fc";
  if (normalizedType.includes("anime")) return "#f472b6";
  if (normalizedType.includes("k-drama")) return "#2dd4bf";
  if (normalizedType.includes("movie")) return "#60a5fa";
  if (normalizedType.includes("show")) return "#22d3ee";
  if (normalizedType.includes("book")) return "#fbbf24";
  if (normalizedType.includes("jav") || normalizedType.includes("hentai")) return "#fb7185";
  if (normalizedType.includes("visual novel")) return "#818cf8";
  return "#d1d5db";
};

export interface ReplayTerm {
  label: string;
  plural: string;
}

/** Umbrella for mixed-type aggregates (Stats, Review, Collections, filters). */
export const REPLAY_UMBRELLA_TERM: ReplayTerm = { label: "Replay", plural: "Replays" };

/**
 * The replay noun for a single entry, worded for how that media is consumed:
 * games are replayed, books are reread, albums are re-listened to. Backed by
 * the same `is_rewatch` flag everywhere — this is display wording only.
 */
export function getReplayTerm(entryType: string | null | undefined): ReplayTerm {
  const normalizedType = (entryType || "").toLowerCase();
  if (normalizedType.includes("game") || normalizedType.includes("visual novel")) {
    return { label: "Replay", plural: "Replays" };
  }
  if (normalizedType.includes("book")) return { label: "Reread", plural: "Rereads" };
  if (normalizedType.includes("album")) return { label: "Re-listen", plural: "Re-listens" };
  return { label: "Rewatch", plural: "Rewatches" };
}

export const getRatingColor = (score: number | null) => {
  if (!score && score !== 0) return "bg-gray-700/80 text-gray-300";
  if (score >= 9) return "bg-emerald-500 text-white";
  if (score >= 7) return "bg-blue-500 text-white";
  if (score >= 5) return "bg-yellow-500 text-white";
  return "bg-red-500 text-white";
};

// Same thresholds as getRatingColor, for scores rendered as bare text rather
// than a filled badge.
export const getRatingTextColor = (score: number | null) => {
  if (!score && score !== 0) return "text-text-muted";
  if (score >= 9) return "text-emerald-400";
  if (score >= 7) return "text-blue-400";
  if (score >= 5) return "text-yellow-400";
  return "text-red-400";
};

// Same thresholds again as raw colours, for styles that need a value rather
// than a class (the poster card's conic score ring).
export const getRatingHex = (score: number | null) => {
  if (!score && score !== 0) return "#4b5563";
  if (score >= 9) return "#10b981";
  if (score >= 7) return "#3b82f6";
  if (score >= 5) return "#eab308";
  return "#ef4444";
};

export const formatCardRating = (score: number) => Math.round(score).toString();

export const parseGenres = (genre: string | null): string[] => {
  if (!genre) return [];
  return genre.split(",").map((value) => value.trim()).filter((value) => value.length > 0);
};

/** Adds comma-separated genres to a list, skipping blanks and case-insensitive repeats. */
export const mergeGenres = (current: string[], text: string): string[] => {
  const next = [...current];
  for (const genre of parseGenres(text)) {
    if (!next.some((existing) => existing.toLowerCase() === genre.toLowerCase())) next.push(genre);
  }
  return next;
};

export type FilterPresetKey = "gaming" | "media" | "adult";
export type ActiveFilterPresetKey = FilterPresetKey | null;

export interface MediaFilterPreset {
  key: FilterPresetKey;
  label: string;
  icon: LucideIcon;
  types: string[];
  gradient: string;
}

export const FILTER_PRESET_KEYS: FilterPresetKey[] = ["gaming", "media", "adult"];

export const FILTER_PRESETS: Record<FilterPresetKey, MediaFilterPreset> = {
  gaming: {
    key: "gaming",
    label: "Gaming",
    icon: Gamepad2,
    types: ["Game"],
    gradient: "from-purple-500 to-indigo-600",
  },
  media: {
    key: "media",
    label: "Media",
    icon: Film,
    types: ["K-Drama", "Anime", "Show", "Movie", "Book", "Album"],
    gradient: "from-blue-500 via-cyan-500 to-amber-500",
  },
  adult: {
    key: "adult",
    label: "Adult",
    icon: Heart,
    types: ["JAV", "Hentai", "Adult Visual Novel"],
    gradient: "from-pink-500 to-rose-600",
  },
};

// The media types considered "adult". These remain in the canonical lists above
// (so existing entries still render and persisted filters still validate), but
// are filtered out of the UI option lists and data fetches when the Adult Media
// setting is turned off. Mirrors FILTER_PRESETS.adult.types.
export const ADULT_ENTRY_TYPES: string[] = ["JAV", "Hentai", "Adult Visual Novel"];
const ADULT_ENTRY_TYPE_SET = new Set(ADULT_ENTRY_TYPES);

export function isAdultType(type: string | null | undefined): boolean {
  return type != null && ADULT_ENTRY_TYPE_SET.has(type);
}

/**
 * The entry types that should be offered in pickers/filters right now. Functions
 * (not constants) so they re-evaluate per render and respond to the setting.
 */
export function getVisibleEntryTypes(): string[] {
  return isAdultMediaEnabled() ? ENTRY_TYPES : ENTRY_TYPES.filter((t) => !isAdultType(t));
}

export function getVisibleEntryTypeOptions(): { value: string; icon: ReactNode }[] {
  return isAdultMediaEnabled()
    ? ENTRY_TYPE_OPTIONS
    : ENTRY_TYPE_OPTIONS.filter((o) => !isAdultType(o.value));
}

export function getVisiblePresetKeys(): FilterPresetKey[] {
  return isAdultMediaEnabled()
    ? FILTER_PRESET_KEYS
    : FILTER_PRESET_KEYS.filter((k) => k !== "adult");
}

/**
 * Reactive subscription to the Adult Media setting. Re-renders the consuming
 * component when the toggle changes (same tab via the custom event, other
 * windows via the storage event) so views update without an app restart.
 */
export function useAdultMediaEnabled(): boolean {
  const [enabled, setEnabled] = useState(isAdultMediaEnabled);

  useEffect(() => {
    const handler = () => setEnabled(isAdultMediaEnabled());
    window.addEventListener(ADULT_MEDIA_VISIBILITY_CHANGED_EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(ADULT_MEDIA_VISIBILITY_CHANGED_EVENT, handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  return enabled;
}
