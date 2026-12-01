import {
  BookOpen,
  Clapperboard,
  Gamepad2,
  Music,
  Sparkles,
  Tv,
  type LucideIcon,
} from 'lucide-react';
import { getProfileKey, type ProfileIdentity, type ProfileType } from '../../lib/profiles-logic';

export interface ProfileTypeConfig {
  key: ProfileType;
  label: string;
  icon: LucideIcon;
  /** The type's colour: chips, dots and the eyebrow over a profile's name. */
  hex: string;
  /** Stand-in art for a profile with no image and no covers. */
  placeholderGradient: string;
}

export const PROFILE_TYPE_CONFIGS: ProfileTypeConfig[] = [
  { key: 'director', label: 'Studio', icon: Clapperboard, hex: '#60a5fa', placeholderGradient: 'from-blue-600 to-cyan-600' },
  { key: 'actress', label: 'Actress', icon: Sparkles, hex: '#fb7185', placeholderGradient: 'from-rose-600 to-pink-600' },
  { key: 'artist', label: 'Artist', icon: Music, hex: '#c084fc', placeholderGradient: 'from-purple-600 to-violet-600' },
  { key: 'author', label: 'Author', icon: BookOpen, hex: '#fbbf24', placeholderGradient: 'from-amber-600 to-orange-600' },
  { key: 'platform', label: 'Platform', icon: Gamepad2, hex: '#4ade80', placeholderGradient: 'from-green-600 to-emerald-600' },
  { key: 'franchise', label: 'Franchise', icon: Gamepad2, hex: '#818cf8', placeholderGradient: 'from-indigo-600 to-purple-600' },
  { key: 'series', label: 'Series', icon: Tv, hex: '#2dd4bf', placeholderGradient: 'from-teal-600 to-cyan-600' },
];

/** How the index orders its cards. */
export type ProfileIndexSort = 'entries' | 'rating' | 'recent' | 'name';

export const PROFILE_INDEX_SORTS: ReadonlyArray<{ key: ProfileIndexSort; label: string }> = [
  { key: 'entries', label: 'Most entries' },
  { key: 'rating', label: 'Highest rated' },
  { key: 'recent', label: 'Recently logged' },
  { key: 'name', label: 'A–Z' },
];

export const PROFILE_INDEX_SORT_KEY = 'profiles-index-sort';

export function loadProfileIndexSort(): ProfileIndexSort {
  const stored = localStorage.getItem(PROFILE_INDEX_SORT_KEY);
  return PROFILE_INDEX_SORTS.some((sort) => sort.key === stored) ? stored as ProfileIndexSort : 'entries';
}

export type ProfileSortOrder = 'oldest' | 'newest';
export type ProfileSortOrderMap = Record<string, ProfileSortOrder>;

export const PROFILE_FILTER_STORAGE_KEY = 'profiles-filter-types';
export const PROFILE_SORT_ORDER_KEY = 'profiles-sort-order';

export function getTypeConfig(type: ProfileType): ProfileTypeConfig {
  return PROFILE_TYPE_CONFIGS.find((config) => config.key === type) ?? PROFILE_TYPE_CONFIGS[0];
}

export function getProfileSortKey(profile: ProfileIdentity): string {
  return getProfileKey(profile);
}

export function getSortOrderForProfile(
  profileKey: string,
  map: ProfileSortOrderMap,
): ProfileSortOrder {
  return map[profileKey] === 'oldest' ? 'oldest' : 'newest';
}

export function loadPersistedProfileFilters(): ProfileType[] {
  try {
    const stored = localStorage.getItem(PROFILE_FILTER_STORAGE_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((value) => PROFILE_TYPE_CONFIGS.some((config) => config.key === value))
      ) {
        return parsed as ProfileType[];
      }
    }
  } catch {
    // Invalid persisted state falls back to all profile types.
  }
  return PROFILE_TYPE_CONFIGS.map((config) => config.key);
}

export function loadProfileSortOrderMap(): ProfileSortOrderMap {
  try {
    const stored = localStorage.getItem(PROFILE_SORT_ORDER_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (typeof parsed === 'object' && parsed !== null) {
        const validEntries = Object.entries(parsed).filter(
          (entry): entry is [string, ProfileSortOrder] => entry[1] === 'oldest' || entry[1] === 'newest',
        );
        return Object.fromEntries(validEntries);
      }
    }
  } catch {
    // Invalid persisted state falls back to newest for every profile.
  }
  return {};
}
