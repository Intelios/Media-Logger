import type { EntryCardSummary } from "../db";
import { getCoverAspect } from "../cover-aspect";

/**
 * One title on Search's wall. Logging the same title twice (a replay, a second
 * platform) makes one tile with every log under it, so a search for a series
 * shows each title once. Logs keep the search's order: newest first.
 */
export interface WallGroup {
  key: string;
  logs: EntryCardSummary[];
  /** The log whose cover the tile shows: the newest one that has art. */
  lead: EntryCardSummary;
}

export interface WallTile {
  group: WallGroup;
  width: number;
}

export interface WallRow {
  key: string;
  tiles: WallTile[];
  /** Cover height for the row; every cover in it shares it. */
  height: number;
}

export const WALL_GAP = 12;
/** Covers aim for this height; a full row settles a little under it. */
export const WALL_TARGET_HEIGHT = 190;

const groupKey = (entry: EntryCardSummary) =>
  `${(entry.name ?? "").trim().toLowerCase()}\u0000${entry.entry_type ?? ""}`;

export function groupLogs(results: readonly EntryCardSummary[]): WallGroup[] {
  const groups = new Map<string, WallGroup>();
  const ordered: WallGroup[] = [];
  for (const entry of results) {
    const key = groupKey(entry);
    let group = groups.get(key);
    if (!group) {
      group = { key, logs: [], lead: entry };
      groups.set(key, group);
      ordered.push(group);
    }
    group.logs.push(entry);
    if (!group.lead.image_url && entry.image_url) group.lead = entry;
  }
  return ordered;
}

/** Shape for a cover that has none (or can't be read): square albums, tall books, wide everything else. */
export function fallbackAspect(entryType: string | null): number {
  const type = (entryType ?? "").toLowerCase();
  if (type.includes("album")) return 1;
  if (type.includes("book")) return 2 / 3;
  return 16 / 9;
}

export const groupAspect = (group: WallGroup) =>
  getCoverAspect(group.lead.image_url, fallbackAspect(group.lead.entry_type));

/**
 * Justified rows at each cover's own shape: covers join a row until it would
 * be shorter than the target, then the row is scaled to fill the width
 * exactly. The last row keeps the target height and sits left-aligned rather
 * than blowing a few covers up to fill it.
 */
export function justifyRows(groups: readonly WallGroup[], width: number): WallRow[] {
  if (width <= 0) return [];
  const rows: WallRow[] = [];
  let pending: { group: WallGroup; aspect: number }[] = [];
  let aspectSum = 0;

  const close = (height: number, fill: boolean) => {
    const tiles = pending.map(({ group, aspect }) => ({ group, width: Math.floor(aspect * height) }));
    if (fill && tiles.length > 0) {
      const used = tiles.reduce((sum, tile) => sum + tile.width, 0) + WALL_GAP * (tiles.length - 1);
      tiles[tiles.length - 1].width += width - used;
    }
    rows.push({ key: tiles.map((tile) => tile.group.key).join("|"), tiles, height });
    pending = [];
    aspectSum = 0;
  };

  for (const group of groups) {
    const aspect = groupAspect(group);
    pending.push({ group, aspect });
    aspectSum += aspect;
    const height = (width - WALL_GAP * (pending.length - 1)) / aspectSum;
    if (height <= WALL_TARGET_HEIGHT) close(height, true);
  }
  if (pending.length > 0) {
    const height = Math.min(WALL_TARGET_HEIGHT, (width - WALL_GAP * (pending.length - 1)) / aspectSum);
    close(height, false);
  }
  return rows;
}

/** The distinct years a title was finished in, newest first ("2026, 2023"). */
export function groupYears(group: WallGroup): number[] {
  const years: number[] = [];
  for (const log of group.logs) {
    if (log.year_completed != null && !years.includes(log.year_completed)) years.push(log.year_completed);
  }
  return years;
}
