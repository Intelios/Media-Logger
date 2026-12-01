import type { AvgHistoryPoint, MediaEntry } from '../../lib/db';

// Data for the AVG history spotlight: every rated entry with what it did to the
// profile's average, the tracked line, and the chart's ranges and scales.

/** A rated entry and the profile's average just before and after it. */
export interface SpotEntry {
  entry: MediaEntry;
  /** YYYY-MM-DD */
  date: string;
  score: number;
  /** Null for the first rated entry: there was no average before it. */
  before: number | null;
  after: number;
}

export interface LinePoint {
  date: string;
  value: number;
}

/** 'all' or a four-digit year. */
export type SpotRange = string;
export const ALL_TIME: SpotRange = 'all';

const DAY_MS = 86_400_000;

export const dayMs = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);

/**
 * Rated entries in the order they were logged, each with the running average
 * worked out from the entries themselves. The saved history rounds to one
 * decimal, so it can't say how far a single entry moved the average.
 */
export function buildSpotEntries(entries: MediaEntry[]): SpotEntry[] {
  const rated = entries
    .filter((entry) => Boolean(entry.completion_date) && entry.review_score != null)
    .sort((a, b) => a.completion_date!.localeCompare(b.completion_date!) || a.id - b.id);
  let sum = 0;
  return rated.map((entry, index) => {
    const score = entry.review_score!;
    const before = index === 0 ? null : sum / index;
    sum += score;
    return { entry, date: entry.completion_date!.slice(0, 10), score, before, after: sum / (index + 1) };
  });
}

/**
 * The line is the tracked history, one value per day (the day's last
 * snapshot). Without any snapshots yet it falls back to the entries' own
 * running average, rounded the way snapshots are.
 */
export function buildLine(points: AvgHistoryPoint[], spots: SpotEntry[]): LinePoint[] {
  const byDay = new Map<string, number>();
  if (points.length > 0) {
    for (const point of points) byDay.set(point.captured_at.slice(0, 10), point.average_score);
  } else {
    for (const spot of spots) byDay.set(spot.date, Math.round(spot.after * 10) / 10);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
}

/** The line's value on a day: the last point on or before it (or the first point). */
export function lineValueAt(line: LinePoint[], date: string): number | null {
  if (line.length === 0) return null;
  let value = line[0].value;
  for (const point of line) {
    if (point.date > date) break;
    value = point.value;
  }
  return value;
}

/** Years with at least one rated entry, newest first. */
export function spotYears(spots: SpotEntry[]): string[] {
  return [...new Set(spots.map((spot) => spot.date.slice(0, 4)))].sort().reverse();
}

export function inRange(date: string, range: SpotRange): boolean {
  return range === ALL_TIME || date.startsWith(range);
}

export interface SpotScale {
  start: number;
  end: number;
  lo: number;
  hi: number;
  /** The line clipped to the range, carrying the value in at the start and out at the end. */
  line: LinePoint[];
  grid: number[];
  ticks: Array<{ ms: number; label: string }>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GRID_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2];

/** Time and value bounds for a range, zoomed to where the average actually moves. */
export function buildScale(line: LinePoint[], spots: SpotEntry[], range: SpotRange): SpotScale | null {
  const dates = [...line.map((point) => point.date), ...spots.map((spot) => spot.date)].sort();
  if (dates.length === 0) return null;
  const firstData = dayMs(dates[0]);
  const lastData = dayMs(dates[dates.length - 1]);

  let start: number;
  let end: number;
  if (range === ALL_TIME) {
    start = firstData;
    end = lastData;
  } else {
    start = Math.max(dayMs(`${range}-01-01`), firstData);
    end = Math.min(dayMs(`${range}-12-31`), Math.max(lastData, start));
  }
  if (end - start < DAY_MS * 30) {
    // A single day (or a handful) still needs some width to draw across.
    const middle = (start + end) / 2;
    start = middle - DAY_MS * 15;
    end = middle + DAY_MS * 15;
  }

  const startDate = new Date(start).toISOString().slice(0, 10);
  const endDate = new Date(end).toISOString().slice(0, 10);
  const clipped = line.filter((point) => point.date >= startDate && point.date <= endDate);
  const carryIn = lineValueAt(line.filter((point) => point.date < startDate), startDate);
  if (carryIn != null && (clipped.length === 0 || clipped[0].date > startDate)) {
    clipped.unshift({ date: startDate, value: carryIn });
  }
  const carryOut = lineValueAt(line, endDate);
  if (carryOut != null && clipped.length > 0 && clipped[clipped.length - 1].date < endDate && line.some((point) => point.date > endDate)) {
    clipped.push({ date: endDate, value: carryOut });
  }

  const values = clipped.length > 0 ? clipped.map((point) => point.value) : spots.map((spot) => spot.after);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const pad = Math.max(0.1, (hi - lo) * 0.14);
  lo -= pad;
  hi += pad;
  if (hi - lo < 0.5) {
    const middle = (lo + hi) / 2;
    lo = middle - 0.25;
    hi = middle + 0.25;
  }
  lo = Math.max(0, lo);
  hi = Math.min(10, hi);

  const step = GRID_STEPS.find((candidate) => (hi - lo) / candidate <= 5) ?? 2;
  const grid: number[] = [];
  for (let value = Math.ceil(lo / step) * step; value <= hi + 1e-9; value += step) {
    grid.push(Math.round(value * 100) / 100);
  }

  const ticks: SpotScale['ticks'] = [];
  if (range === ALL_TIME) {
    const firstYear = new Date(start).getUTCFullYear();
    const lastYear = new Date(end).getUTCFullYear();
    for (let year = firstYear; year <= lastYear; year += 1) {
      ticks.push({ ms: Math.max(start, Date.UTC(year, 0, 1)), label: String(year) });
    }
  } else {
    for (let month = 0; month < 12; month += 1) {
      const ms = Date.UTC(Number(range), month, 1);
      if (ms >= start - DAY_MS * 31 && ms <= end) ticks.push({ ms: Math.max(start, ms), label: MONTHS[month] });
    }
  }

  return { start, end, lo, hi, line: clipped, grid, ticks };
}

/** "August 2023" */
export function formatMonthYear(date: string): string {
  return new Date(dayMs(date)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "PC's", "Silent Hills'" */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}
