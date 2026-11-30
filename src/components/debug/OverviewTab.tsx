import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getName, getTauriVersion, getVersion } from '@tauri-apps/api/app';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import {
  Copy,
  Download,
  ExternalLink,
  Layers,
  RefreshCw,
} from 'lucide-react';
import packageJson from '../../../package.json';
import { getDataDirectory } from '../../lib/settings';
import { useTheme } from '../../lib/ThemeContext';
import { useAnimationsPaused } from '../../lib/useAnimationPause';
import { useAdultMediaEnabled } from '../../lib/media-config';
import { useImageServiceStatus } from '../../lib/image-service';
import { queryClient } from '../../lib/query-client';
import {
  buildFullDebugBundleReport,
  useDebugStore,
} from '../../lib/debug-store';
import {
  DebugMetricCard,
  DebugPanelCard,
  formatBytes,
  type DebugDatabaseInspection,
} from './debug-ui';

interface RuntimeEnvironmentInfo {
  appName: string;
  appVersion: string;
  tauriVersion: string;
  dataDirectory: string;
}

const CSS_TOKEN_NAMES = [
  '--color-primary',
  '--color-secondary',
  '--color-background',
  '--color-background-alt',
  '--color-surface',
  '--color-surface-hover',
  '--color-text',
  '--color-text-muted',
  '--color-border',
] as const;

