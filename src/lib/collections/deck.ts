// Layout maths for a collection shown as a deck of cards: how its titles are
// grouped behind divider cards, how large the cards are, and how the header's
// hand is fanned.
// Pure functions, so the page only measures itself and renders the result.

import type { CollectionItemView } from "../collections-logic";
import type { DeckGrouping, DeckShape } from "./deck-options";
import { POSTER_MAX_ITEM_WIDTH } from "../../components/VirtualizedCardGrid";
import { formatCardRating, getRatingHex } from "../media-config";

// ── Grouping ────────────────────────────────────────────────────────────────

/** One divider card and the titles behind it. */
export interface DeckGroup {
  key: string;
  label: string;
  /** #rrggbb, or null for the theme's primary colour. */
  color: string | null;
  items: CollectionItemView[];
  average: number | null;
  /** "May – Nov 2025"; empty unless the group is an era with dates. */
  dates: string;
  /** Printed into the divider: its best-rated title that has a cover. */
  cover: string | null;
}

export type DeckTile =
  | { kind: "group"; key: string; group: DeckGroup; folded: boolean }
  | {
      kind: "title";
      key: string;
      entry: CollectionItemView;
      /** Nameplate colour, or null to take the cover's own. */
      color: string | null;
      groupKey: string | null;
    }
  | { kind: "add"; key: string };

export function collectionHasEras(items: readonly CollectionItemView[]): boolean {
  return items.some((item) => item.era_id !== null && item.era_id !== undefined);
}

