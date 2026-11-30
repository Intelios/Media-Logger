import { useMemo, useState } from 'react';
import { Copy, Pause, Play, Search, Trash2 } from 'lucide-react';
import {
  clearDebugIpcTraces,
  setDebugIpcPaused,
  useDebugStore,
  type DebugIpcSubsystem,
} from '../../lib/debug-store';
import { cn } from '../../lib/utils_ui';
import { DebugPanelCard, formatTimestamp } from './debug-ui';

const SUBSYSTEM_CHIPS: Array<{ id: 'all' | DebugIpcSubsystem; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sql-select', label: 'SQL Select' },
  { id: 'sql-execute', label: 'SQL Exec' },
  { id: 'db-cmd', label: 'DB Cmd' },
  { id: 'image', label: 'Images' },
  { id: 'cover-search', label: 'Covers' },
  { id: 'mcp', label: 'MCP' },
  { id: 'backup', label: 'Backup' },
  { id: 'window', label: 'Window' },
];

export function IpcSqlTab({ onNotice }: { onNotice: (msg: string) => void }) {
  const store = useDebugStore();
  const [subsystem, setSubsystem] = useState<'all' | DebugIpcSubsystem>('all');
  const [minMs, setMinMs] = useState<number>(0);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...store.ipcTraces]
      .reverse()
      .filter((item) => {
        if (subsystem !== 'all' && item.subsystem !== subsystem) return false;
        if (item.durationMs < minMs) return false;
        if (errorsOnly && item.status === 'ok') return false;
        if (!q) return true;
        return (
          item.command.toLowerCase().includes(q) ||
          (item.sql?.toLowerCase().includes(q) ?? false) ||
          (item.argsPreview?.toLowerCase().includes(q) ?? false) ||
          (item.errorMessage?.toLowerCase().includes(q) ?? false) ||
          item.route.toLowerCase().includes(q)
        );
      });
  }, [errorsOnly, minMs, searchQuery, store.ipcTraces, subsystem]);

  const commandAggregates = useMemo(() => {
    const grouped = new Map<
      string,
      { count: number; totalMs: number; maxMs: number; errors: number }
    >();
    for (const item of store.ipcTraces) {
      const current = grouped.get(item.command) ?? {
        count: 0,
        totalMs: 0,
        maxMs: 0,
        errors: 0,
      };
      current.count += 1;
      current.totalMs += item.durationMs;
      current.maxMs = Math.max(current.maxMs, item.durationMs);
      if (item.status !== 'ok') current.errors += 1;
      grouped.set(item.command, current);
    }
    return [...grouped.entries()]
      .sort((a, b) => b[1].totalMs - a[1].totalMs)
      .slice(0, 8);
  }, [store.ipcTraces]);

  const selectedEntry = useMemo(
    () =>
      filtered.find((item) => item.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  return (
    <div className="space-y-5">
      {commandAggregates.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          {commandAggregates.map(([cmd, stat]) => (
            <div
              key={cmd}
              className="rounded-xl border border-white/10 bg-black/20 px-3.5 py-2.5 text-xs"
            >
              <div className="truncate font-mono text-[11px] font-semibold text-cyan-300">
                {cmd}
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-[var(--color-text-muted)]">
                <span>{stat.count} calls</span>
                <span>
                  avg {(stat.totalMs / stat.count).toFixed(1)}ms · max{' '}
                  {stat.maxMs.toFixed(1)}ms
                </span>
              </div>
              {stat.errors > 0 && (
                <div className="mt-0.5 font-mono text-[10px] text-red-300">
                  {stat.errors} error{stat.errors === 1 ? '' : 's'}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <DebugPanelCard
        title="IPC Commands & SQL Statement Trace"
        subtitle="Intercepts every Tauri invoke() and plugin-sql query in development with sanitized parameters, row counts, and timings."
        actions={
          <>
            <button
              type="button"
              onClick={() => setDebugIpcPaused(!store.ipcPaused)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                store.ipcPaused
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-white/5 text-[var(--color-text)] hover:bg-white/10',
              )}
            >
              {store.ipcPaused ? <Play size={13} /> : <Pause size={13} />}
              {store.ipcPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => {
                clearDebugIpcTraces();
                onNotice('Cleared IPC & SQL trace buffer.');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <Trash2 size={13} />
              Clear ({store.ipcTraces.length})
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
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Filter by SQL text, command name, args, or route…"
                className="w-full rounded-xl border border-white/10 bg-black/25 py-1.5 pl-9 pr-3 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-subtle)] focus:border-[var(--color-primary)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1">
              {[0, 10, 50].map((threshold) => (
                <button
                  key={threshold}
                  type="button"
                  onClick={() => setMinMs(threshold)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition',
                    minMs === threshold
                      ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/40'
                      : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                  )}
                >
                  {threshold === 0 ? 'All ms' : `≥${threshold}ms`}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setErrorsOnly(!errorsOnly)}
                className={cn(
                  'rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition',
                  errorsOnly
                    ? 'bg-red-500/25 text-red-200 ring-1 ring-red-400/40'
                    : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                )}
              >
                Errors Only
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SUBSYSTEM_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setSubsystem(chip.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  subsystem === chip.id
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'bg-white/5 text-[var(--color-text-muted)] hover:bg-white/10',
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr]">
            <div className="max-h-[490px] overflow-y-auto rounded-xl border border-white/10 bg-black/20 custom-scrollbar">
              {filtered.length === 0 ? (
                <div className="py-14 text-center text-xs text-[var(--color-text-muted)]">
                  No IPC or SQL calls match the current filters.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#14161c] text-[10px] uppercase tracking-wider text-[var(--color-text-subtle)]">
                    <tr>
                      <th className="px-3 py-2">Time</th>
                      <th className="px-3 py-2">Subsystem</th>
                      <th className="px-3 py-2">Command / SQL</th>
                      <th className="px-3 py-2 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                    {filtered.map((item) => {
                      const active = selectedEntry?.id === item.id;
                      return (
                        <tr
                          key={item.id}
                          onClick={() => setSelectedId(item.id)}
                          className={cn(
                            'cursor-pointer transition',
                            active
                              ? 'bg-white/10'
                              : item.status !== 'ok'
                                ? 'bg-red-500/10 hover:bg-red-500/15'
                                : 'hover:bg-white/[0.04]',
                          )}
                        >
                          <td className="whitespace-nowrap px-3 py-2 text-[var(--color-text-subtle)]">
                            {formatTimestamp(item.timestamp)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-cyan-300">
                            {item.subsystem}
                          </td>
                          <td className="max-w-[340px] truncate px-3 py-2 text-[var(--color-text)]">
                            {item.sql ?? item.command}
                          </td>
                          <td
                            className={cn(
                              'whitespace-nowrap px-3 py-2 text-right font-semibold',
                              item.status !== 'ok'
                                ? 'text-red-300'
                                : item.durationMs >= 50
                                  ? 'text-amber-300'
                                  : 'text-emerald-300',
                            )}
                          >
                            {item.durationMs}ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs">
              {selectedEntry ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-cyan-300">
                      #{selectedEntry.id} · {selectedEntry.command}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          selectedEntry.sql ??
                            JSON.stringify(selectedEntry, null, 2),
                        );
                        onNotice('Copied trace detail to clipboard.');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[10px] font-medium text-white hover:bg-white/15"
                    >
                      <Copy size={11} />
                      Copy
                    </button>
                  </div>

                  <dl className="grid grid-cols-[105px_1fr] gap-y-1 font-mono text-[11px]">
                    <dt className="text-[var(--color-text-muted)]">Status</dt>
                    <dd
                      className={
                        selectedEntry.status === 'ok'
                          ? 'text-emerald-300'
                          : 'text-red-300'
                      }
                    >
                      {selectedEntry.status}
                    </dd>
                    <dt className="text-[var(--color-text-muted)]">Duration</dt>
                    <dd className="text-[var(--color-text)]">
                      {selectedEntry.durationMs} ms
                      {selectedEntry.simulatedDelayMs > 0
                        ? ` (includes +${selectedEntry.simulatedDelayMs}ms sim delay)`
                        : ''}
                    </dd>
                    <dt className="text-[var(--color-text-muted)]">Route</dt>
                    <dd className="text-[var(--color-text)]">
                      {selectedEntry.route}
                    </dd>
                    <dt className="text-[var(--color-text-muted)]">Result</dt>
                    <dd className="break-words text-[var(--color-text)]">
                      {selectedEntry.resultSummary ?? '—'}
                    </dd>
                  </dl>

                  {selectedEntry.sql && (
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-subtle)]">
                        SQL Statement
                      </div>
                      <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-2.5 font-mono text-[11px] text-emerald-200">
                        {selectedEntry.sql}
                      </pre>
                    </div>
                  )}

                  {selectedEntry.argsPreview && (
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-subtle)]">
                        Bound Values / Arguments
                      </div>
                      <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-2.5 font-mono text-[11px] text-[var(--color-text-muted)]">
                        {selectedEntry.argsPreview}
                      </pre>
                    </div>
                  )}

                  {selectedEntry.errorMessage && (
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-red-300">
                        Error
                      </div>
                      <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-red-500/30 bg-red-950/40 p-2.5 font-mono text-[11px] text-red-200">
                        {selectedEntry.errorMessage}
                      </pre>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-12 text-center text-[var(--color-text-muted)]">
                  Select a trace row on the left to inspect its SQL, parameters, and result.
                </div>
              )}
            </div>
          </div>
        </div>
      </DebugPanelCard>
    </div>
  );
}
