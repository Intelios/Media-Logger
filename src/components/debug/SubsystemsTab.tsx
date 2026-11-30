import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import {
  clearImagePrewarmMarkers,
  clearImageServiceCache,
  prewarmImageCache,
  refreshImageServiceStatus,
  useImageServiceStatus,
} from '../../lib/image-service';
import { dbService } from '../../lib/db';
import {
  clearMcpAccessLog,
  getMcpAccessLog,
  getMcpStatus,
  MCP_ACCESS_LOG_CHANGED_EVENT,
  MCP_STATUS_CHANGED_EVENT,
  resyncMcpDatabase,
  setMcpEnabled,
  suspendMcpRuntime,
  type McpAuditEvent,
  type McpStatus,
} from '../../lib/mcp';
import {
  getCoverSearchAvailability,
  getCoverSearchProviderName,
} from '../../lib/cover-search';
import { isCoverArtEnabled } from '../../lib/settings';
import { useDebugStore } from '../../lib/debug-store';
import {
  DebugMetricCard,
  DebugPanelCard,
  formatBytes,
  formatTimestamp,
} from './debug-ui';

const COVER_TYPES = [
  'Movie',
  'Show',
  'K-Drama',
  'Anime',
  'Book',
  'Album',
  'Game',
] as const;

export function SubsystemsTab({
  onNotice,
}: {
  onNotice: (msg: string) => void;
}) {
  const imageStatus = useImageServiceStatus();
  const store = useDebugStore();

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);
  const [mcpAudit, setMcpAudit] = useState<McpAuditEvent[]>([]);

  const loadMcp = useCallback(async () => {
    try {
      const [status, audit] = await Promise.all([
        getMcpStatus(),
        getMcpAccessLog(),
      ]);
      setMcpStatus(status);
      setMcpAudit(audit);
    } catch {
      // Browser-only mode or MCP unavailable.
    }
  }, []);

  useEffect(() => {
    void refreshImageServiceStatus(false).catch(() => {});
    void loadMcp();

    const onStatus = (event: Event) => {
      const custom = event as CustomEvent<McpStatus>;
      if (custom.detail) setMcpStatus(custom.detail);
    };
    const onAudit = () => {
      void getMcpAccessLog()
        .then(setMcpAudit)
        .catch(() => {});
    };
    window.addEventListener(MCP_STATUS_CHANGED_EVENT, onStatus);
    window.addEventListener(MCP_ACCESS_LOG_CHANGED_EVENT, onAudit);
    return () => {
      window.removeEventListener(MCP_STATUS_CHANGED_EVENT, onStatus);
      window.removeEventListener(MCP_ACCESS_LOG_CHANGED_EVENT, onAudit);
    };
  }, [loadMcp]);

  const runImageAction = async (label: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setBusyAction(label);
    try {
      await fn();
    } catch (error) {
      onNotice(`${label} failed: ${String(error)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrewarmAll = async () => {
    await runImageAction('prewarm', async () => {
      clearImagePrewarmMarkers();
      const paths = (await dbService.getAllReferencedCoverPaths()).filter(
        (p) => p && !/^https?:\/\//iu.test(p),
      );
      let generated = 0;
      let cached = 0;
      for (let offset = 0; offset < paths.length; offset += 200) {
        const batch = paths.slice(offset, offset + 200);
        const res = await prewarmImageCache(
          batch.flatMap((imagePath) => [
            { imagePath, variant: 'small' as const },
            { imagePath, variant: 'card' as const },
          ]),
        );
        generated += res.generated;
        cached += res.cached;
      }
      await refreshImageServiceStatus(true);
      onNotice(
        `Prewarmed ${paths.length} covers (${generated} generated, ${cached} already cached).`,
      );
    });
  };

  const coverSearchTraces = useMemo(
    () =>
      [...store.ipcTraces]
        .reverse()
        .filter((item) => item.subsystem === 'cover-search')
        .slice(0, 30),
    [store.ipcTraces],
  );

  const memHits = imageStatus?.memoryHits ?? 0;
  const diskHits = imageStatus?.diskHits ?? 0;
  const generatedCount = imageStatus?.generatedCount ?? 0;
  const totalLookups = memHits + diskHits + generatedCount;
  const hitRatio =
    totalLookups > 0
      ? `${Math.round(((memHits + diskHits) / totalLookups) * 100)}%`
      : '—';

  return (
    <div className="space-y-6">
      {/* Native Image Service */}
      <DebugPanelCard
        title="Native Image Service (media:// Protocol)"
        subtitle={
          imageStatus?.configured
            ? `Protocol base: ${imageStatus.protocolBase} · Recipe v${imageStatus.recipeVersion}`
            : 'Image service has not been initialized yet.'
        }
        actions={
          <>
            <button
              type="button"
              disabled={busyAction != null}
              onClick={() =>
                void runImageAction('refresh', async () => {
                  await refreshImageServiceStatus(false);
                  onNotice('Refreshed in-memory image service counters.');
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
            <button
              type="button"
              disabled={busyAction != null}
              onClick={() =>
                void runImageAction('rescan', async () => {
                  await refreshImageServiceStatus(true);
                  onNotice('Rescanned derivative disk cache.');
                })
              }
              className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              Rescan Disk
            </button>
            <button
              type="button"
              disabled={busyAction != null}
              onClick={() => void handlePrewarmAll()}
              className="rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {busyAction === 'prewarm' ? 'Prewarming…' : 'Prewarm Library'}
            </button>
            <button
              type="button"
              disabled={busyAction != null}
              onClick={() =>
                void runImageAction('clear', async () => {
                  await clearImageServiceCache();
                  clearImagePrewarmMarkers();
                  onNotice('Cleared derivative & palette caches.');
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/20"
            >
              <Trash2 size={13} />
              Clear Derivatives
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <DebugMetricCard
            label="Cache Hit Rate"
            value={hitRatio}
            subvalue={`${memHits} mem · ${diskHits} disk`}
            tone="good"
          />
          <DebugMetricCard
            label="Generated"
            value={generatedCount.toLocaleString()}
            subvalue={`${imageStatus?.notModifiedCount ?? 0} HTTP 304`}
          />
          <DebugMetricCard
            label="Protocol Errors"
            value={imageStatus?.protocolErrors ?? 0}
            tone={(imageStatus?.protocolErrors ?? 0) > 0 ? 'warn' : 'default'}
          />
          <DebugMetricCard
            label="Memory LRU"
            value={formatBytes(imageStatus?.memoryBytes)}
            subvalue={`${imageStatus?.memoryEntries ?? 0} items / ${formatBytes(imageStatus?.memoryLimitBytes)}`}
          />
          <DebugMetricCard
            label="Disk Cache"
            value={formatBytes(imageStatus?.diskBytes)}
            subvalue={`${(imageStatus?.diskEntries ?? 0).toLocaleString()} files / ${formatBytes(imageStatus?.diskLimitBytes)}`}
          />
          <DebugMetricCard
            label="Gen Slots"
            value={`${imageStatus?.availableGenerationSlots ?? 0}/${imageStatus?.generationLimit ?? 2}`}
            subvalue={`${imageStatus?.inFlightGenerations ?? 0} keys in-flight`}
          />
          <DebugMetricCard
            label="Palettes"
            value={(imageStatus?.paletteEntries ?? 0).toLocaleString()}
            subvalue="Extracted cover tints"
          />
          <DebugMetricCard
            label="Source / Staged"
            value={`${imageStatus?.sourceCacheEntries ?? 0} / ${imageStatus?.stagedImports ?? 0}`}
            subvalue="Resolved / staged tokens"
          />
        </div>
      </DebugPanelCard>

      {/* Local MCP Server */}
      <DebugPanelCard
        title="Local MCP Server (127.0.0.1 Read-Only)"
        subtitle={
          mcpStatus?.endpoint
            ? `Endpoint: ${mcpStatus.endpoint} · State: ${mcpStatus.runtimeState}`
            : `State: ${mcpStatus?.runtimeState ?? 'unavailable'}`
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadMcp()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
            {mcpStatus && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void setMcpEnabled(!mcpStatus.enabled)
                      .then((next) => {
                        setMcpStatus(next);
                        onNotice(
                          `MCP server ${next.enabled ? 'enabled' : 'disabled'}.`,
                        );
                      })
                      .catch((e) => onNotice(`MCP toggle failed: ${String(e)}`))
                  }
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
                >
                  {mcpStatus.enabled ? 'Disable MCP' : 'Enable MCP'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void resyncMcpDatabase()
                      .then((next) => {
                        setMcpStatus(next);
                        onNotice('Resynced MCP read-only database pool.');
                      })
                      .catch((e) => onNotice(`MCP resync failed: ${String(e)}`))
                  }
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
                >
                  Resync DB Pool
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void suspendMcpRuntime()
                      .then((next) => {
                        setMcpStatus(next);
                        onNotice('Suspended MCP listener.');
                      })
                      .catch((e) => onNotice(`Suspend failed: ${String(e)}`))
                  }
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
                >
                  Suspend
                </button>
                {mcpAudit.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void clearMcpAccessLog().then(() => {
                        setMcpAudit([]);
                        onNotice('Cleared MCP audit log.');
                      })
                    }
                    className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
                  >
                    Clear Audit Log
                  </button>
                )}
              </>
            )}
          </>
        }
      >
        {mcpStatus ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <DebugMetricCard
                label="Runtime State"
                value={mcpStatus.runtimeState}
                subvalue={mcpStatus.error ?? 'Loopback bearer-only'}
                tone={
                  mcpStatus.runtimeState === 'error'
                    ? 'danger'
                    : mcpStatus.runtimeState === 'running'
                      ? 'good'
                      : 'default'
                }
              />
              <DebugMetricCard
                label="Port"
                value={mcpStatus.port ?? '—'}
                subvalue={mcpStatus.endpoint ?? 'Not listening'}
              />
              <DebugMetricCard
                label="Adult Policy"
                value={mcpStatus.adultMediaIncluded ? 'Included' : 'Excluded'}
                subvalue={`optIn=${String(mcpStatus.adultOptIn)} · global=${String(mcpStatus.globalAdultEnabled)}`}
              />
              <DebugMetricCard
                label="Connections"
                value={mcpStatus.credentials.length}
                subvalue={mcpStatus.lastActivity ?? 'No tool calls yet'}
              />
            </div>

            {mcpAudit.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-black/20 custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#14161c] text-[10px] uppercase text-[var(--color-text-subtle)]">
                    <tr>
                      <th className="px-3 py-2">Timestamp</th>
                      <th className="px-3 py-2">Client</th>
                      <th className="px-3 py-2">Tool</th>
                      <th className="px-3 py-2">Outcome</th>
                      <th className="px-3 py-2 text-right">Rows</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                    {mcpAudit.map((ev, index) => (
                      <tr key={`${ev.timestamp}-${index}`}>
                        <td className="px-3 py-1.5 text-[var(--color-text-subtle)]">
                          {ev.timestamp}
                        </td>
                        <td className="px-3 py-1.5 text-[var(--color-text)]">
                          {ev.connectionLabel}
                        </td>
                        <td className="px-3 py-1.5 text-cyan-300">
                          {ev.toolName}
                        </td>
                        <td className="px-3 py-1.5 text-emerald-300">
                          {ev.outcome}
                        </td>
                        <td className="px-3 py-1.5 text-right text-[var(--color-text-muted)]">
                          {ev.returnedCount ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-[var(--color-text-muted)]">
            MCP status unavailable in browser-only preview.
          </div>
        )}
      </DebugPanelCard>

      {/* Outbound Cover Search & Synopsis Providers */}
      <DebugPanelCard
        title="Cover Search & Metadata Providers"
        subtitle={`Global cover-art feature: ${isCoverArtEnabled() ? 'Enabled' : 'Disabled in Settings'} · All HTTP runs in Rust (reqwest + rustls).`}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            {COVER_TYPES.map((type) => {
              const availability = getCoverSearchAvailability(type);
              const provider = getCoverSearchProviderName(type);
              return (
                <div
                  key={type}
                  className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs"
                >
                  <div className="font-semibold text-[var(--color-text)]">
                    {type}
                  </div>
                  <div className="font-mono text-[11px] text-cyan-300">
                    {provider}
                  </div>
                  <div className="mt-1 font-mono text-[10px] uppercase text-[var(--color-text-muted)]">
                    {availability}
                  </div>
                </div>
              );
            })}
          </div>

          {coverSearchTraces.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-black/20 custom-scrollbar">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#14161c] text-[10px] uppercase text-[var(--color-text-subtle)]">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Command</th>
                    <th className="px-3 py-2">Args (Redacted)</th>
                    <th className="px-3 py-2 text-right">Status / Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono text-[11px]">
                  {coverSearchTraces.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-1.5 text-[var(--color-text-subtle)]">
                        {formatTimestamp(item.timestamp)}
                      </td>
                      <td className="px-3 py-1.5 text-cyan-300">
                        {item.command}
                      </td>
                      <td className="max-w-[320px] truncate px-3 py-1.5 text-[var(--color-text-muted)]">
                        {item.argsPreview ?? '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[var(--color-text)]">
                        {item.status} · {item.durationMs}ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </DebugPanelCard>
    </div>
  );
}
