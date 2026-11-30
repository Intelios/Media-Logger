import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Play, RefreshCw, Trash2 } from 'lucide-react';
import {
  mediaQueryKeys,
  queryClient,
  requestMediaQueryInvalidation,
} from '../../lib/query-client';
import { cn } from '../../lib/utils_ui';
import {
  DebugMetricCard,
  DebugPanelCard,
  formatBytes,
  type DebugDatabaseInspection,
  type DebugReadonlyQueryResult,
} from './debug-ui';

const PRESET_QUERIES: Array<{ label: string; sql: string }> = [
  {
    label: 'Entry counts by type',
    sql: 'SELECT entry_type, COUNT(*) AS total, ROUND(AVG(review_score), 2) AS avg_score FROM entries GROUP BY entry_type ORDER BY total DESC',
  },
  {
    label: 'FTS5 parity check',
    sql: 'SELECT (SELECT COUNT(*) FROM entries) AS entries_count, (SELECT COUNT(*) FROM entries_fts) AS fts_count',
  },
  {
    label: 'Recent 25 entries',
    sql: 'SELECT id, name, entry_type, completion_date, review_score, image_url FROM entries ORDER BY completion_date DESC, id DESC LIMIT 25',
  },
  {
    label: 'Search query plan',
    sql: 'EXPLAIN QUERY PLAN SELECT id, name, entry_type, completion_date FROM entries WHERE completion_date IS NOT NULL ORDER BY completion_date DESC, id DESC LIMIT 101',
  },
  {
    label: 'SQLite indexes',
    sql: "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY tbl_name, name",
  },
];

const REDACTED_STORAGE_SUBSTRINGS = [
  'api-key',
  'apikey',
  'secret',
  'token',
  'credential',
  'client-id',
  'clientid',
];

function isSensitiveStorageKey(key: string): boolean {
  const lower = key.toLowerCase();
  return REDACTED_STORAGE_SUBSTRINGS.some((fragment) => lower.includes(fragment));
}

