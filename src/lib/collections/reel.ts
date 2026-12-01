// Layout maths for the Collections "Reel": a collection shown as one
// horizontal filmstrip in its own order, with a rail underneath that names
// the stretches of it — the collection's eras when it has any, otherwise the
// months its titles were finished in.

import type { CollectionItemView } from "../collections-logic";

/** Space between two covers on the reel. */
export const REEL_GAP = 26;
/** Inset at the reel's start and end, clear of the edge fades. */
export const REEL_PAD_START = 28;
export const REEL_PAD_END = 72;

/**
 * Cover width from the window height, so the page fills the window instead of
 * leaving a dead band under the reel on tall screens or scrolling on short
 * ones. The 520px held back is everything on the page that isn't the cover:
 * the header, the numbers above the covers, the rail and the minimap.
 */
export function reelCoverWidth(windowHeight: number): number {
  const coverHeight = Math.min(480, Math.max(300, windowHeight - 520));
  return Math.round(coverHeight / 1.5);
}

export interface ReelRun {
  key: string;
  /** Era name or month label; empty for a stretch with nothing to name. */
  label: string;
  /** Era colour; null on a month rail or an unassigned stretch. */
  color: string | null;
  /** The era this run belongs to (era rails only). */
  eraId: number | null;
  start: number;
  /** Inclusive. */
  end: number;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "YYYY-MM" from a stored completion date, or null when it has none. */
function monthKey(date: string | null | undefined): string | null {
  if (!date || date.length < 7) return null;
  const key = date.slice(0, 7);
  return /^\d{4}-\d{2}$/u.test(key) ? key : null;
}

export function collectionHasEras(items: readonly CollectionItemView[]): boolean {
  return items.some((item) => item.era_id !== null && item.era_id !== undefined);
}

/**
 * Maximal runs of neighbouring items that share an era (era rail) or a
 * completion month (month rail). Runs follow the collection's own order, so a
 * collection that isn't in date order simply gets more, shorter month runs.
 */
export function buildReelRuns(items: readonly CollectionItemView[]): ReelRun[] {
  const eras = collectionHasEras(items);
  const years = new Set<string>();
  if (!eras) {
    for (const item of items) {
      const key = monthKey(item.completion_date);
      if (key) years.add(key.slice(0, 4));
    }
  }
  const showYear = years.size > 1;

  const runs: ReelRun[] = [];
  items.forEach((item, index) => {
    let key: string;
    let label = "";
    let color: string | null = null;
    let eraId: number | null = null;

    if (eras) {
      eraId = item.era_id ?? null;
      key = eraId === null ? "none" : `era:${eraId}`;
      label = item.era_name ?? "";
      color = eraId === null ? null : item.era_color ?? "#888888";
    } else {
      const month = monthKey(item.completion_date);
      key = month ?? "none";
      if (month) {
        const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? "";
        label = showYear ? `${name} ${month.slice(0, 4)}` : name;
      }
    }

    const last = runs[runs.length - 1];
    if (last && last.key === key) {
      last.end = index;
    } else {
      runs.push({ key, label, color, eraId, start: index, end: index });
    }
  });
  return runs;
}

export interface WallCell {
  /** Cover path, or null for an empty frame. */
  path: string | null;
}

const WALL_COLUMNS = 9;
const WALL_ROWS = 4;
export const WALL_CELLS = WALL_COLUMNS * WALL_ROWS;
/** From this many covers up, the wall is full and repeats to fill. */
export const FULL_WALL_FROM = 9;

// Cells nearest the visible middle of the tilted wall come first, so a small
// collection's covers land where the header actually shows them.
const FILL_ORDER = Array.from({ length: WALL_CELLS }, (_, cell) => cell).sort((a, b) => {
  const distance = (cell: number) =>
    Math.hypot((cell % WALL_COLUMNS) - 4.4, (Math.floor(cell / WALL_COLUMNS) - 1) * 1.4);
  return distance(a) - distance(b);
});

/**
 * The header's cover wall. It fills in as the collection grows: below
 * FULL_WALL_FROM each cover appears once and the rest stay as empty frames;
 * from there it is a full wall, stepping through the covers so neighbours
 * differ.
 */
export function buildWallCells(paths: readonly string[]): WallCell[] {
  const count = paths.length;
  if (count >= FULL_WALL_FROM) {
    return Array.from({ length: WALL_CELLS }, (_, cell) => ({ path: paths[(cell * 7) % count] }));
  }
  const cells: WallCell[] = Array.from({ length: WALL_CELLS }, () => ({ path: null }));
  paths.forEach((path, index) => {
    cells[FILL_ORDER[index]] = { path };
  });
  return cells;
}
