export type PerformanceCategory =
  | 'launch'
  | 'route'
  | 'query'
  | 'mutation'
  | 'search'
  | 'stats'
  | 'image'
  | 'react'
  | 'long-task'
  | 'interaction';

export interface PerformanceSample {
  category: PerformanceCategory;
  name: string;
  durationMs: number;
  timestamp: number;
  /** Monotonic record order. Date.now() ties too coarsely to sort a report by. */
  sequence: number;
  detail?: Record<string, number | string | boolean | null>;
}

export interface RouteNavigationRecord {
  id: number;
  pathname: string;
  routeKey: string;
  durationMs: number | null;
  timestamp: number;
  source: 'intent' | 'programmatic';
}

export interface PerformanceSummary {
  count: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  maximumMs: number;
}

export interface PerformanceCapabilities {
  /** Long Tasks API. Absent in WebKit, so `longTaskCount` is unmeasurable there. */
  longTasks: boolean;
  /** Event Timing API, the portable stand-in for interaction stalls. */
  eventTiming: boolean;
  /** Paint Timing API, the only first-paint signal available to the frontend. */
  paintTiming: boolean;
  /** `performance.memory`. Chromium-only, so heap size is unmeasurable elsewhere. */
  jsHeap: boolean;
}

export interface PerformanceDiagnosticsSnapshot {
  /** True while the rAF frame monitor is actively sampling frames. */
  capturing: boolean;
  /** True when the user pinned continuous frame capture on outside `/debug`. */
  pinnedFrameCapture: boolean;
  /** Latest rolling ~500 ms FPS estimate when the frame monitor is active. */
  currentFps: number | null;
  /** Latest observed frame interval in milliseconds. */
  latestFrameIntervalMs: number | null;
  startedAt: string | null;
  sampleCount: number;
  droppedSamples: Record<string, number>;
  longTaskCount: number | null;
  longFrameCount: number;
  frameCount: number;
  frameIntervalSeries: { t: number; intervalMs: number }[];
  memorySeries: { t: number; bytes: number }[];
  frameHistogramBuckets: number[];
  framesWithinBudgetPercent: number | null;
  framesWithinDisplayIntervalPercent: number | null;
  frameIntervalP95Ms: number | null;
  displayIntervalMs: number | null;
  displayHz: number | null;
  ignoredFrameGapCount: number;
  memoryBytes: number | null;
  capabilities: PerformanceCapabilities;
  summaries: Record<string, PerformanceSummary>;
  samples: PerformanceSample[];
  routeHistory: RouteNavigationRecord[];
  includeDebugRouteCommits: boolean;
}

type Listener = () => void;

interface MemoryPerformance extends Performance {
  memory?: { usedJSHeapSize?: number };
}

interface EventTimingObserverInit extends PerformanceObserverInit {
  durationThreshold?: number;
}

const IS_NON_PRODUCTION = import.meta.env.MODE !== 'production';

const CATEGORY_SAMPLE_LIMITS: Record<PerformanceCategory, number> = {
  launch: 50,
  route: 300,
  query: 600,
  mutation: 300,
  search: 300,
  stats: 300,
  image: 1_200,
  react: 1_000,
  'long-task': 400,
  interaction: 400,
};

const ROUTE_HISTORY_LIMIT = 150;
const FIXED_FRAME_BUDGET_MS = 16.7;
const FRAME_HISTOGRAM_BUCKETS = 256;
const FRAME_CALIBRATION_SAMPLES = 120;
const MINIMUM_FRAME_CALIBRATION_SAMPLES = 20;
const MINIMUM_DISPLAY_INTERVAL_MS = 6;
const MAXIMUM_DISPLAY_INTERVAL_MS = 34;
const PARKED_COMPOSITOR_MS = 1_000;
const LONG_FRAME_MS = 50;
const INTERACTION_THRESHOLD_MS = 40;
const SERIES_MAX_POINTS = 300;
const SERIES_FRAME_STRIDE = 6;
const FPS_WINDOW_MS = 500;

const listeners = new Set<Listener>();
const buckets = new Map<PerformanceCategory, PerformanceSample[]>();
const droppedByCategory = new Map<PerformanceCategory, number>();
const routeHistory: RouteNavigationRecord[] = [];
const frameConsumerTokens = new Set<string>();

