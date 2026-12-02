import { invoke } from '@tauri-apps/api/core';
import { getImageServiceStatusSnapshot } from './image-service';

/**
 * Covers' own shapes (width ÷ height), for layouts that set each cover at the
 * shape it was made in rather than cropping it to a poster (Search's wall).
 *
 * The native image service reads them from each file's header, never a decode.
 * Process-wide for the same reason as the palette cache: a shape is a pure
 * function of the cover file. A `null` value is a remembered miss (unreadable
 * file, or no image service in a browser-only session).
 */
const cache = new Map<string, number | null>();
const inFlight = new Map<string, Promise<void>>();
let cachedGeneration: number | null | undefined;

/** One invoke per this many covers; a search page is a single round trip. */
const BATCH_SIZE = 256;

/** Shapes outside this band are clamped so one panorama can't own a row. */
const MIN_ASPECT = 0.5;
const MAX_ASPECT = 2.6;

const isLocalPath = (path: string | null | undefined): path is string =>
  Boolean(path) && !/^https?:\/\//iu.test(path as string);

/** Cover paths belong to one data directory; a switch drops every shape. */
function ensureGeneration(): void {
  const generation = getImageServiceStatusSnapshot()?.generation ?? null;
  if (cachedGeneration === generation) return;
  cachedGeneration = generation;
  cache.clear();
  inFlight.clear();
}

async function loadBatch(paths: string[]): Promise<void> {
  try {
    const ratios = await invoke<Array<number | null>>('cover_aspect_ratios', { imagePaths: paths });
    paths.forEach((path, index) => {
      const ratio = ratios[index];
      cache.set(path, typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : null);
    });
  } catch (error) {
    console.error('[Cover Aspect] Lookup failed:', error);
    for (const path of paths) if (!cache.has(path)) cache.set(path, null);
  } finally {
    for (const path of paths) inFlight.delete(path);
  }
}

/** Resolves once every listed cover's shape is known (or remembered as a miss). */
export async function loadCoverAspects(paths: ReadonlyArray<string | null | undefined>): Promise<void> {
  ensureGeneration();
  const pending: Promise<void>[] = [];
  const missing = new Set<string>();
  for (const path of paths) {
    if (!isLocalPath(path)) continue;
    const existing = inFlight.get(path);
    if (existing) pending.push(existing);
    else if (!cache.has(path)) missing.add(path);
  }
  const list = [...missing];
  for (let offset = 0; offset < list.length; offset += BATCH_SIZE) {
    const batch = list.slice(offset, offset + BATCH_SIZE);
    const request = loadBatch(batch);
    for (const path of batch) inFlight.set(path, request);
    pending.push(request);
  }
  if (pending.length > 0) await Promise.all(pending);
}

/**
 * A cover's shape for layout, clamped to a sane band. Coverless entries and
 * unreadable covers take `fallback`, so the wall never waits on them.
 */
export function getCoverAspect(path: string | null | undefined, fallback: number): number {
  const ratio = isLocalPath(path) ? cache.get(path) : null;
  const value = ratio ?? fallback;
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, value));
}
