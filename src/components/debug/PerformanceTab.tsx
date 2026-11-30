import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Pin, RotateCcw } from 'lucide-react';
import {
  acquireFrameMonitor,
  clearPerformanceCapture,
  getPerformanceDiagnosticsSnapshot,
  setIncludeDebugRouteCommits,
  startPerformanceCapture,
  stopPerformanceCapture,
  type PerformanceCategory,
  type PerformanceSummary,
} from '../../lib/performance-diagnostics';
import { cn } from '../../lib/utils_ui';
import {
  DebugMetricCard,
  DebugPanelCard,
  formatBytes,
  formatTimestamp,
} from './debug-ui';

const CATEGORY_ORDER: PerformanceCategory[] = [
  'query',
  'mutation',
  'search',
  'stats',
  'image',
  'route',
  'react',
  'interaction',
  'long-task',
  'launch',
];

const CATEGORY_LABELS: Record<PerformanceCategory, string> = {
  launch: 'Launch',
  route: 'Routes',
  query: 'DB Queries',
  mutation: 'Mutations',
  search: 'Search',
  stats: 'Stats',
  image: 'Images',
  react: 'React Commits',
  'long-task': 'Long Tasks',
  interaction: 'Interactions',
};

export function PerformanceTab({
  onNotice,
}: {
  onNotice: (msg: string) => void;
}) {
  const [snapshot, setSnapshot] = useState(() =>
    getPerformanceDiagnosticsSnapshot(),
  );
  const [selectedCategory, setSelectedCategory] =
    useState<PerformanceCategory>('query');
  const [selectedOperation, setSelectedOperation] = useState<string | null>(null);

  useEffect(() => {
    const release = acquireFrameMonitor('debug-performance-tab');
    const timer = window.setInterval(() => {
      setSnapshot(getPerformanceDiagnosticsSnapshot());
    }, 350);
    return () => {
      window.clearInterval(timer);
      release();
    };
  }, []);

  const groupedByCategory = useMemo(() => {
    const groups = new Map<
      PerformanceCategory,
      Array<[string, PerformanceSummary]>
    >();
    for (const [key, summary] of Object.entries(snapshot.summaries)) {
      const idx = key.indexOf(':');
      const category = key.slice(0, idx) as PerformanceCategory;
      const name = key.slice(idx + 1);
      const list = groups.get(category) ?? [];
      list.push([name, summary]);
      groups.set(category, list);
    }
    return groups;
  }, [snapshot.summaries]);

  const operations = useMemo(() => {
    const list = groupedByCategory.get(selectedCategory) ?? [];
    return [...list].sort((a, b) => b[1].p95Ms - a[1].p95Ms);
  }, [groupedByCategory, selectedCategory]);

  const topBars = useMemo(
    () =>
      operations.slice(0, 10).map(([name, summary]) => ({
        name: name.length > 28 ? `${name.slice(0, 27)}…` : name,
        p50Ms: summary.p50Ms,
        p95Ms: summary.p95Ms,
        maximumMs: summary.maximumMs,
      })),
    [operations],
  );

  const histogramData = useMemo(() => {
    let lastNonZero = 0;
    snapshot.frameHistogramBuckets.forEach((count, bucket) => {
      if (count > 0) lastNonZero = bucket;
    });
    const upper = Math.min(120, Math.max(40, lastNonZero + 4));
    return snapshot.frameHistogramBuckets
      .slice(0, upper + 1)
      .map((count, intervalMs) => ({ intervalMs, count }));
  }, [snapshot.frameHistogramBuckets]);

  const matchingSamples = useMemo(() => {
    return [...snapshot.samples]
      .reverse()
      .filter((sample) => {
        if (sample.category !== selectedCategory) return false;
        if (selectedOperation && sample.name !== selectedOperation) return false;
        return true;
      })
      .slice(0, 80);
  }, [selectedCategory, selectedOperation, snapshot.samples]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <DebugMetricCard
          label="Live FPS"
          value={snapshot.currentFps != null ? `${snapshot.currentFps} fps` : '—'}
          subvalue={
            snapshot.displayHz ? `Calibrated ~${snapshot.displayHz}Hz` : 'Calibrating…'
          }
          tone="good"
        />
        <DebugMetricCard
          label="Frames Sampled"
          value={snapshot.frameCount.toLocaleString()}
          subvalue={`${snapshot.ignoredFrameGapCount} blur gaps ignored`}
        />
        <DebugMetricCard
          label="≤ 16.7ms Budget"
          value={
            snapshot.framesWithinBudgetPercent != null
              ? `${snapshot.framesWithinBudgetPercent}%`
              : '—'
          }
        />
        <DebugMetricCard
          label="≤ Display Cadence"
          value={
            snapshot.framesWithinDisplayIntervalPercent != null
              ? `${snapshot.framesWithinDisplayIntervalPercent}%`
              : '—'
          }
        />
        <DebugMetricCard
          label="Frame P95"
          value={
            snapshot.frameIntervalP95Ms != null
              ? `${snapshot.frameIntervalP95Ms} ms`
              : '—'
          }
        />
        <DebugMetricCard
          label="Long Frames >50ms"
          value={snapshot.longFrameCount}
          tone={snapshot.longFrameCount > 0 ? 'warn' : 'default'}
        />
        <DebugMetricCard
          label="Span Samples"
          value={snapshot.sampleCount.toLocaleString()}
          subvalue="Always-on ring buffer"
        />
        <DebugMetricCard
          label="JS Heap"
          value={
            snapshot.capabilities.jsHeap
              ? formatBytes(snapshot.memoryBytes)
              : 'N/A (WebKit)'
          }
        />
      </div>

      <DebugPanelCard
        title="Frame Pacing & Interval Histogram"
        subtitle="Frame sampling runs automatically while viewing this tab (or when the HUD FPS meter / Pin Frame Capture is enabled) and pauses when the window blurs."
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                if (snapshot.pinnedFrameCapture) {
                  stopPerformanceCapture();
                  onNotice('Unpinned background frame capture.');
                } else {
                  startPerformanceCapture();
                  onNotice('Pinned frame capture across all routes.');
                }
                setSnapshot(getPerformanceDiagnosticsSnapshot());
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                snapshot.pinnedFrameCapture
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-white/5 text-[var(--color-text)] hover:bg-white/10',
              )}
            >
              <Pin size={13} />
              {snapshot.pinnedFrameCapture
                ? 'Frame Capture Pinned'
                : 'Pin Frame Capture'}
            </button>
            <button
              type="button"
              onClick={() => {
                clearPerformanceCapture();
                setSnapshot(getPerformanceDiagnosticsSnapshot());
                onNotice('Reset performance samples and frame counters.');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <RotateCcw size={13} />
              Reset Counters
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <div className="h-56 rounded-xl border border-white/10 bg-black/20 p-3">
            <div className="mb-1 text-xs font-medium text-[var(--color-text-muted)]">
              Frame Interval Over Time (ms)
            </div>
            {snapshot.frameIntervalSeries.length > 1 ? (
              <ResponsiveContainer width="100%" height="88%">
                <AreaChart data={snapshot.frameIntervalSeries}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis dataKey="t" hide />
                  <YAxis
                    width={42}
                    tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'rgba(15,17,22,0.95)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <ReferenceLine
                    y={16.7}
                    stroke="#f59e0b"
                    strokeDasharray="4 4"
                  />
                  <Area
                    type="monotone"
                    dataKey="intervalMs"
                    stroke="var(--color-primary)"
                    fill="var(--color-primary)"
                    fillOpacity={0.2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-44 items-center justify-center text-xs text-[var(--color-text-muted)]">
                Sampling frames…
              </div>
            )}
          </div>

          <div className="h-56 rounded-xl border border-white/10 bg-black/20 p-3">
            <div className="mb-1 text-xs font-medium text-[var(--color-text-muted)]">
              Frame Interval Distribution (ms bucket)
            </div>
            {snapshot.frameCount > 0 ? (
              <ResponsiveContainer width="100%" height="88%">
                <BarChart data={histogramData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="intervalMs"
                    tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 11 }}
                  />
                  <YAxis
                    width={42}
                    tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'rgba(15,17,22,0.95)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="count"
                    fill="var(--color-secondary)"
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-44 items-center justify-center text-xs text-[var(--color-text-muted)]">
                No frame buckets collected yet.
              </div>
            )}
          </div>
        </div>
      </DebugPanelCard>

      {/* Span Categories + Per-Sample Drilldown */}
      <DebugPanelCard
        title="Operation Timings & Per-Sample Drilldown"
        subtitle="Click any operation row to inspect individual recorded spans and their metadata."
        actions={
          selectedCategory === 'react' ? (
            <button
              type="button"
              onClick={() => {
                setIncludeDebugRouteCommits(!snapshot.includeDebugRouteCommits);
                setSnapshot(getPerformanceDiagnosticsSnapshot());
              }}
              className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
            >
              {snapshot.includeDebugRouteCommits
                ? 'Excluding /debug commits: OFF'
                : 'Excluding /debug commits: ON'}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_ORDER.map((cat) => {
              const ops = groupedByCategory.get(cat) ?? [];
              const total = ops.reduce((sum, [, s]) => sum + s.count, 0);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    setSelectedOperation(null);
                  }}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition',
                    selectedCategory === cat
                      ? 'bg-[var(--color-primary)] text-white'
                      : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                  )}
                >
                  {CATEGORY_LABELS[cat]} ({total})
                </button>
              );
            })}
          </div>

          {topBars.length > 0 && (
            <div className="h-56 rounded-xl border border-white/10 bg-black/20 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topBars} layout="vertical">
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis
                    type="number"
                    tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 11 }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={190}
                    tick={{ fill: 'rgba(255,255,255,0.75)', fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'rgba(15,17,22,0.95)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="p50Ms" name="P50 ms" fill="var(--color-primary)" isAnimationActive={false} />
                  <Bar dataKey="p95Ms" name="P95 ms" fill="var(--color-secondary)" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="max-h-80 overflow-y-auto rounded-xl border border-white/10 bg-black/20 custom-scrollbar">
              {operations.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--color-text-muted)]">
                  No spans recorded in {CATEGORY_LABELS[selectedCategory]} yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#14161c] text-[10px] uppercase text-[var(--color-text-subtle)]">
                    <tr>
                      <th className="px-3 py-2">Operation</th>
                      <th className="px-3 py-2 text-right">Count</th>
                      <th className="px-3 py-2 text-right">P50</th>
                      <th className="px-3 py-2 text-right">P95</th>
                      <th className="px-3 py-2 text-right">Max</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                    {operations.map(([name, summary]) => {
                      const active = selectedOperation === name;
                      return (
                        <tr
                          key={name}
                          onClick={() =>
                            setSelectedOperation(active ? null : name)
                          }
                          className={cn(
                            'cursor-pointer transition',
                            active ? 'bg-white/10' : 'hover:bg-white/[0.04]',
                          )}
                        >
                          <td className="px-3 py-2 text-[var(--color-text)]">
                            {name}
                          </td>
                          <td className="px-3 py-2 text-right text-[var(--color-text-muted)]">
                            {summary.count}
                          </td>
                          <td className="px-3 py-2 text-right text-[var(--color-text)]">
                            {summary.p50Ms}ms
                          </td>
                          <td className="px-3 py-2 text-right text-amber-200">
                            {summary.p95Ms}ms
                          </td>
                          <td className="px-3 py-2 text-right text-cyan-200">
                            {summary.maximumMs}ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="max-h-80 overflow-y-auto rounded-xl border border-white/10 bg-black/20 p-3 custom-scrollbar">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--color-text)]">
                  Recent Samples
                  {selectedOperation ? ` · ${selectedOperation}` : ''}
                </span>
                {selectedOperation && (
                  <button
                    type="button"
                    onClick={() => setSelectedOperation(null)}
                    className="text-[11px] text-cyan-300 hover:underline"
                  >
                    Show all in category
                  </button>
                )}
              </div>
              {matchingSamples.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--color-text-muted)]">
                  No individual samples to display.
                </div>
              ) : (
                <div className="space-y-1 font-mono text-[11px]">
                  {matchingSamples.map((sample) => (
                    <div
                      key={sample.sequence}
                      className="rounded-lg border border-white/5 bg-black/30 px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[var(--color-text)]">
                          {sample.name}
                        </span>
                        <span className="shrink-0 text-emerald-300">
                          {sample.durationMs}ms · {formatTimestamp(sample.timestamp)}
                        </span>
                      </div>
                      {sample.detail && (
                        <div className="mt-0.5 truncate text-[10px] text-[var(--color-text-muted)]">
                          {JSON.stringify(sample.detail)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </DebugPanelCard>

      {/* Navigation History */}
      <DebugPanelCard
        title={`Route Navigation History (${snapshot.routeHistory.length})`}
        subtitle="Tracks both pointer-intent navigations (with click-to-paint latency) and programmatic navigate() transitions."
      >
        {snapshot.routeHistory.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--color-text-muted)]">
            Navigate between pages to populate route history.
          </div>
        ) : (
          <div className="max-h-52 overflow-y-auto rounded-xl border border-white/10 bg-black/20 custom-scrollbar">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#14161c] text-[10px] uppercase text-[var(--color-text-subtle)]">
                <tr>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Pathname</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2 text-right">Commit Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                {[...snapshot.routeHistory].reverse().map((nav) => (
                  <tr key={nav.id}>
                    <td className="px-3 py-1.5 text-[var(--color-text-subtle)]">
                      {formatTimestamp(nav.timestamp)}
                    </td>
                    <td className="px-3 py-1.5 text-[var(--color-text)]">
                      {nav.pathname}
                    </td>
                    <td className="px-3 py-1.5 text-cyan-300">{nav.source}</td>
                    <td className="px-3 py-1.5 text-right text-emerald-300">
                      {nav.durationMs != null ? `${nav.durationMs}ms` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DebugPanelCard>
    </div>
  );
}