let sequence = 0;
let routeSequence = 0;
let pinnedFrameCapture = false;
let includeDebugRouteCommits = false;
let startedAt: string | null = IS_NON_PRODUCTION ? new Date().toISOString() : null;
let frameRequest: number | null = null;
let previousFrameAt = 0;
let fpsWindowStartAt = 0;
let fpsWindowFrames = 0;
let currentFps: number | null = null;
let latestFrameIntervalMs: number | null = null;
let frameCount = 0;
let onBudgetFrameCount = 0;
let onDisplayIntervalFrameCount = 0;
let longFrameCount = 0;
let ignoredFrameGapCount = 0;
let frameIntervals: number[] = [];
let frameHistogram = new Uint32Array(FRAME_HISTOGRAM_BUCKETS);
let frameIntervalSeries: { t: number; intervalMs: number }[] = [];
let memorySeries: { t: number; bytes: number }[] = [];
let framesSinceSeriesSample = 0;
let displayIntervalMs: number | null = null;
let longTaskObserver: PerformanceObserver | null = null;
let interactionObserver: PerformanceObserver | null = null;
let paintObserver: PerformanceObserver | null = null;
let visibilitySyncInstalled = false;
let snapshotVersion = 0;
let cachedSnapshotVersion = -1;
let cachedSnapshot: PerformanceDiagnosticsSnapshot | null = null;
let notifyQueued = false;

function invalidateSnapshot(): void {
  snapshotVersion += 1;
}

function emit(): void {
  invalidateSnapshot();
  if (notifyQueued || listeners.size === 0) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of listeners) listener();
  });
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(sorted: number[], portion: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * portion) - 1);
  return sorted[Math.max(0, index)];
}

function summarize(values: number[]): PerformanceSummary {
  const sorted = [...values].sort((left, right) => left - right);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    averageMs: round(sorted.length > 0 ? total / sorted.length : 0),
    p50Ms: round(percentile(sorted, 0.5)),
    p95Ms: round(percentile(sorted, 0.95)),
    maximumMs: round(sorted.length > 0 ? sorted[sorted.length - 1] : 0),
  };
}

function safeName(value: string): string {
  return value.replace(/[\\/]/gu, ':').replace(/\s+/gu, ' ').slice(0, 80);
}

function supportsEntryType(type: string): boolean {
  if (typeof PerformanceObserver === 'undefined') return false;
  return (PerformanceObserver.supportedEntryTypes ?? []).includes(type);
}

function allSamples(): PerformanceSample[] {
  const merged: PerformanceSample[] = [];
  for (const bucket of buckets.values()) merged.push(...bucket);
  merged.sort((left, right) => left.sequence - right.sequence);
  return merged;
}

function isFrameMonitorWanted(): boolean {
  return IS_NON_PRODUCTION && (pinnedFrameCapture || frameConsumerTokens.size > 0);
}

function isWindowPausedOrHidden(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.hidden) return true;
  return document.documentElement.classList.contains('animations-paused');
}

function syncFrameLoop(): void {
  const shouldRun = isFrameMonitorWanted() && !isWindowPausedOrHidden();
  if (shouldRun && frameRequest == null && typeof requestAnimationFrame === 'function') {
    previousFrameAt = 0;
    fpsWindowStartAt = 0;
    fpsWindowFrames = 0;
    startedAt ??= new Date().toISOString();
    frameRequest = requestAnimationFrame(frameTick);
    invalidateSnapshot();
  } else if (!shouldRun && frameRequest != null) {
    cancelAnimationFrame(frameRequest);
    frameRequest = null;
    previousFrameAt = 0;
    fpsWindowStartAt = 0;
    fpsWindowFrames = 0;
    currentFps = null;
    invalidateSnapshot();
  }
}

function installVisibilitySync(): void {
  if (visibilitySyncInstalled || typeof window === 'undefined') return;
  visibilitySyncInstalled = true;
  const handleStateChange = () => syncFrameLoop();
  document.addEventListener('visibilitychange', handleStateChange);
  window.addEventListener('focus', handleStateChange);
  window.addEventListener('blur', handleStateChange);
}

export function acquireFrameMonitor(consumerId: string): () => void {
  if (!IS_NON_PRODUCTION) return () => {};
  installVisibilitySync();
  frameConsumerTokens.add(consumerId);
  syncFrameLoop();
  return () => {
    frameConsumerTokens.delete(consumerId);
    syncFrameLoop();
  };
}

export function setIncludeDebugRouteCommits(include: boolean): void {
  includeDebugRouteCommits = include;
  emit();
}