/** Mean score of the scored titles; null when none are. */
export function averageScore(items: readonly CollectionItemView[]): number | null {
  let total = 0;
  let rated = 0;
  for (const { review_score: score } of items) {
    if (typeof score !== "number" || !Number.isFinite(score)) continue;
    total += score;
    rated += 1;
  }
  return rated > 0 ? total / rated : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(date: string, withYear = true): string {
  const month = MONTHS[Number(date.slice(5, 7)) - 1] ?? "";
  return withYear ? `${month} ${date.slice(0, 4)}` : month;
}

function dateSpan(items: readonly CollectionItemView[]): string {
  let first: string | null = null;
  let last: string | null = null;
  for (const { completion_date: date } of items) {
    if (!date || !/^\d{4}-\d{2}/u.test(date)) continue;
    if (first === null || date < first) first = date;
    if (last === null || date > last) last = date;
  }
  if (!first || !last) return "";
  if (first.slice(0, 7) === last.slice(0, 7)) return monthLabel(last);
  return `${monthLabel(first, first.slice(0, 4) !== last.slice(0, 4))} – ${monthLabel(last)}`;
}

function buildGroup(
  key: string,
  label: string,
  color: string | null,
  items: CollectionItemView[],
  withDates: boolean,
): DeckGroup {
  let best: CollectionItemView | null = null;
  for (const item of items) {
    if (item.image_url && (!best || (item.review_score ?? -1) > (best.review_score ?? -1))) best = item;
  }
  return {
    key,
    label,
    color,
    items,
    average: averageScore(items),
    dates: withDates ? dateSpan(items) : "",
    cover: best?.image_url ?? null,
  };
}

const eraKey = (item: CollectionItemView) =>
  item.era_id === null || item.era_id === undefined ? null : `era:${item.era_id}`;

/** Rounded as the score ring shows it, so an 8.4 files under the 8 it reads as. */
const scoreKey = (item: CollectionItemView) =>
  typeof item.review_score === "number" ? formatCardRating(item.review_score) : null;

const yearKey = (item: CollectionItemView) =>
  /^\d{4}/u.exec(item.completion_date ?? "")?.[0] ?? (item.year_completed ? String(item.year_completed) : null);

function gather(
  items: readonly CollectionItemView[],
  keyOf: (item: CollectionItemView) => string | null,
): Map<string | null, CollectionItemView[]> {
  const groups = new Map<string | null, CollectionItemView[]>();
  for (const item of items) {
    const key = keyOf(item);
    const members = groups.get(key);
    if (members) members.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * The grid's divider cards and titles, in order.
 *
 * Eras never move a title. An era's card stands in front of the first title
 * that belongs to it, and titles outside any era stay where they are. Grouping
 * by score or year does re-file the titles, keeping the collection's own order
 * within each group.
 */
export function buildDeckTiles(
  items: readonly CollectionItemView[],
  grouping: DeckGrouping,
  folded: ReadonlySet<string>,
): DeckTile[] {
  const tiles: DeckTile[] = [];
  const title = (entry: CollectionItemView, color: string | null, groupKey: string | null): DeckTile => ({
    kind: "title",
    key: `title:${entry.id}`,
    entry,
    color,
    groupKey,
  });

  if (grouping === "eras") {
    const members = gather(items, eraKey);
    const placed = new Set<string>();
    for (const item of items) {
      const key = eraKey(item);
      if (key === null) {
        tiles.push(title(item, null, null));
        continue;
      }
      const color = item.era_color ?? "#888888";
      if (!placed.has(key)) {
        placed.add(key);
        const group = buildGroup(key, item.era_name ?? "", color, members.get(key) ?? [], true);
        tiles.push({ kind: "group", key, group, folded: folded.has(key) });
      }
      if (!folded.has(key)) tiles.push(title(item, color, key));
    }
  } else if (grouping === "off") {
    for (const item of items) tiles.push(title(item, null, null));
  } else {
    const byScore = grouping === "score";
    const groups = [...gather(items, byScore ? scoreKey : yearKey)].sort(([a], [b]) => {
      if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
      return byScore ? Number(b) - Number(a) : Number(a) - Number(b);
    });
    for (const [value, members] of groups) {
      const key = `${grouping}:${value ?? "none"}`;
      const label = value ?? (byScore ? "No score" : "No date");
      const color = byScore ? getRatingHex(value === null ? null : Number(value)) : null;
      const isFolded = folded.has(key);
      tiles.push({ kind: "group", key, group: buildGroup(key, label, color, members, false), folded: isFolded });
      if (!isFolded) for (const item of members) tiles.push(title(item, byScore ? color : null, key));
    }
  }

  return tiles;
}

export const ADD_TILE: DeckTile = { kind: "add", key: "add" };

/**
 * Titles with the collection's own name taken off, when every one of them is
 * "Name (rest)", "Name: rest" or "Name - rest": in a Wuthering Waves
 * collection the cards read "2.4", not "Wuthering Waves (2.4)". A name that is
 * simply followed by a word ("Yakuza Kiwami") is part of the title and stays.
 */
export function shortTitles(
  collectionName: string,
  items: readonly CollectionItemView[],
): ReadonlyMap<number, string> | null {
  const name = collectionName.trim().toLowerCase();
  if (!name || items.length < 2) return null;
  const short = new Map<number, string>();
  for (const item of items) {
    const full = item.name.trim();
    if (!full.toLowerCase().startsWith(name)) return null;
    const rest = /^\s*(?:\((.+)\)|(?::|\s[-–—])\s*(.+))$/u.exec(full.slice(name.length));
    const value = (rest?.[1] ?? rest?.[2])?.trim();
    if (!value) return null;
    short.set(item.id, value);
  }
  return short;
}

// ── Fitting the window ──────────────────────────────────────────────────────

/** From this page width the header has room for its controls beside the hand. */
const ROOMY_WIDTH = 1700;
/** How far the header may grow into height the cards can't use. */
const MAX_HEADER_GROWTH = 1.25;
export const DECK_TOOLBAR_HEIGHT = 54;
export const DECK_PAD_X = 28;
export const DECK_PAD_TOP = 18;
export const DECK_PAD_BOTTOM = 24;

export interface DeckLayout {
  /** Controls share the header; otherwise they get a row under it. */
  roomy: boolean;
  headerHeight: number;
  columns: number;
  tileWidth: number;
  tileHeight: number;
  columnGap: number;
  rowGap: number;
}

const aspectOf = (shape: DeckShape) => (shape === "horizontal" ? 9 / 16 : 3 / 2);

/** How far under the library's card size a collection may go to fit the window. */
const FIT_TOLERANCE = 0.9;

/** The columns the library's own grids would use here (YearView: five on a
 *  desktop window, more once the cards would pass their maximum width). Wide
 *  cards take fewer, so they cover about as much of the screen each. */
function libraryColumns(innerWidth: number, gap: number, shape: DeckShape): number {
  const base = innerWidth >= 1000 ? 5 : innerWidth >= 740 ? 4 : innerWidth >= 500 ? 3 : 2;
  const columns = Math.max(base, Math.ceil((innerWidth + gap) / (POSTER_MAX_ITEM_WIDTH + gap)));
  return shape === "horizontal" ? Math.max(1, Math.floor(columns * 0.7)) : columns;
}

/**
 * The largest cards that let `count` tiles fit the page without scrolling, as
 * long as they stay about as large as the library's. A collection too big for
 * that keeps the library's card size and scrolls instead. Height the cards
 * can't use goes to the header, so the window is never left with an empty band.
 */
export function fitDeck(count: number, width: number, height: number, shape: DeckShape): DeckLayout {
  const roomy = width >= ROOMY_WIDTH;
  const baseHeader = roomy ? 212 : 156;
  const gap = roomy ? 20 : 18;
  const aspect = aspectOf(shape);
  const innerWidth = Math.max(200, width - DECK_PAD_X * 2);
  const innerHeight = height - baseHeader - (roomy ? 0 : DECK_TOOLBAR_HEIGHT) - DECK_PAD_TOP - DECK_PAD_BOTTOM;
  const usualColumns = libraryColumns(innerWidth, gap, shape);
  const usualWidth = Math.floor((innerWidth - gap * (usualColumns - 1)) / usualColumns);
  const minWidth = usualWidth * FIT_TOLERANCE;
  const maxWidth = Math.max(usualWidth, shape === "horizontal" ? 520 : 340);
  // Cards limited by height leave width over; the columns spread into it.
  const spread = (columns: number, tile: number) =>
    columns > 1 ? Math.floor(Math.min(gap * 2.6, (innerWidth - columns * tile) / (columns - 1))) : gap;

  let columns = 0;
  let tileWidth = 0;
  let bestLook = 0;
  for (let candidate = 1; candidate <= Math.max(1, count); candidate += 1) {
    const rows = Math.ceil(count / candidate);
    const byWidth = (innerWidth - gap * (candidate - 1)) / candidate;
    const byHeight = (innerHeight - gap * (rows - 1)) / rows / aspect;
    const tile = Math.floor(Math.min(byWidth, byHeight, maxWidth));
    if (tile < minWidth) continue;
    // Bigger cards first; between near-equal sizes, the fuller-looking grid.
    const used = (candidate * tile + spread(candidate, tile) * (candidate - 1)) / innerWidth;
    const look = tile + 12 * used ** 1.5 * (count / (rows * candidate));
    if (look > bestLook) {
      bestLook = look;
      columns = candidate;
      tileWidth = tile;
    }
  }

  const fits = columns > 0;
  if (!fits) {
    columns = usualColumns;
    tileWidth = usualWidth;
  }

  const tileHeight = Math.floor(tileWidth * aspect);
  const rows = Math.ceil(count / columns);
  const slack = fits ? innerHeight - (rows * tileHeight + gap * (rows - 1)) : 0;
  return {
    roomy,
    headerHeight: Math.round(baseHeader + Math.max(0, Math.min(slack - 2, baseHeader * MAX_HEADER_GROWTH))),
    columns,
    tileWidth,
    tileHeight,
    columnGap: spread(columns, tileWidth),
    rowGap: gap,
  };
}

/**
 * fitDeck, with an Add tile after the last card where there is room for one.
 * It is left out when it would start a row of its own or make the cards
 * smaller; the header has an Add button either way.
 */
export function fitDeckWithAdd(
  count: number,
  width: number,
  height: number,
  shape: DeckShape,
): { layout: DeckLayout; hasAddTile: boolean } {
  const withAdd = fitDeck(count + 1, width, height, shape);
  if (count === 0) return { layout: withAdd, hasAddTile: true };
  const without = fitDeck(count, width, height, shape);
  const hasAddTile = count % withAdd.columns !== 0 && withAdd.tileWidth >= without.tileWidth;
  return { layout: hasAddTile ? withAdd : without, hasAddTile };
}

// ── The hand ────────────────────────────────────────────────────────────────

/** Most cards held at once; a longer collection shows the ones around the pick. */
const HAND_LIMIT = 24;

export interface HandLayout {
  /** Where the hand's own area starts, and how wide it is. */
  left: number;
  width: number;
  /** Where in that area the header's controls start to hang over it, if they do. */
  controlsAt: number | null;
  textWidth: number;
  /** Header height relative to its base, for type that scales with it. */
  scale: number;
  cardWidth: number;
  cardHeight: number;
}

export function layoutHand(pageWidth: number, { roomy, headerHeight }: DeckLayout): HandLayout {
  const scale = headerHeight / (roomy ? 212 : 156);
  const textWidth = roomy ? 800 : Math.min(520, Math.round(pageWidth * 0.46));
  const cardWidth = Math.round((roomy ? 128 : 100) * scale);
  // How far an outermost card's top corner leans past the fan's own box.
  const overhang = Math.round(cardWidth * 0.24);
  const left = DECK_PAD_X + textWidth + (roomy ? 15 : 12) + overhang;
  // Controls sharing the header sit beside the hand, until the header is tall
  // enough for the fan to pass underneath them.
  const controls = roomy ? 640 : 0;
  const under = scale >= 1.6;
  return {
    left,
    width: Math.max(0, pageWidth - left - (controls > 0 && !under ? controls : 16 + overhang)),
    controlsAt: controls > 0 && under ? pageWidth - controls - left : null,
    textWidth,
    scale,
    cardWidth,
    cardHeight: Math.round(cardWidth * 1.5),
  };
}

export interface HeldCard {
  index: number;
  x: number;
  y: number;
  rotate: number;
  picked: boolean;
}

/** Fans `count` cards across the hand; the picked one stands clear of it. */
export function fanHand(count: number, picked: number | null, hand: HandLayout, roomy: boolean): HeldCard[] {
  const held = Math.min(count, HAND_LIMIT);
  const first = Math.max(0, Math.min(count - held, (picked ?? 0) - Math.floor(held / 2)));
  const step = Math.max(0, Math.min(hand.cardWidth * 0.62, (hand.width - hand.cardWidth) / Math.max(1, held - 1)));
  const left = (hand.width - hand.cardWidth - step * (held - 1)) / 2;
  return Array.from({ length: held }, (_, slot) => {
    const index = first + slot;
    const x = Math.round(left + step * slot);
    if (index === picked) {
      const covered = hand.controlsAt !== null && x + hand.cardWidth > hand.controlsAt;
      return { index, x, y: covered ? 66 : Math.round((roomy ? 11 : 5) * hand.scale), rotate: 0, picked: true };
    }
    // -1 at the left end of the fan, 1 at the right.
    const lean = held > 1 ? (slot / (held - 1)) * 2 - 1 : 0;
    const drop = (roomy ? 46 : 34) + lean * lean * 24 + (picked === null ? 0 : 14);
    return { index, x, y: Math.round(drop * hand.scale), rotate: Number((lean * 9).toFixed(1)), picked: false };
  });
}

// ── Type and colour ─────────────────────────────────────────────────────────

const DISPLAY_FONT = "800 100px Inter";
let measuringContext: CanvasRenderingContext2D | null = null;
const emWidths = new Map<string, number>();

/** Width of `text` in ems, in the deck's heavy display type. */
export function displayEmWidth(text: string): number {
  const known = emWidths.get(text);
  if (known !== undefined) return known;
  // Until the font is in, a canvas would measure (and cache) its fallback, so
  // estimate on the wide side and ask for the font instead.
  if (!document.fonts.check(DISPLAY_FONT)) {
    void document.fonts.load(DISPLAY_FONT);
    return text.length * 0.58;
  }
  measuringContext ??= document.createElement("canvas").getContext("2d");
  if (!measuringContext) return text.length * 0.58;
  measuringContext.font = `${DISPLAY_FONT}, sans-serif`;
  const width = measuringContext.measureText(text).width / 100;
  if (emWidths.size > 2000) emWidths.clear();
  emWidths.set(text, width);
  return width;
}

/** The header's name: as large as fits on one line, or two smaller lines. */
export function fitHeadline(text: string, width: number, max: number, min: number): { size: number; wraps: boolean } {
  const ems = Math.max(0.5, displayEmWidth(text));
  const oneLine = (width * 0.98) / ems;
  if (oneLine >= min) return { size: Math.round(Math.min(max, oneLine)), wraps: false };
  return { size: Math.round(Math.max(20, Math.min(min, (width * 1.7) / ems))), wraps: true };
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([\da-f]{6})$/iu.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** A colour (an era's) as a title card's edge, and as the dark shade its
 *  details sit on: deep enough that every coloured label on the card reads. */
export function cardTint(hex: string): { edge: string; shade: string } | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const toward = (base: readonly number[], amount: number) =>
    `#${rgb.map((channel, i) => Math.round(base[i] + (channel - base[i]) * amount).toString(16).padStart(2, "0")).join("")}`;
  return { edge: toward([12, 12, 16], 0.86), shade: toward([12, 12, 16], 0.3) };
}

/**
 * An era's colour, lightened only as far as it needs to be read as text on its
 * own dark card. Eras take any colour from the picker, navy and black included.
 */
export function readableInk(hex: string): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const luminance = (channels: readonly number[]) => {
    const [r, g, b] = channels.map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let white = 0; white < 1; white += 0.05) {
    const mixed = rgb.map((channel) => Math.round(channel + (255 - channel) * white));
    if (luminance(mixed) >= 0.36) return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  }
  return "#ffffff";
}