export function DatabaseStorageTab({
  onNotice,
}: {
  onNotice: (msg: string) => void;
}) {
  const [inspection, setInspection] = useState<DebugDatabaseInspection | null>(null);
  const [sqlInput, setSqlInput] = useState(PRESET_QUERIES[0].sql);
  const [queryResult, setQueryResult] = useState<DebugReadonlyQueryResult | null>(
    null,
  );
  const [queryError, setQueryError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);

  const [cacheVersion, setCacheVersion] = useState(0);
  const [selectedCacheHash, setSelectedCacheHash] = useState<string | null>(null);
  const [storageVersion, setStorageVersion] = useState(0);

  const loadInspection = useCallback(async () => {
    try {
      const next = await invoke<DebugDatabaseInspection>('debug_inspect_database');
      setInspection(next);
    } catch (error) {
      onNotice(`Database inspection failed: ${String(error)}`);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadInspection();
  }, [loadInspection]);

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    return cache.subscribe(() => {
      setCacheVersion((prev) => prev + 1);
    });
  }, []);

  const executeSql = async (sqlToRun = sqlInput) => {
    setRunningSql(true);
    setQueryError(null);
    try {
      const result = await invoke<DebugReadonlyQueryResult>(
        'debug_query_readonly',
        {
          sql: sqlToRun,
          maxRows: 250,
        },
      );
      setQueryResult(result);
    } catch (error) {
      setQueryError(error instanceof Error ? error.message : String(error));
      setQueryResult(null);
    } finally {
      setRunningSql(false);
    }
  };

  const cachedQueries = useMemo(() => {
    void cacheVersion;
    return queryClient.getQueryCache().getAll().map((q) => {
      let approxBytes = 0;
      let preview = 'undefined';
      if (q.state.data !== undefined) {
        try {
          const raw = JSON.stringify(q.state.data);
          approxBytes = raw.length;
          preview = raw.length > 2_500 ? `${raw.slice(0, 2_500)}…` : raw;
        } catch {
          preview = '[Unserializable]';
        }
      }
      return {
        queryHash: q.queryHash,
        queryKey: q.queryKey,
        status: q.state.status,
        isInvalidated: q.state.isInvalidated,
        dataUpdatedAt: q.state.dataUpdatedAt,
        approxBytes,
        preview,
      };
    });
  }, [cacheVersion]);

  const storageEntries = useMemo(() => {
    void storageVersion;
    const rows: Array<{
      store: 'localStorage' | 'sessionStorage';
      key: string;
      value: string;
      sensitive: boolean;
    }> = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      const sensitive = isSensitiveStorageKey(key);
      rows.push({
        store: 'localStorage',
        key,
        value: sensitive ? '[REDACTED CREDENTIAL]' : (localStorage.getItem(key) ?? ''),
        sensitive,
      });
    }
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (!key) continue;
      const sensitive = isSensitiveStorageKey(key);
      rows.push({
        store: 'sessionStorage',
        key,
        value: sensitive
          ? '[REDACTED CREDENTIAL]'
          : (sessionStorage.getItem(key) ?? ''),
        sensitive,
      });
    }
    return rows.sort((a, b) => a.key.localeCompare(b.key));
  }, [storageVersion]);

  const selectedCacheItem =
    cachedQueries.find((item) => item.queryHash === selectedCacheHash) ??
    cachedQueries[0] ??
    null;

  const entriesCount =
    inspection?.tables.find((t) => t.table === 'entries')?.rowCount ?? 0;
  const ftsParityOk =
    !inspection?.exists || inspection.entriesFtsCount === entriesCount;

  return (
    <div className="space-y-6">
      {/* SQLite Metrics & Table Browser */}
      <DebugPanelCard
        title="SQLite File, WAL & Table Inspector"
        subtitle={
          inspection?.databasePath ?? 'Inspecting isolated media_logger.db…'
        }
        actions={
          <button
            type="button"
            onClick={() => void loadInspection()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
          >
            <RefreshCw size={13} />
            Refresh DB Stats
          </button>
        }
      >
        {inspection ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <DebugMetricCard
                label="DB + WAL Size"
                value={formatBytes(inspection.dbBytes + inspection.walBytes)}
                subvalue={`DB ${formatBytes(inspection.dbBytes)} · WAL ${formatBytes(inspection.walBytes)}`}
              />
              <DebugMetricCard
                label="Schema Version"
                value={`v${inspection.schemaVersion} / v${inspection.expectedSchemaVersion}`}
                subvalue={`Journal: ${inspection.journalMode}`}
                tone={
                  inspection.exists &&
                  inspection.schemaVersion !== inspection.expectedSchemaVersion
                    ? 'warn'
                    : 'good'
                }
              />
              <DebugMetricCard
                label="Integrity Check"
                value={inspection.quickCheckOk ? 'OK' : 'FAILED'}
                subvalue={inspection.quickCheckDetail}
                tone={inspection.quickCheckOk ? 'good' : 'danger'}
              />
              <DebugMetricCard
                label="FTS5 Parity"
                value={ftsParityOk ? 'Synced' : 'Drift'}
                subvalue={`entries=${entriesCount} · fts=${inspection.entriesFtsCount}`}
                tone={ftsParityOk ? 'good' : 'warn'}
              />
              <DebugMetricCard
                label="Pages / Freelist"
                value={`${inspection.pageCount.toLocaleString()}`}
                subvalue={`${inspection.freelistCount} free · ${inspection.pageSize}B/pg`}
              />
              <DebugMetricCard
                label="Local Cover Files"
                value={inspection.localImageFiles.toLocaleString()}
                subvalue={`${inspection.fixtureImageFiles.toLocaleString()} synthetic`}
              />
            </div>

            {inspection.tables.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {inspection.tables.map((tbl) => (
                  <button
                    key={tbl.table}
                    type="button"
                    onClick={() => {
                      const previewSql = `SELECT * FROM ${tbl.table} LIMIT 50`;
                      setSqlInput(previewSql);
                      void executeSql(previewSql);
                    }}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-left text-xs transition hover:border-[var(--color-primary)] hover:bg-white/[0.05]"
                  >
                    <span className="truncate font-mono font-medium text-[var(--color-text)]">
                      {tbl.table}
                    </span>
                    <span className="ml-2 shrink-0 font-mono text-[11px] font-bold text-cyan-300">
                      {tbl.rowCount.toLocaleString()}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-[var(--color-text-muted)]">
            Loading SQLite inspection…
          </div>
        )}
      </DebugPanelCard>

      {/* Read-Only SQL Explorer */}
      <DebugPanelCard
        title="Read-Only SQL Explorer"
        subtitle="Enforced read-only at the SQLite engine level (read_only + PRAGMA query_only = ON, 3s timeout, 250-row display cap)."
        actions={
          <button
            type="button"
            disabled={runningSql}
            onClick={() => void executeSql()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
          >
            <Play size={13} />
            {runningSql ? 'Running…' : 'Run Query'}
          </button>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_QUERIES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setSqlInput(preset.sql);
                  void executeSql(preset.sql);
                }}
                className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-[var(--color-text-muted)] hover:bg-white/10 hover:text-white"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <textarea
            value={sqlInput}
            onChange={(event) => setSqlInput(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                void executeSql();
              }
            }}
            rows={3}
            spellCheck={false}
            className="w-full rounded-xl border border-white/10 bg-black/35 p-3 font-mono text-xs text-emerald-200 focus:border-[var(--color-primary)] focus:outline-none"
          />

          {queryError && (
            <div className="rounded-xl border border-red-500/35 bg-red-950/40 px-3.5 py-2.5 font-mono text-xs text-red-200">
              {queryError}
            </div>
          )}

          {queryResult && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                <span className="font-mono">
                  {queryResult.rowCount} row{queryResult.rowCount === 1 ? '' : 's'} in{' '}
                  {queryResult.elapsedMs}ms
                  {queryResult.truncated ? ' (truncated to 250 rows)' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(
                      JSON.stringify(queryResult, null, 2),
                    );
                    onNotice('Copied query result JSON.');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] text-white hover:bg-white/15"
                >
                  <Copy size={11} />
                  Copy JSON
                </button>
              </div>

              <div className="max-h-80 overflow-auto rounded-xl border border-white/10 bg-black/25 custom-scrollbar">
                {queryResult.columns.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--color-text-muted)]">
                    Query returned 0 rows.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#14161c] font-mono text-[10px] uppercase text-[var(--color-text-subtle)]">
                      <tr>
                        {queryResult.columns.map((col) => (
                          <th key={col} className="whitespace-nowrap px-3 py-2">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                      {queryResult.rows.map((row, rowIndex) => (
                        <tr key={rowIndex} className="hover:bg-white/[0.03]">
                          {row.map((cell, cellIndex) => (
                            <td
                              key={cellIndex}
                              className="max-w-[280px] truncate px-3 py-1.5 text-[var(--color-text)]"
                            >
                              {cell === null ? (
                                <span className="italic text-[var(--color-text-subtle)]">
                                  NULL
                                </span>
                              ) : typeof cell === 'object' ? (
                                JSON.stringify(cell)
                              ) : (
                                String(cell)
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </DebugPanelCard>

      {/* TanStack Query Cache + Web Storage */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <DebugPanelCard
          title={`TanStack Query Cache (${cachedQueries.length})`}
          subtitle={`Active scope: ${JSON.stringify(mediaQueryKeys.scope())}`}
          actions={
            <>
              <button
                type="button"
                onClick={() => {
                  requestMediaQueryInvalidation();
                  onNotice('Invalidated all mediaQueryKeys.');
                }}
                className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
              >
                Invalidate All
              </button>
              <button
                type="button"
                onClick={() => {
                  queryClient.clear();
                  setCacheVersion((v) => v + 1);
                  onNotice('Cleared QueryClient cache.');
                }}
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/20"
              >
                Evict All
              </button>
            </>
          }
        >
          {cachedQueries.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--color-text-muted)]">
              Query cache is currently empty.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="max-h-56 space-y-1 overflow-y-auto pr-1 custom-scrollbar">
                {cachedQueries.map((item) => {
                  const active = selectedCacheItem?.queryHash === item.queryHash;
                  return (
                    <div
                      key={item.queryHash}
                      onClick={() => setSelectedCacheHash(item.queryHash)}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition',
                        active
                          ? 'border-[var(--color-primary)] bg-white/10'
                          : 'border-white/10 bg-black/20 hover:bg-white/[0.04]',
                      )}
                    >
                      <div className="min-w-0 flex-1 font-mono text-[11px]">
                        <div className="truncate text-[var(--color-text)]">
                          {JSON.stringify(item.queryKey)}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">
                          {item.status}
                          {item.isInvalidated ? ' · stale/invalidated' : ' · fresh'} · ~
                          {formatBytes(item.approxBytes)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          void queryClient.invalidateQueries({
                            queryKey: item.queryKey,
                          });
                          onNotice('Invalidated selected query key.');
                        }}
                        className="shrink-0 rounded-lg bg-white/10 px-2 py-1 text-[10px] text-white hover:bg-white/20"
                      >
                        Invalidate
                      </button>
                    </div>
                  );
                })}
              </div>

              {selectedCacheItem && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/35 p-3 font-mono text-[11px] text-[var(--color-text-muted)] custom-scrollbar">
                  {selectedCacheItem.preview}
                </pre>
              )}
            </div>
          )}
        </DebugPanelCard>

        <DebugPanelCard
          title={`Web Storage Inspector (${storageEntries.length})`}
          subtitle="localStorage and sessionStorage keys (sensitive API/token keys automatically redacted)."
          actions={
            <button
              type="button"
              onClick={() => setStorageVersion((v) => v + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
          }
        >
          <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
            {storageEntries.map((row) => (
              <div
                key={`${row.store}:${row.key}`}
                className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1 font-mono">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] uppercase text-[var(--color-text-muted)]">
                      {row.store === 'localStorage' ? 'local' : 'session'}
                    </span>
                    <span className="truncate text-[11px] font-semibold text-cyan-200">
                      {row.key}
                    </span>
                  </div>
                  <div className="mt-1 break-all text-[11px] text-[var(--color-text-muted)]">
                    {row.value || '(empty)'}
                  </div>
                </div>
                {!row.sensitive && (
                  <button
                    type="button"
                    onClick={() => {
                      if (row.store === 'localStorage') {
                        localStorage.removeItem(row.key);
                      } else {
                        sessionStorage.removeItem(row.key);
                      }
                      setStorageVersion((v) => v + 1);
                      onNotice(`Removed ${row.store} key "${row.key}".`);
                    }}
                    className="shrink-0 rounded-lg p-1.5 text-[var(--color-text-muted)] hover:bg-red-500/20 hover:text-red-200"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </DebugPanelCard>
      </div>
    </div>
  );
}