export function recordPerformanceSample(
  category: PerformanceCategory,
  name: string,
  durationMs: number,
  detail?: PerformanceSample['detail'],
): void {
  if (!IS_NON_PRODUCTION && category !== 'launch') return;
  if (!Number.isFinite(durationMs) || durationMs < 0) return;

  const bucket = buckets.get(category) ?? [];
  if (bucket.length === 0) buckets.set(category, bucket);
  sequence += 1;
  bucket.push({
    category,
    name: safeName(name),
    durationMs: round(durationMs),
    timestamp: Date.now(),
    sequence,
    detail,
  });

  const limit = CATEGORY_SAMPLE_LIMITS[category];
  if (bucket.length > limit) {
    const excess = bucket.length - limit;
    bucket.splice(0, excess);
    droppedByCategory.set(category, (droppedByCategory.get(category) ?? 0) + excess);
  }
  emit();
}

export function beginPerformanceSpan(
  category: PerformanceCategory,
  name: string,
  detail?: PerformanceSample['detail'],
): (additionalDetail?: PerformanceSample['detail']) => number {
  if (!IS_NON_PRODUCTION && category !== 'launch') {
    return () => 0;
  }
  const start = performance.now();
  return (additionalDetail) => {
    const duration = performance.now() - start;
    const merged =
      detail || additionalDetail ? { ...detail, ...additionalDetail } : undefined;
    recordPerformanceSample(category, name, duration, merged);
    return duration;
  };
}

export function recordReactCommit(
  id: string,
  phase: 'mount' | 'update' | 'nested-update',
  actualDuration: number,
  baseDuration?: number,
): void {
  if (!IS_NON_PRODUCTION) return;
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  if (!includeDebugRouteCommits && pathname.startsWith('/debug')) {
    return;
  }
  recordPerformanceSample('react', `${id}:${phase}`, actualDuration, {
    route: pathname.replace(/\d+/gu, ':id'),
    baseDurationMs: typeof baseDuration === 'number' ? round(baseDuration) : null,
  });
}

export function recordRouteCommit(
  pathname: string,
  startedAtMs?: number,
): void {
  if (!IS_NON_PRODUCTION) return;
  const routeKey = pathname.replace(/\d+/gu, ':id');
  const duration =
    startedAtMs != null ? round(Math.max(0, performance.now() - startedAtMs)) : null;

  routeSequence += 1;
  routeHistory.push({
    id: routeSequence,
    pathname,
    routeKey,
    durationMs: duration,
    timestamp: Date.now(),
    source: startedAtMs != null ? 'intent' : 'programmatic',
  });
  if (routeHistory.length > ROUTE_HISTORY_LIMIT) {
    routeHistory.splice(0, routeHistory.length - ROUTE_HISTORY_LIMIT);
  }

  if (duration != null) {
    recordPerformanceSample('route', routeKey, duration, {
      pathname: routeKey,
    });
  } else {
    emit();
  }
}

function calibrateDisplayInterval(): void {
  if (displayIntervalMs != null || frameIntervals.length === 0) return;
  const sorted = [...frameIntervals].sort((left, right) => left - right);
  const estimate = percentile(sorted, 0.05);
  displayIntervalMs = Math.min(
    MAXIMUM_DISPLAY_INTERVAL_MS,
    Math.max(MINIMUM_DISPLAY_INTERVAL_MS, estimate || FIXED_FRAME_BUDGET_MS),
  );
  for (const interval of frameIntervals) {
    if (interval <= displayIntervalMs + 1) onDisplayIntervalFrameCount += 1;
  }
  frameIntervals = [];
}

function frameIntervalPercentile(portion: number): number | null {
  let total = 0;
  for (const count of frameHistogram) total += count;
  if (total === 0) return null;
  const target = Math.ceil(total * portion);
  let seen = 0;
  for (let bucket = 0; bucket < frameHistogram.length; bucket += 1) {
    seen += frameHistogram[bucket];
    if (seen >= target) return bucket;
  }
  return frameHistogram.length - 1;
}