export function OverviewTab({
  onNotice,
  onNavigateTab,
}: {
  onNotice: (msg: string) => void;
  onNavigateTab: (tab: string) => void;
}) {
  const store = useDebugStore();
  const imageStatus = useImageServiceStatus();
  const animationsPaused = useAnimationsPaused();
  const adultEnabled = useAdultMediaEnabled();
  const { colorTheme, glassStyle } = useTheme();

  const [envInfo, setEnvInfo] = useState<RuntimeEnvironmentInfo | null>(null);
  const [dbInspection, setDbInspection] = useState<DebugDatabaseInspection | null>(null);
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true,
  );
  const [reducedMotion, setReducedMotion] = useState(false);

  const loadOverview = async () => {
    try {
      const [appName, appVersion, tauriVersion, dataDirectory, inspection] =
        await Promise.all([
          getName().catch(() => 'Media Logger Development'),
          getVersion().catch(() => packageJson.version),
          getTauriVersion().catch(() => 'Unavailable'),
          getDataDirectory().catch(() => 'Unavailable'),
          invoke<DebugDatabaseInspection>('debug_inspect_database').catch(() => null),
        ]);
      setEnvInfo({ appName, appVersion, tauriVersion, dataDirectory });
      if (inspection) setDbInspection(inspection);
    } catch (error) {
      onNotice(`Overview refresh failed: ${String(error)}`);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (media) setReducedMotion(media.matches);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const buildBundle = () =>
    buildFullDebugBundleReport({
      environment: {
        appName: envInfo?.appName ?? null,
        appVersion: envInfo?.appVersion ?? packageJson.version,
        tauriVersion: envInfo?.tauriVersion ?? null,
        viteMode: import.meta.env.MODE,
        platform: navigator.platform,
        userAgent: navigator.userAgent,
        theme: colorTheme.id,
        glassStyle,
        adultEnabled,
        reducedMotion,
        windowFocused,
        animationsPaused,
      },
      database: dbInspection
        ? {
            exists: dbInspection.exists,
            dbBytes: dbInspection.dbBytes,
            walBytes: dbInspection.walBytes,
            schemaVersion: dbInspection.schemaVersion,
            expectedSchemaVersion: dbInspection.expectedSchemaVersion,
            journalMode: dbInspection.journalMode,
            quickCheckOk: dbInspection.quickCheckOk,
            tables: dbInspection.tables,
          }
        : null,
      imageCache: imageStatus,
    });

  const handleCopyBundle = async () => {
    await navigator.clipboard.writeText(buildBundle());
    onNotice('Copied sanitized debug bundle JSON to clipboard.');
  };

  const handleSaveBundle = async () => {
    try {
      const target = await save({
        title: 'Save Sanitized Debug Bundle',
        defaultPath: `media-logger-debug-${new Date().toISOString().replace(/[:.]/gu, '-')}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!target) return;
      await writeTextFile(target, buildBundle());
      onNotice(`Saved debug bundle to ${target}`);
    } catch (error) {
      onNotice(`Failed to save debug bundle: ${String(error)}`);
    }
  };

  const handleOpenDevtools = async () => {
    try {
      const res = await invoke<{ supported: boolean; message: string }>(
        'debug_open_devtools',
      );
      onNotice(res.message);
    } catch (error) {
      onNotice(`Could not open Web Inspector: ${String(error)}`);
    }
  };

  const totalEntries =
    dbInspection?.tables.find((item) => item.table === 'entries')?.rowCount ?? 0;
  const cachedQueries = queryClient.getQueryCache().getAll().length;
  const totalImageHits =
    (imageStatus?.memoryHits ?? 0) + (imageStatus?.diskHits ?? 0);
  const totalImageServes =
    totalImageHits + (imageStatus?.generatedCount ?? 0);
  const hitRate =
    totalImageServes > 0
      ? `${Math.round((totalImageHits / totalImageServes) * 100)}%`
      : '—';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <button
          type="button"
          onClick={() => onNavigateTab('console')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="Errors / Warnings"
            value={`${store.errorCount} / ${store.warnCount}`}
            subvalue={`${store.logs.length} log entries buffered`}
            tone={
              store.errorCount > 0
                ? 'danger'
                : store.warnCount > 0
                  ? 'warn'
                  : 'good'
            }
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('ipc')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="IPC & SQL Calls"
            value={store.ipcTraces.length.toLocaleString()}
            subvalue={
              store.lastIpcDurationMs != null
                ? `Last: ${store.lastIpcDurationMs}ms`
                : 'Passive trace active'
            }
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('database')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="SQLite Test DB"
            value={
              dbInspection?.exists
                ? formatBytes(dbInspection.dbBytes + dbInspection.walBytes)
                : 'Not created'
            }
            subvalue={
              dbInspection
                ? `${totalEntries.toLocaleString()} entries · v${dbInspection.schemaVersion}/${dbInspection.expectedSchemaVersion}`
                : 'Inspecting…'
            }
            tone={
              dbInspection && !dbInspection.quickCheckOk ? 'danger' : 'default'
            }
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('database')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="Query Cache"
            value={`${cachedQueries} keys`}
            subvalue={`Adult scope: ${adultEnabled ? 'on' : 'off'}`}
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('subsystems')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="Image Hit Rate"
            value={hitRate}
            subvalue={
              imageStatus
                ? `Disk ${formatBytes(imageStatus.diskBytes)}`
                : 'Unconfigured'
            }
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('performance')}
          className="text-left transition hover:brightness-110"
        >
          <DebugMetricCard
            label="Stats Worker"
            value={store.statsWorker.mode}
            subvalue={
              store.statsWorker.lastDeriveDurationMs != null
                ? `Last derive: ${store.statsWorker.lastDeriveDurationMs}ms`
                : 'Idle until /stats opens'
            }
          />
        </button>
      </div>

      <DebugPanelCard
        title="Runtime, Isolation & Window State"
        subtitle="Isolated com.medialogger.dev environment, native backdrop policy, and diagnostic bundle export."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleOpenDevtools()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <Layers size={13} />
              Open Web Inspector
            </button>
            <button
              type="button"
              onClick={() => void handleCopyBundle()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              <Copy size={13} />
              Copy Sanitized Bundle
            </button>
            <button
              type="button"
              onClick={() => void handleSaveBundle()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <Download size={13} />
              Save JSON Report
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4 text-xs">
            <div className="font-semibold uppercase tracking-wider text-[var(--color-text-subtle)]">
              Build &amp; Platform
            </div>
            <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 font-mono">
              <dt className="text-[var(--color-text-muted)]">App Name</dt>
              <dd className="truncate text-[var(--color-text)]">
                {envInfo?.appName ?? 'Loading…'}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Version / Mode</dt>
              <dd className="text-[var(--color-text)]">
                {envInfo?.appVersion ?? packageJson.version} ({import.meta.env.MODE})
              </dd>
              <dt className="text-[var(--color-text-muted)]">Tauri Runtime</dt>
              <dd className="text-[var(--color-text)]">
                {envInfo?.tauriVersion ?? '—'}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Platform</dt>
              <dd className="truncate text-[var(--color-text)]">
                {navigator.platform} · DPR {window.devicePixelRatio}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Viewport</dt>
              <dd className="text-[var(--color-text)]">
                {window.innerWidth} × {window.innerHeight}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Isolated Data Dir</dt>
              <dd className="flex items-center gap-2 min-w-0 text-[var(--color-text)]">
                <span className="truncate">{envInfo?.dataDirectory ?? '—'}</span>
                {envInfo?.dataDirectory && envInfo.dataDirectory !== 'Unavailable' && (
                  <button
                    type="button"
                    onClick={() => void revealItemInDir(envInfo.dataDirectory)}
                    className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] hover:bg-white/20"
                  >
                    <ExternalLink size={11} />
                  </button>
                )}
              </dd>
            </dl>
          </div>

          <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4 text-xs">
            <div className="font-semibold uppercase tracking-wider text-[var(--color-text-subtle)]">
              Window, Motion &amp; Theme Tokens
            </div>
            <dl className="grid grid-cols-[155px_1fr] gap-y-1.5 font-mono">
              <dt className="text-[var(--color-text-muted)]">Window Focus</dt>
              <dd className="text-[var(--color-text)]">
                {windowFocused
                  ? 'Focused (transparent glass)'
                  : 'Unfocused (opaque GPU-saver)'}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Animations Paused</dt>
              <dd className="text-[var(--color-text)]">
                {animationsPaused ? 'true (paused)' : 'false (active)'}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Reduced Motion</dt>
              <dd className="text-[var(--color-text)]">
                {reducedMotion ? 'reduce' : 'no-preference'}
              </dd>
              <dt className="text-[var(--color-text-muted)]">Theme / Glass</dt>
              <dd className="text-[var(--color-text)]">
                {colorTheme.name} ({colorTheme.id}) · {glassStyle}
              </dd>
            </dl>

            <div className="mt-3 flex flex-wrap gap-2 pt-2 border-t border-white/10">
              {CSS_TOKEN_NAMES.map((token) => (
                <div
                  key={token}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 py-1 font-mono text-[10px] text-[var(--color-text-muted)]"
                >
                  <span
                    className="h-3 w-3 rounded-sm border border-white/25"
                    style={{ backgroundColor: `var(${token})` }}
                  />
                  <span>{token.replace('--color-', '')}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </DebugPanelCard>
    </div>
  );
}
