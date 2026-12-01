// Shared measurements and colours for the Backlog page.
//
// The page shows covers only, in three sections:
// - In progress: large covers.
// - Coming: sized by how soon each one releases.
// - Up next: one equal grid. Every queued cover is the same size on purpose,
//   so the queue never favours one title over another. Don't size these by
//   rank.

/** An in-progress cover. */
export const IN_PROGRESS_WIDTH = 176;

/** Every Up next cover. */
export const QUEUE_WIDTH = 130;

/** Coming covers, nearest release first. Anything past the last size reuses it. */
const COMING_WIDTHS = [120, 106, 92, 80] as const;

export const getComingWidth = (index: number): number =>
  COMING_WIDTHS[Math.min(index, COMING_WIDTHS.length - 1)];

/** Covers are 2:3 posters. */
export const coverHeight = (width: number): number => Math.round(width * 1.5);

/**
 * Background for an item with no cover art, by media type. The hues match the
 * badge colours used across the app, pitched darker so white type reads on
 * them.
 */
export const getTypeGradient = (type: string): string => {
  const t = type.toLowerCase();
  if (t.includes("album")) return "from-emerald-950 to-emerald-700";
  if (t.includes("game")) return "from-purple-950 to-purple-700";
  if (t.includes("anime")) return "from-pink-950 to-pink-700";
  if (t.includes("k-drama")) return "from-teal-950 to-teal-700";
  if (t.includes("movie")) return "from-blue-950 to-blue-700";
  if (t.includes("show")) return "from-cyan-950 to-cyan-700";
  if (t.includes("book")) return "from-amber-950 to-amber-700";
  if (t.includes("jav") || t.includes("hentai")) return "from-rose-950 to-rose-700";
  if (t.includes("visual novel")) return "from-indigo-950 to-indigo-700";
  return "from-gray-900 to-gray-700";
};

/** Solid variant of the type colour, for tooltip type badges. */
export const getTypeSolid = (type: string): string => {
  const t = type.toLowerCase();
  if (t.includes("album")) return "bg-emerald-600";
  if (t.includes("game")) return "bg-purple-600";
  if (t.includes("anime")) return "bg-pink-500";
  if (t.includes("k-drama")) return "bg-teal-600";
  if (t.includes("movie")) return "bg-blue-600";
  if (t.includes("show")) return "bg-cyan-600";
  if (t.includes("book")) return "bg-amber-600";
  if (t.includes("jav") || t.includes("hentai")) return "bg-rose-600";
  if (t.includes("visual novel")) return "bg-indigo-600";
  return "bg-gray-600";
};