function frameTick(now: number): void {
  if (!isFrameMonitorWanted() || isWindowPausedOrHidden()) {
    frameRequest = null;
    previousFrameAt = 0;
    currentFps = null;
    invalidateSnapshot();
    return;
  }

  if (previousFrameAt > 0) {
    const elapsed = now - previousFrameAt;
    if (elapsed > PARKED_COMPOSITOR_MS) {
      ignoredFrameGapCount += 1;
      fpsWindowStartAt = now;
      fpsWindowFrames = 0;
    } else {
      latestFrameIntervalMs = round(elapsed);
      frameCount += 1;
      frameHistogram[Math.min(FRAME_HISTOGRAM_BUCKETS - 1, Math.round(elapsed))] += 1;
      if (elapsed >= LONG_FRAME_MS) longFrameCount += 1;
      if (elapsed <= FIXED_FRAME_BUDGET_MS + 1) onBudgetFrameCount += 1;
      if (displayIntervalMs == null) {
        frameIntervals.push(elapsed);
        if (frameIntervals.length >= FRAME_CALIBRATION_SAMPLES) calibrateDisplayInterval();
      } else if (elapsed <= displayIntervalMs + 1) {
        onDisplayIntervalFrameCount += 1;
      }

      if (fpsWindowStartAt === 0) {
        fpsWindowStartAt = previousFrameAt;
      }
      fpsWindowFrames += 1;
      const fpsElapsed = now - fpsWindowStartAt;
      if (fpsElapsed >= FPS_WINDOW_MS) {
        currentFps = Math.round((fpsWindowFrames * 1_000) / fpsElapsed);
        fpsWindowStartAt = now;
        fpsWindowFrames = 0;
      }

      framesSinceSeriesSample += 1;
      if (framesSinceSeriesSample >= SERIES_FRAME_STRIDE) {
        framesSinceSeriesSample = 0;
        frameIntervalSeries.push({ t: now, intervalMs: round(elapsed) });
        if (frameIntervalSeries.length > SERIES_MAX_POINTS) {
          frameIntervalSeries.splice(0, frameIntervalSeries.length - SERIES_MAX_POINTS);
        }
        const memory = (performance as MemoryPerformance).memory?.usedJSHeapSize;
        if (typeof memory === 'number') {
          memorySeries.push({ t: now, bytes: memory });
          if (memorySeries.length > SERIES_MAX_POINTS) {
            memorySeries.splice(0, memorySeries.length - SERIES_MAX_POINTS);
          }
        }
      }
    }
  }
  previousFrameAt = now;
  invalidateSnapshot();
  frameRequest = requestAnimationFrame(frameTick);
}

function installLongTaskObserver(): void {
  if (longTaskObserver || !supportsEntryType('longtask')) return;
  longTaskObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      recordPerformanceSample('long-task', 'main-thread', entry.duration);
    }
  });
  longTaskObserver.observe({ entryTypes: ['longtask'] });
}

function installInteractionObserver(): void {
  if (interactionObserver || !supportsEntryType('event')) return;
  interactionObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      recordPerformanceSample('interaction', entry.name, entry.duration);
    }
  });
  const init: EventTimingObserverInit = {
    type: 'event',
    buffered: true,
    durationThreshold: INTERACTION_THRESHOLD_MS,
  };
  interactionObserver.observe(init);
}

function installPaintObserver(): void {
  if (paintObserver || !supportsEntryType('paint')) return;
  paintObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      recordPerformanceSample('launch', entry.name, entry.startTime);
    }
  });
  paintObserver.observe({ type: 'paint', buffered: true });
}

function resetSamples(): void {
  const launch = buckets.get('launch');
  const launchDropped = droppedByCategory.get('launch');
  buckets.clear();
  droppedByCategory.clear();
  routeHistory.length = 0;
  if (launch && launch.length > 0) buckets.set('launch', launch);
  if (launchDropped) droppedByCategory.set('launch', launchDropped);
}

function resetFrameState(): void {
  frameCount = 0;
  onBudgetFrameCount = 0;
  onDisplayIntervalFrameCount = 0;
  longFrameCount = 0;
  ignoredFrameGapCount = 0;
  previousFrameAt = 0;
  fpsWindowStartAt = 0;
  fpsWindowFrames = 0;
  currentFps = null;
  latestFrameIntervalMs = null;
  frameIntervals = [];
  frameHistogram = new Uint32Array(FRAME_HISTOGRAM_BUCKETS);
  frameIntervalSeries = [];
  memorySeries = [];
  framesSinceSeriesSample = 0;
  displayIntervalMs = null;
}

