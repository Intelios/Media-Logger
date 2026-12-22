import { useCallback, useEffect, useMemo } from 'react';
import { recordDiscoverImpressions, type DiscoverRecommendation } from './discover';
import { useAnimationsPaused } from './useAnimationPause';

type SeenItem = Pick<DiscoverRecommendation, 'provider' | 'externalId'>;

/** How much of a card must be on screen, and for how long, to count as seen. */
const SEEN_RATIO = 0.6;
const SEEN_DWELL_MS = 1000;
/** Views are written together, not one IPC call per card. */
const FLUSH_DELAY_MS = 1500;

function createSeenTracker(batch: string) {
  const nodes = new Map<Element, SeenItem>();
  const dwellTimers = new Map<Element, number>();
  const seen = new Set<string>();
  const pending = new Map<string, SeenItem>();
  let observer: IntersectionObserver | null = null;
  let flushTimer: number | null = null;
  let sending: Promise<void> = Promise.resolve();

  const keyOf = (item: SeenItem) => `${item.provider}:${item.externalId}`;

  const cancelDwell = (node: Element) => {
    const timer = dwellTimers.get(node);
    if (timer === undefined) return;
    window.clearTimeout(timer);
    dwellTimers.delete(node);
  };

  const flush = (): Promise<void> => {
    if (flushTimer !== null) window.clearTimeout(flushTimer);
    flushTimer = null;
    if (pending.size > 0) {
      const items = [...pending];
      pending.clear();
      sending = sending
        .then(() => recordDiscoverImpressions(batch, items.map(([, item]) => item)))
        .catch((error: unknown) => {
          // Keep them for the next flush. A lost view only means a repeat.
          for (const [key, item] of items) pending.set(key, item);
          console.warn('[Discover] Could not record seen titles:', error);
        });
    }
    return sending;
  };

  const markSeen = (node: Element) => {
    dwellTimers.delete(node);
    observer?.unobserve(node);
    const item = nodes.get(node);
    if (!item || seen.has(keyOf(item))) return;
    seen.add(keyOf(item));
    pending.set(keyOf(item), item);
    flushTimer ??= window.setTimeout(() => void flush(), FLUSH_DELAY_MS);
  };

  const observe = (node: Element, item: SeenItem) => {
    if (!seen.has(keyOf(item))) observer?.observe(node);
  };

  return {
    flush,
    track(node: Element, item: SeenItem): () => void {
      nodes.set(node, item);
      observe(node, item);
      return () => {
        cancelDwell(node);
        observer?.unobserve(node);
        nodes.delete(node);
      };
    },
    start() {
      observer = new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries) {
            cancelDwell(target);
            if (intersectionRatio < SEEN_RATIO) continue;
            dwellTimers.set(target, window.setTimeout(() => markSeen(target), SEEN_DWELL_MS));
          }
        },
        { threshold: SEEN_RATIO },
      );
      nodes.forEach((item, node) => observe(node, item));
    },
    stop() {
      observer?.disconnect();
      observer = null;
      [...dwellTimers.keys()].forEach(cancelDwell);
      void flush();
    },
  };
}

export type TrackSeen = (node: Element, item: SeenItem) => () => void;

/**
 * Records which feed cards the user actually looked at in the given set, so
 * later sets can move on from them. Attach `trackSeen` from each card's ref; it
 * returns the ref cleanup. Nothing counts while the window is in the
 * background, and the observer is torn down until it returns.
 */
export function useSeenTracker(batch: string): {
  trackSeen: TrackSeen;
  flushSeen: () => Promise<void>;
} {
  const paused = useAnimationsPaused();
  const tracker = useMemo(() => createSeenTracker(batch), [batch]);

  useEffect(() => {
    if (paused) return;
    tracker.start();
    return () => tracker.stop();
  }, [paused, tracker]);

  const trackSeen = useCallback<TrackSeen>((node, item) => tracker.track(node, item), [tracker]);
  const flushSeen = useCallback(() => tracker.flush(), [tracker]);
  return { trackSeen, flushSeen };
}
