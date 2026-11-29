import type { TimelineBucket } from "../../../lib/stats-logic";
import { formatShortDate } from "../../../lib/dates";
import type { StatsRange } from "./plate-data";

export type Granularity = "month" | "year";

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad = (value: number) => String(value).padStart(2, "0");

/** "September 2025" on a year view; the bucket is already a year on All Time. */
export function bucketLongLabel(key: string, granularity: Granularity, activeYear: string): string {
  return granularity === "month" ? `${MONTH_NAMES[Number(key)]} ${activeYear}` : key;
}

/** "September" / "2024" — for sentences that already name the year. */
export function bucketName(key: string, granularity: Granularity): string {
  return granularity === "month" ? MONTH_NAMES[Number(key)] : key;
}

/** The calendar range a chart bucket covers, so clicking it narrows the page. */
export function rangeForBucket(key: string, granularity: Granularity, activeYear: string): StatsRange {
  if (granularity === "year") {
    return { from: `${key}-01-01`, to: `${key}-12-31` };
  }

  const year = Number(activeYear);
  const month = Number(key);
  const lastDay = new Date(year, month + 1, 0).getDate();
  return {
    from: `${year}-${pad(month + 1)}-01`,
    to: `${year}-${pad(month + 1)}-${pad(lastDay)}`,
  };
}

/** The bucket a range came from, or null when it spans more than one. */
export function bucketKeyForRange(range: StatsRange | null, granularity: Granularity): string | null {
  if (!range) return null;

  if (granularity === "year") {
    return range.from.slice(0, 4) === range.to.slice(0, 4) ? range.from.slice(0, 4) : null;
  }

  return range.from.slice(0, 7) === range.to.slice(0, 7) ? pad(Number(range.from.slice(5, 7)) - 1) : null;
}

/** The bucket a completion date falls in — links a logged day back to the charts. */
export function bucketKeyForDate(date: string, granularity: Granularity): string {
  return granularity === "year" ? date.slice(0, 4) : pad(Number(date.slice(5, 7)) - 1);
}

export function describeRange(range: StatsRange, granularity: Granularity, activeYear: string): string {
  const key = bucketKeyForRange(range, granularity);
  if (key !== null) {
    return bucketLongLabel(key, granularity, activeYear);
  }

  return `${formatShortDate(range.from)} – ${formatShortDate(range.to)}`;
}

/**
 * How many buckets of the period have happened. A running total must stop at
 * today in the current year — drawing it flat to December would read as a
 * slump that has not happened yet.
 */
export function elapsedBucketCount(
  timeline: TimelineBucket[],
  granularity: Granularity,
  activeYear: string,
  now = new Date()
): number {
  if (granularity === "year") return timeline.length;

  const year = Number(activeYear);
  if (year === now.getFullYear()) {
    return Math.min(timeline.length, now.getMonth() + 1);
  }

  return timeline.length;
}

export function runningTotals(timeline: TimelineBucket[], count: number): number[] {
  const totals: number[] = [];
  let running = 0;
  for (let index = 0; index < Math.min(count, timeline.length); index += 1) {
    running += timeline[index].completions;
    totals.push(running);
  }
  return totals;
}

export interface ScoreExtremes {
  best: TimelineBucket | null;
  lowest: TimelineBucket | null;
}

/** Best and lowest scored bucket; lowest only exists once there are two to compare. */
export function scoreExtremes(timeline: TimelineBucket[]): ScoreExtremes {
  const scored = timeline.filter((bucket) => bucket.averageScore !== null);
  if (scored.length === 0) return { best: null, lowest: null };

  let best = scored[0];
  let lowest = scored[0];
  for (const bucket of scored) {
    if ((bucket.averageScore ?? 0) > (best.averageScore ?? 0)) best = bucket;
    if ((bucket.averageScore ?? 0) < (lowest.averageScore ?? 0)) lowest = bucket;
  }

  return { best, lowest: scored.length > 1 ? lowest : null };
}

/**
 * A score axis zoomed onto the data with whole-number gridlines. Scores bunch
 * between 6 and 9, so a fixed 0–10 axis would flatten every month into one line.
 */
export function scoreAxis(values: Array<number | null>): { low: number; high: number; ticks: number[] } {
  const present = values.filter((value): value is number => value !== null);
  if (present.length === 0) return { low: 0, high: 10, ticks: [0, 2, 4, 6, 8, 10] };

  let low = Math.max(0, Math.floor(Math.min(...present) - 0.4));
  const high = Math.min(10, Math.ceil(Math.max(...present) + 0.6));
  if (high - low < 3) low = Math.max(0, high - 3);

  const step = high - low > 5 ? 2 : 1;
  const ticks: number[] = [];
  for (let tick = low; tick <= high; tick += step) ticks.push(tick);

  return { low, high, ticks };
}

/** Gridline steps for a count axis: about four lines whatever the scale. */
export function countTicks(max: number): number[] {
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(rough, 1)));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? magnitude * 10;
  const ticks: number[] = [];
  for (let tick = 0; tick <= max; tick += step) ticks.push(tick);
  return ticks;
}

export function formatDelta(delta: number, digits: number): string {
  const magnitude = Math.abs(delta).toFixed(digits);
  if (Number(magnitude) === 0) return `= ${magnitude}`;
  return `${delta > 0 ? "▲" : "▼"} ${magnitude}`;
}