export function startPerformanceCapture(): void {
  if (!IS_NON_PRODUCTION) return;
  installVisibilitySync();
  pinnedFrameCapture = true;
  startedAt ??= new Date().toISOString();
  installLongTaskObserver();
  installInteractionObserver();
  syncFrameLoop();
  emit();
}

export function stopPerformanceCapture(): void {
  pinnedFrameCapture = false;
  syncFrameLoop();
  emit();
}

export function clearPerformanceCapture(): void {
  resetSamples();
  resetFrameState();
  startedAt = new Date().toISOString();
  emit();
}

export function getPerformanceDiagnosticsSnapshot(): PerformanceDiagnosticsSnapshot {
  if (cachedSnapshot && cachedSnapshotVersion === snapshotVersion) return cachedSnapshot;

  if (displayIntervalMs == null && frameIntervals.length >= MINIMUM_FRAME_CALIBRATION_SAMPLES) {
    calibrateDisplayInterval();
  }

  const grouped = new Map<string, number[]>();
  let sampleCount = 0;
  for (const bucket of buckets.values()) {
    for (const sample of bucket) {
      sampleCount += 1;
      const key = `${sample.category}:${sample.name}`;
      const values = grouped.get(key) ?? [];
      values.push(sample.durationMs);
      grouped.set(key, values);
    }
  }

  const summaries: Record<string, PerformanceSummary> = {};
  for (const [key, values] of grouped) summaries[key] = summarize(values);

  const droppedSamples: Record<string, number> = {};
  for (const [category, count] of droppedByCategory) {
    if (count > 0) droppedSamples[category] = count;
  }

  const longTasksSupported = supportsEntryType('longtask');
  const longTaskCount = longTasksSupported ? (buckets.get('long-task')?.length ?? 0) : null;
  const memory = (performance as MemoryPerformance).memory?.usedJSHeapSize;
  const samples = allSamples();

  cachedSnapshot = {
    capturing: frameRequest != null,
    pinnedFrameCapture,
    currentFps,
    latestFrameIntervalMs,
    startedAt,
    sampleCount,
    droppedSamples,
    longTaskCount,
    longFrameCount,
    frameCount,
    frameIntervalSeries: [...frameIntervalSeries],
    memorySeries: [...memorySeries],
    frameHistogramBuckets: [...frameHistogram],
    framesWithinBudgetPercent:
      frameCount > 0 ? round((onBudgetFrameCount / frameCount) * 100) : null,
    framesWithinDisplayIntervalPercent:
      frameCount > 0 && displayIntervalMs != null
        ? round((onDisplayIntervalFrameCount / frameCount) * 100)
        : null,
    frameIntervalP95Ms: frameIntervalPercentile(0.95),
    displayIntervalMs: displayIntervalMs == null ? null : round(displayIntervalMs),
    displayHz: displayIntervalMs == null ? null : Math.round(1_000 / displayIntervalMs),
    ignoredFrameGapCount,
    memoryBytes: typeof memory === 'number' ? memory : null,
    capabilities: {
      longTasks: longTasksSupported,
      eventTiming: supportsEntryType('event'),
      paintTiming: supportsEntryType('paint'),
      jsHeap: typeof memory === 'number',
    },
    summaries,
    samples,
    routeHistory: [...routeHistory],
    includeDebugRouteCommits,
  };
  cachedSnapshotVersion = snapshotVersion;
  return cachedSnapshot;
}

export function subscribePerformanceDiagnostics(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function buildSanitizedPerformanceReport(extra: Record<string, unknown> = {}): string {
  const snapshot = getPerformanceDiagnosticsSnapshot();
  const recentSamples = snapshot.samples
    .slice(-250)
    .map(({ category, name, durationMs, timestamp, detail }) => ({
      category,
      name,
      durationMs,
      timestamp,
      detail,
    }));
  return JSON.stringify(
    {
      schemaVersion: 3,
      generatedAt: new Date().toISOString(),
      mode: import.meta.env.MODE,
      timerResolutionNote: 'durations are clamped to the engine timer resolution',
      diagnostics: {
        ...snapshot,
        samples: undefined,
      },
      recentSamples,
      ...extra,
    },
    null,
    2,
  );
}

if (typeof window !== 'undefined' && IS_NON_PRODUCTION) {
  installPaintObserver();
  installLongTaskObserver();
  installInteractionObserver();
  installVisibilitySync();
  window.addEventListener(
    'load',
    () => {
      recordPerformanceSample('launch', 'window-load', performance.now());
    },
    { once: true },
  );
}
