import { useEffect, useMemo, useState } from 'react';
import { Copy, Pause, Play, Search, Trash2 } from 'lucide-react';
import {
  clearDebugLogs,
  markDebugErrorsRead,
  pushDebugLog,
  setDebugLogsPaused,
  useDebugStore,
  type DebugLogLevel,
  type DebugLogSource,
} from '../../lib/debug-store';
import { cn } from '../../lib/utils_ui';
import { DebugPanelCard, formatTimestamp } from './debug-ui';

const LEVEL_FILTERS: Array<'all' | DebugLogLevel> = [
  'all',
  'error',
  'warn',
  'info',
  'log',
  'debug',
];

const SOURCE_FILTERS: Array<'all' | DebugLogSource> = [
  'all',
  'console',
  'uncaught',
  'unhandled-rejection',
  'mutation-toast',
  'render-crash',
];

export function ConsoleTab({ onNotice }: { onNotice: (msg: string) => void }) {
  const store = useDebugStore();
  const [levelFilter, setLevelFilter] = useState<'all' | DebugLogLevel>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | DebugLogSource>('all');
  const [query, setQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    markDebugErrorsRead();
  }, [store.unreadErrorCount]);

  const filteredLogs = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return [...store.logs]
      .reverse()
      .filter((entry) => {
        if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
        if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
        if (!normalized) return true;
        return (
          entry.message.toLowerCase().includes(normalized) ||
          entry.route.toLowerCase().includes(normalized) ||
          (entry.detail?.toLowerCase().includes(normalized) ?? false) ||
          (entry.stack?.toLowerCase().includes(normalized) ?? false)
        );
      });
  }, [levelFilter, query, sourceFilter, store.logs]);

  const toggleRow = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <DebugPanelCard
      title="Console, Uncaught Exceptions & Error Feed"
      subtitle="Captures console.*, window.onerror, unhandledrejection, MutationErrorToast alerts, and RouteErrorBoundary render crashes."
      actions={
        <>
          <button
            type="button"
            onClick={() => {
              pushDebugLog({
                level: 'warn',
                source: 'console',
                message: '[Debug Test] Sample warning emitted from Console tab',
                detail: JSON.stringify({ sample: true, at: new Date().toISOString() }),
              });
            }}
            className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
          >
            Emit Sample Warn
          </button>
          <button
            type="button"
            onClick={() => setDebugLogsPaused(!store.logsPaused)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
              store.logsPaused
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                : 'border-white/10 bg-white/5 text-[var(--color-text)] hover:bg-white/10',
            )}
          >
            {store.logsPaused ? <Play size={13} /> : <Pause size={13} />}
            {store.logsPaused ? 'Resume' : 'Pause Non-Errors'}
          </button>
          <button
            type="button"
            onClick={() => {
              clearDebugLogs();
              onNotice('Cleared buffered console & error logs.');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
          >
            <Trash2 size={13} />
            Clear ({store.logs.length})
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)]"
            />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search message, stack, payload, or route…"
              className="w-full rounded-xl border border-white/10 bg-black/25 py-1.5 pl-9 pr-3 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-subtle)] focus:border-[var(--color-primary)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {LEVEL_FILTERS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={cn(
                  'rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold uppercase transition',
                  levelFilter === lvl
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                )}
              >
                {lvl}
              </button>
            ))}
          </div>

          <select
            value={sourceFilter}
            onChange={(event) =>
              setSourceFilter(event.target.value as 'all' | DebugLogSource)
            }
            className="rounded-xl border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-[var(--color-text)] focus:outline-none"
          >
            {SOURCE_FILTERS.map((src) => (
              <option key={src} value={src}>
                source: {src}
              </option>
            ))}
          </select>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-black/20 py-14 text-center text-xs text-[var(--color-text-muted)]">
            No log entries match the active filters.
          </div>
        ) : (
          <div className="max-h-[560px] space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
            {filteredLogs.map((entry) => {
              const expanded = expandedIds.has(entry.id);
              const hasExtra = Boolean(entry.detail || entry.stack);
              const badgeClass =
                entry.level === 'error'
                  ? 'bg-red-500/25 text-red-200 border-red-400/40'
                  : entry.level === 'warn'
                    ? 'bg-amber-500/25 text-amber-100 border-amber-400/40'
                    : entry.level === 'info'
                      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/30'
                      : 'bg-white/10 text-[var(--color-text-muted)] border-white/15';

              return (
                <div
                  key={entry.id}
                  className={cn(
                    'rounded-xl border px-3.5 py-2.5 text-xs',
                    entry.level === 'error'
                      ? 'border-red-500/30 bg-red-500/[0.07]'
                      : entry.level === 'warn'
                        ? 'border-amber-500/25 bg-amber-500/[0.06]'
                        : 'border-white/10 bg-black/20',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      onClick={() => hasExtra && toggleRow(entry.id)}
                      className={cn(
                        'min-w-0 flex-1',
                        hasExtra && 'cursor-pointer',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase',
                            badgeClass,
                          )}
                        >
                          {entry.level}
                        </span>
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[var(--color-text-muted)]">
                          {entry.source}
                        </span>
                        <span className="text-[var(--color-text-subtle)]">
                          {entry.route}
                        </span>
                        <span className="text-[var(--color-text-subtle)]">
                          {formatTimestamp(entry.timestamp)}
                        </span>
                        {entry.repeatCount > 1 && (
                          <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">
                            ×{entry.repeatCount}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 break-words font-mono text-xs text-[var(--color-text)]">
                        {entry.message}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasExtra && (
                        <button
                          type="button"
                          onClick={() => toggleRow(entry.id)}
                          className="rounded-lg bg-white/5 px-2 py-1 text-[10px] font-medium text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
                        >
                          {expanded ? 'Hide trace' : 'Details'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(
                            JSON.stringify(entry, null, 2),
                          );
                          onNotice('Copied log entry JSON.');
                        }}
                        className="rounded-lg bg-white/5 p-1.5 text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
                      >
                        <Copy size={12} />
                      </button>
                    </div>
                  </div>

                  {expanded && hasExtra && (
                    <pre className="mt-2.5 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-[var(--color-text-muted)]">
                      {[entry.detail, entry.stack].filter(Boolean).join('\n\n')}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DebugPanelCard>
  );
}
