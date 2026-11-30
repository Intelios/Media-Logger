import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Bug,
  CornerDownLeft,
  CornerDownRight,
  CornerUpRight,
  Database,
  Eye,
  Flame,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  TooltipDetail,
  TooltipTitle,
  useHoverTooltip,
} from '../HoverTooltip';
import { reportMutationError } from '../MutationErrorToast';
import {
  armDebugRenderCrash,
  clearDebugIpcTraces,
  clearDebugLogs,
  markDebugErrorsRead,
  resetDebugSimulators,
  setDebugHudCorner,
  setDebugHudTab,
  setDebugIpcPaused,
  setDebugLogsPaused,
  toggleDebugHud,
  updateDebugSimulators,
  updateDebugVisualFlags,
  useDebugStore,
  type DebugHudCorner,
  type DebugSimulatorState,
} from '../../lib/debug-store';
import {
  acquireFrameMonitor,
  getPerformanceDiagnosticsSnapshot,
} from '../../lib/performance-diagnostics';
import {
  queryClient,
  requestMediaQueryInvalidation,
} from '../../lib/query-client';
import { setAdultMediaEnabled } from '../../lib/settings';
import { useAdultMediaEnabled } from '../../lib/media-config';
import { useTheme } from '../../lib/ThemeContext';
import { useAnimationsPaused } from '../../lib/useAnimationPause';
import { cn } from '../../lib/utils_ui';

export const DEBUG_NAVIGATE_EVENT = 'media-logger:debug-navigate';

export function dispatchDebugNavigate(path = '/debug'): void {
  window.dispatchEvent(
    new CustomEvent<{ path: string }>(DEBUG_NAVIGATE_EVENT, {
      detail: { path },
    }),
  );
}

const LATENCY_OPTIONS: DebugSimulatorState['artificialLatencyMs'][] = [
  0, 100, 300, 1000, 2500,
];

function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toTimeString().slice(0, 8);
}

export default function DebugHud() {
  const store = useDebugStore();
  const { bindTooltip } = useHoverTooltip();
  const adultEnabled = useAdultMediaEnabled();
  const animationsPaused = useAnimationsPaused();
  const { colorTheme, setColorTheme, colorThemes, glassStyle, setGlassStyle } =
    useTheme();

  const [fpsDisplay, setFpsDisplay] = useState<number | null>(null);
  const [feedFilter, setFeedFilter] = useState<'all' | 'errors' | 'ipc'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [cachedQueryCount, setCachedQueryCount] = useState(
    () => queryClient.getQueryCache().getAll().length,
  );
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const shouldSampleFps = store.visualFlags.showHudFps || store.hud.open;

  useEffect(() => {
    if (!shouldSampleFps) {
      setFpsDisplay(null);
      return;
    }
    const release = acquireFrameMonitor('debug-hud');
    const timer = window.setInterval(() => {
      const snap = getPerformanceDiagnosticsSnapshot();
      setFpsDisplay(snap.currentFps);
    }, 500);
    return () => {
      window.clearInterval(timer);
      release();
    };
  }, [shouldSampleFps]);

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    setCachedQueryCount(cache.getAll().length);
    return cache.subscribe(() => {
      setCachedQueryCount(cache.getAll().length);
    });
  }, []);

  useEffect(() => {
    if (!statusNote) return;
    const timer = window.setTimeout(() => setStatusNote(null), 2600);
    return () => window.clearTimeout(timer);
  }, [statusNote]);

  const activeSimulatorsCount = useMemo(() => {
    let count = 0;
    if (store.simulators.artificialLatencyMs > 0) count += 1;
    if (store.simulators.failNextQuery) count += 1;
    if (store.simulators.failNextMutation) count += 1;
    if (store.simulators.failNextCoverSearch) count += 1;
    if (store.visualFlags.forceCoverFallback) count += 1;
    return count;
  }, [store.simulators, store.visualFlags.forceCoverFallback]);

  const combinedFeed = useMemo(() => {
    if (!store.hud.open || store.hud.activeTab !== 'feed') return [];
    const items: Array<
      | { kind: 'log'; key: string; timestamp: number; log: (typeof store.logs)[number] }
      | {
          kind: 'ipc';
          key: string;
          timestamp: number;
          ipc: (typeof store.ipcTraces)[number];
        }
    > = [];

    if (feedFilter !== 'ipc') {
      const logSlice = store.logs.slice(-80);
      for (const log of logSlice) {
        if (feedFilter === 'errors' && log.level !== 'error' && log.level !== 'warn') {
          continue;
        }
        items.push({
          kind: 'log',
          key: `log-${log.id}`,
          timestamp: log.timestamp,
          log,
        });
      }
    }

    if (feedFilter !== 'errors') {
      const ipcSlice = store.ipcTraces.slice(-80);
      for (const ipc of ipcSlice) {
        items.push({
          kind: 'ipc',
          key: `ipc-${ipc.id}`,
          timestamp: ipc.timestamp,
          ipc,
        });
      }
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    return items.slice(0, 80);
  }, [feedFilter, store.hud.activeTab, store.hud.open, store.ipcTraces, store.logs]);

  const cornerPositionClass: Record<DebugHudCorner, string> = {
    'bottom-right': 'bottom-2.5 right-3 items-end',
    'bottom-left': 'bottom-2.5 left-3 items-start',
    'top-right': 'top-3 right-3 items-end',
  };

  const openWebInspector = async () => {
    try {
      const res = await invoke<{ supported: boolean; message: string }>(
        'debug_open_devtools',
      );
      setStatusNote(res.message);
    } catch (error) {
      setStatusNote(error instanceof Error ? error.message : String(error));
    }
  };

  const corner = store.hud.corner;
  const currentPathname =
    typeof window !== 'undefined' ? window.location.pathname : '/';

  return createPortal(
    <div
      className={cn(
        'fixed z-[9500] flex flex-col gap-2 pointer-events-none select-none',
        cornerPositionClass[corner],
        corner === 'bottom-right' && 'development-build-badge-anchor',
      )}
    >
      {store.hud.open && (
        <section
          aria-label="Developer Debug HUD"
          style={{
            backgroundColor: 'rgba(14, 15, 20, 0.94)',
            borderColor: 'var(--color-border)',
          }}
          className={cn(
            'pointer-events-auto flex w-[430px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl',
            corner === 'top-right' && 'order-2',
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 rounded-md bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-red-200 ring-1 ring-red-400/30">
                <Bug size={11} />
                DEV HUD
              </span>
              <span className="truncate font-mono text-[11px] text-[var(--color-text-muted)]">
                {currentPathname}
              </span>
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  ['bottom-left', CornerDownLeft, 'Dock bottom-left'],
                  ['top-right', CornerUpRight, 'Dock top-right'],
                  ['bottom-right', CornerDownRight, 'Dock bottom-right'],
                ] as const
              ).map(([targetCorner, Icon, label]) => (
                <button
                  key={targetCorner}
                  type="button"
                  onClick={() => setDebugHudCorner(targetCorner)}
                  {...bindTooltip(<TooltipTitle>{label}</TooltipTitle>, {
                    immediate: true,
                    width: 'content',
                  })}
                  className={cn(
                    'rounded-lg p-1.5 text-xs transition',
                    corner === targetCorner
                      ? 'bg-white/15 text-white'
                      : 'text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white',
                  )}
                >
                  <Icon size={13} />
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  toggleDebugHud(false);
                  dispatchDebugNavigate('/debug');
                }}
                {...bindTooltip(
                  <>
                    <TooltipTitle>Open Debug Workbench</TooltipTitle>
                    <TooltipDetail>Full /debug page (Cmd/Ctrl+Alt+D)</TooltipDetail>
                  </>,
                  { immediate: true },
                )}
                className="rounded-lg p-1.5 text-[var(--color-text-muted)] transition hover:bg-white/10 hover:text-white"
              >
                <ArrowUpRight size={14} />
              </button>

              <button
                type="button"
                onClick={() => toggleDebugHud(false)}
                {...bindTooltip(
                  <>
                    <TooltipTitle>Minimize HUD</TooltipTitle>
                    <TooltipDetail>Shortcut: Cmd/Ctrl+Shift+D</TooltipDetail>
                  </>,
                  { immediate: true },
                )}
                className="rounded-lg p-1.5 text-[var(--color-text-muted)] transition hover:bg-white/10 hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-4 gap-1 border-b border-white/10 bg-black/20 p-1.5 text-[11px] font-medium">
            {(
              [
                ['feed', 'Live Feed', Terminal],
                ['state', 'Cache & State', Database],
                ['overlays', 'Overlays', Eye],
                ['sim', 'Sim & Tools', Zap],
              ] as const
            ).map(([tabKey, label, Icon]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => {
                  setDebugHudTab(tabKey);
                  if (tabKey === 'feed') markDebugErrorsRead();
                }}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition',
                  store.hud.activeTab === tabKey
                    ? 'bg-[var(--color-primary)] text-white shadow'
                    : 'text-[var(--color-text-muted)] hover:bg-white/5 hover:text-white',
                )}
              >
                <Icon size={12} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {statusNote && (
            <div className="border-b border-white/10 bg-cyan-500/10 px-3.5 py-1.5 text-[11px] text-cyan-200">
              {statusNote}
            </div>
          )}

          {/* Body */}
          <div
            className="custom-scrollbar max-h-[380px] min-h-[270px] overflow-y-auto p-3 select-text"
            style={{ overscrollBehavior: 'contain' }}
          >
            {store.hud.activeTab === 'feed' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['all', `All (${store.logs.length + store.ipcTraces.length})`],
                        ['errors', `Err/Warn (${store.errorCount + store.warnCount})`],
                        ['ipc', `IPC/SQL (${store.ipcTraces.length})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setFeedFilter(id)}
                        className={cn(
                          'rounded-md px-2 py-1 text-[10px] font-semibold transition',
                          feedFilter === id
                            ? 'bg-white/15 text-white'
                            : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !(store.logsPaused || store.ipcPaused);
                        setDebugLogsPaused(next);
                        setDebugIpcPaused(next);
                      }}
                      {...bindTooltip(
                        <TooltipTitle>
                          {store.logsPaused || store.ipcPaused
                            ? 'Resume live capture'
                            : 'Pause live stream'}
                        </TooltipTitle>,
                        { immediate: true, width: 'content' },
                      )}
                      className="rounded-md bg-white/5 p-1.5 text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
                    >
                      {store.logsPaused || store.ipcPaused ? (
                        <Play size={12} />
                      ) : (
                        <Pause size={12} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearDebugLogs();
                        clearDebugIpcTraces();
                      }}
                      {...bindTooltip(<TooltipTitle>Clear feed</TooltipTitle>, {
                        immediate: true,
                        width: 'content',
                      })}
                      className="rounded-md bg-white/5 p-1.5 text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {combinedFeed.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--color-text-muted)]">
                    No events recorded in this filter yet.
                  </div>
                ) : (
                  <div className="space-y-1">
                    {combinedFeed.map((item) => {
                      const isExpanded = expandedId === item.key;
                      if (item.kind === 'log') {
                        const { log } = item;
                        const tone =
                          log.level === 'error'
                            ? 'border-red-500/35 bg-red-500/10 text-red-200'
                            : log.level === 'warn'
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                              : 'border-white/10 bg-white/[0.03] text-[var(--color-text)]';
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : item.key)
                            }
                            className={cn(
                              'w-full rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition hover:brightness-110',
                              tone,
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                              <span className="font-bold uppercase">
                                {log.level} · {log.source}
                                {log.repeatCount > 1 ? ` ×${log.repeatCount}` : ''}
                              </span>
                              <span className="opacity-70">
                                {formatClock(log.timestamp)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11px]">
                              {log.message}
                            </div>
                            {isExpanded && (log.detail || log.stack) && (
                              <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap rounded bg-black/40 p-2 font-mono text-[10px] text-white/80">
                                {[log.detail, log.stack].filter(Boolean).join('\n')}
                              </pre>
                            )}
                          </button>
                        );
                      }

                      const { ipc } = item;
                      const errored = ipc.status !== 'ok';
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() =>
                            setExpandedId(isExpanded ? null : item.key)
                          }
                          className={cn(
                            'w-full rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition hover:bg-white/[0.06]',
                            errored
                              ? 'border-red-500/35 bg-red-500/10 text-red-200'
                              : 'border-white/10 bg-white/[0.025] text-[var(--color-text)]',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                            <span className="truncate font-semibold text-cyan-300">
                              {ipc.subsystem} · {ipc.command}
                            </span>
                            <span
                              className={cn(
                                'shrink-0 font-bold',
                                ipc.durationMs >= 50
                                  ? 'text-amber-300'
                                  : 'text-emerald-300',
                              )}
                            >
                              {ipc.durationMs}ms
                            </span>
                          </div>
                          {ipc.sql && (
                            <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--color-text-muted)]">
                              {ipc.sql}
                            </div>
                          )}
                          {isExpanded && (
                            <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap rounded bg-black/40 p-2 font-mono text-[10px] text-white/80">
                              {[
                                ipc.sql ? `SQL: ${ipc.sql}` : null,
                                ipc.argsPreview ? `Args: ${ipc.argsPreview}` : null,
                                ipc.resultSummary
                                  ? `Result: ${ipc.resultSummary}`
                                  : null,
                                ipc.errorMessage ? `Error: ${ipc.errorMessage}` : null,
                              ]
                                .filter(Boolean)
                                .join('\n')}
                            </pre>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {store.hud.activeTab === 'state' && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">
                      Query Cache
                    </div>
                    <div className="mt-1 font-mono text-base font-bold text-white">
                      {cachedQueryCount} keys
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        requestMediaQueryInvalidation();
                        setStatusNote('Invalidated all mediaQueryKeys.');
                      }}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15"
                    >
                      <RefreshCw size={11} />
                      Invalidate All
                    </button>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">
                      Motion &amp; Worker
                    </div>
                    <div className="mt-1 font-mono text-xs text-white">
                      Anim: {animationsPaused ? 'PAUSED' : 'ACTIVE'}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--color-text-muted)]">
                      Stats: {store.statsWorker.mode}
                      {store.statsWorker.lastDeriveDurationMs != null
                        ? ` (${store.statsWorker.lastDeriveDurationMs}ms)`
                        : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div>
                    <div className="font-medium text-white">Adult Media Filter</div>
                    <div className="text-[11px] text-[var(--color-text-muted)]">
                      Live query-scope visibility toggle
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAdultMediaEnabled(!adultEnabled);
                      requestMediaQueryInvalidation();
                    }}
                    className={cn(
                      'rounded-lg px-3 py-1 text-xs font-semibold transition',
                      adultEnabled
                        ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40'
                        : 'bg-white/10 text-[var(--color-text-muted)]',
                    )}
                  >
                    {adultEnabled ? 'Enabled' : 'Hidden'}
                  </button>
                </div>

                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-white">
                      Theme &amp; Backdrop ({colorTheme.name})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setGlassStyle(glassStyle === 'clear' ? 'default' : 'clear')
                      }
                      className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] text-white hover:bg-white/15"
                    >
                      glass: {glassStyle}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {colorThemes.slice(0, 10).map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => setColorTheme(theme)}
                        {...bindTooltip(<TooltipTitle>{theme.name}</TooltipTitle>, {
                          immediate: true,
                          width: 'content',
                        })}
                        style={{ backgroundColor: theme.primary }}
                        className={cn(
                          'h-5 w-5 rounded-full border transition',
                          colorTheme.id === theme.id
                            ? 'scale-110 border-white ring-2 ring-white/50'
                            : 'border-white/25 opacity-75 hover:opacity-100',
                        )}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {store.hud.activeTab === 'overlays' && (
              <div className="space-y-2 text-xs">
                {(
                  [
                    [
                      'coverOverlays',
                      'Cover Image Badges',
                      'Show variant, protocol source, natural WxH, and decode ms on every CoverImage',
                    ],
                    [
                      'gridOverlays',
                      'Virtualized Grid HUD',
                      'Show mounted rows/cards, column count, row height, and scrollMargin',
                    ],
                    [
                      'layoutOutlines',
                      'Layout & Hitbox Outlines',
                      'Outline main scroll container, virtualized lists, and interactive controls',
                    ],
                    [
                      'forceCoverFallback',
                      'Force Cover Fallbacks',
                      'Render fallback artwork on every CoverImage to test missing-art UI',
                    ],
                    [
                      'showHudFps',
                      'Live FPS in Corner Pill',
                      'Sample rAF FPS while window is focused (auto-pauses on blur)',
                    ],
                  ] as const
                ).map(([flag, title, desc]) => {
                  const active = store.visualFlags[flag];
                  return (
                    <button
                      key={flag}
                      type="button"
                      onClick={() => updateDebugVisualFlags({ [flag]: !active })}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition',
                        active
                          ? 'border-cyan-400/40 bg-cyan-500/10 text-white'
                          : 'border-white/10 bg-white/[0.03] text-[var(--color-text)] hover:bg-white/[0.06]',
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold">{title}</div>
                        <div className="text-[11px] text-[var(--color-text-muted)]">
                          {desc}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold',
                          active
                            ? 'bg-cyan-400/25 text-cyan-200'
                            : 'bg-white/10 text-[var(--color-text-muted)]',
                        )}
                      >
                        {active ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {store.hud.activeTab === 'sim' && (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">
                      Artificial IPC / SQL Latency
                    </span>
                    {activeSimulatorsCount > 0 && (
                      <button
                        type="button"
                        onClick={resetDebugSimulators}
                        className="text-[11px] text-amber-300 hover:underline"
                      >
                        Reset all
                      </button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1">
                    {LATENCY_OPTIONS.map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() =>
                          updateDebugSimulators({ artificialLatencyMs: ms })
                        }
                        className={cn(
                          'rounded-lg py-1 font-mono text-[11px] font-semibold transition',
                          store.simulators.artificialLatencyMs === ms
                            ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/40'
                            : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                        )}
                      >
                        {ms === 0 ? 'Off' : `+${ms}ms`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['failNextQuery', 'Fail Next SQL Read'],
                      ['failNextMutation', 'Fail Next Mutation'],
                      ['failNextCoverSearch', 'Fail Cover Search'],
                    ] as const
                  ).map(([key, label]) => {
                    const armed = store.simulators[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => updateDebugSimulators({ [key]: !armed })}
                        className={cn(
                          'rounded-xl border px-2.5 py-2 text-left text-[11px] font-semibold transition',
                          armed
                            ? 'border-red-400/50 bg-red-500/20 text-red-100'
                            : 'border-white/10 bg-white/[0.03] text-[var(--color-text)] hover:bg-white/[0.06]',
                        )}
                      >
                        {armed ? `ARMED: ${label}` : label}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() =>
                      reportMutationError(
                        'Simulated save failure from Debug HUD.',
                        new Error('SQLITE_BUSY: database is locked (simulated)'),
                      )
                    }
                    className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2 text-left text-[11px] font-semibold text-[var(--color-text)] hover:bg-white/[0.06]"
                  >
                    Test Error Toast
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      toggleDebugHud(false);
                      armDebugRenderCrash();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[11px] font-semibold text-red-200 hover:bg-red-500/20"
                  >
                    <Flame size={12} />
                    Crash Route Boundary
                  </button>

                  <button
                    type="button"
                    onClick={() => void openWebInspector()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-white/10"
                  >
                    <Layers size={12} />
                    Web Inspector
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      toggleDebugHud(false);
                      dispatchDebugNavigate('/debug');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-[11px] font-semibold text-white hover:brightness-110"
                  >
                    Open /debug Workbench
                    <ArrowUpRight size={12} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Collapsed / Anchor DEV Pill */}
      <button
        type="button"
        onClick={(event) => {
          if (event.shiftKey) {
            dispatchDebugNavigate('/debug');
            return;
          }
          toggleDebugHud();
        }}
        {...bindTooltip(
          <>
            <TooltipTitle>Development Build · Isolated Test Data</TooltipTitle>
            <TooltipDetail>
              Click to toggle Debug HUD (Cmd/Ctrl+Shift+D) · Shift+Click for /debug
            </TooltipDetail>
          </>,
        )}
        className={cn(
          'pointer-events-auto inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[10px] font-bold tracking-wider shadow-xl backdrop-blur-md transition hover:brightness-110',
          store.unreadErrorCount > 0
            ? 'border-red-300/70 bg-red-950/95 text-white'
            : 'border-red-300/45 bg-[#5a1414]/90 text-white',
        )}
      >
        <span className="uppercase tracking-widest text-red-200">DEV</span>
        {store.visualFlags.showHudFps && fpsDisplay != null && (
          <>
            <span className="opacity-40">·</span>
            <span className="inline-flex items-center gap-1 text-emerald-200">
              <Activity size={10} />
              {fpsDisplay}fps
            </span>
          </>
        )}
        {store.lastIpcDurationMs != null && (
          <>
            <span className="opacity-40">·</span>
            <span
              className={cn(
                store.lastIpcDurationMs >= 50 ? 'text-amber-200' : 'text-cyan-200',
              )}
            >
              {Math.round(store.lastIpcDurationMs)}ms
            </span>
          </>
        )}
        {activeSimulatorsCount > 0 && (
          <span className="rounded bg-amber-400/25 px-1.5 py-0.5 text-[9px] uppercase text-amber-200">
            SIM {activeSimulatorsCount}
          </span>
        )}
        {store.errorCount > 0 && (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-red-500/40 px-1.5 py-0.5 text-[9px] text-white">
            <AlertCircle size={10} />
            {store.errorCount}
          </span>
        )}
      </button>
    </div>,
    document.body,
  );
}
