import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Archive,
  ArchiveRestore,
  DatabaseZap,
  Flame,
  FlaskConical,
  Loader2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '../ConfirmDialog';
import { reportMutationError } from '../MutationErrorToast';
import { dbService } from '../../lib/db';
import {
  clearImagePrewarmMarkers,
  clearImageServiceCache,
  prewarmImageCache,
  refreshImageServiceStatus,
} from '../../lib/image-service';
import { resyncMcpDatabase } from '../../lib/mcp';
import { requestMediaQueryInvalidation } from '../../lib/query-client';
import {
  armDebugRenderCrash,
  resetDebugSimulators,
  updateDebugSimulators,
  updateDebugVisualFlags,
  useDebugStore,
  type DebugSimulatorState,
} from '../../lib/debug-store';
import { cn } from '../../lib/utils_ui';
import {
  DebugMetricCard,
  DebugPanelCard,
  formatBytes,
  type DebugBackupInfo,
  type DebugBackupResult,
  type DebugResetDatabaseResult,
  type DebugRestoreBackupResult,
} from './debug-ui';

interface FixtureProgressEvent {
  phase: string;
  completed: number;
  total: number;
  message: string;
}

interface FixtureResult {
  preset: string;
  entries: number;
  distinctCovers: number;
  localImageFiles: number;
  missingImages: number;
  corruptImages: number;
  profiles: number;
  collections: number;
  collectionItems: number;
  awardCategories: number;
  backlogItems: number;
  bytesWritten: number;
  backupPath: string | null;
  elapsedMs: number;
}

const LATENCY_PRESETS: DebugSimulatorState['artificialLatencyMs'][] = [
  0, 100, 300, 1000, 2500,
];

export function SimulatorsSeederTab({
  onNotice,
}: {
  onNotice: (msg: string) => void;
}) {
  const store = useDebugStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [fixtureProgress, setFixtureProgress] =
    useState<FixtureProgressEvent | null>(null);
  const [fixtureResult, setFixtureResult] = useState<FixtureResult | null>(null);
  const [confirmMode, setConfirmMode] = useState<
    null | 'seed-small' | 'seed-large' | 'synthetic_only' | 'wipe_all'
  >(null);
  const [backups, setBackups] = useState<DebugBackupInfo[]>([]);
  const [backupsLoaded, setBackupsLoaded] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<DebugBackupInfo | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DebugBackupInfo | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void listen<FixtureProgressEvent>('performance-fixture-progress', (event) => {
      setFixtureProgress(event.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const refreshBackups = async () => {
    try {
      const list = await invoke<DebugBackupInfo[]>('debug_list_dev_backups');
      setBackups(list);
      setBackupsLoaded(true);
    } catch {
      setBackupsLoaded(true);
    }
  };

  useEffect(() => {
    void refreshBackups();
  }, []);

  const runManualBackup = async () => {
    setBusy('manual-backup');
    try {
      const db = await dbService.connect();
      const result = await invoke<DebugBackupResult>('debug_backup_dev_database', {
        databaseUrl: db.path,
      });
      await refreshBackups();
      onNotice(
        `Snapshot written: ${result.backup.fileName} (${formatBytes(result.backup.sizeBytes)}) in ${result.elapsedMs}ms.`,
      );
    } catch (error) {
      onNotice(`Backup failed: ${String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const runRestore = async (backup: DebugBackupInfo) => {
    setBusy(`restore-${backup.fileName}`);
    try {
      const db = await dbService.connect();
      const result = await invoke<DebugRestoreBackupResult>('debug_restore_dev_backup', {
        fileName: backup.fileName,
        databaseUrl: db.path,
      });
      setFixtureResult(null);
      requestMediaQueryInvalidation();
      clearImagePrewarmMarkers();
      await clearImageServiceCache().catch(() => {});
      void resyncMcpDatabase().catch(() => {});
      await refreshBackups();
      onNotice(
        `Restored ${result.rowsRestored.toLocaleString()} rows from ${result.backupFileName} in ${result.elapsedMs}ms. A pre-restore snapshot of the replaced state was kept automatically.`,
      );
    } catch (error) {
      onNotice(`Restore failed: ${String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const runDeleteBackup = async (backup: DebugBackupInfo) => {
    setBusy(`delete-${backup.fileName}`);
    try {
      await invoke('debug_delete_dev_backup', { fileName: backup.fileName });
      await refreshBackups();
      onNotice(`Deleted backup ${backup.fileName}.`);
    } catch (error) {
      onNotice(`Backup deletion failed: ${String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const runSeedPreset = async (preset: 'small' | 'large') => {
    setBusy(`seed-${preset}`);
    setFixtureProgress(null);
    setFixtureResult(null);
    try {
      const db = await dbService.connect();
      const result = await invoke<FixtureResult>('generate_performance_fixture', {
        preset,
        databaseUrl: db.path,
      });
      setFixtureResult(result);
      requestMediaQueryInvalidation();
      clearImagePrewarmMarkers();
      void resyncMcpDatabase().catch(() => {});
      void dbService
        .getAllReferencedCoverPaths()
        .then(async (paths) => {
          const local = paths.filter((p) => p && !/^https?:\/\//iu.test(p));
          for (let offset = 0; offset < local.length; offset += 200) {
            const batch = local.slice(offset, offset + 200);
            await prewarmImageCache(
              batch.flatMap((imagePath) => [
                { imagePath, variant: 'small' as const },
                { imagePath, variant: 'card' as const },
              ]),
            );
          }
          await refreshImageServiceStatus(true);
        })
        .catch(() => {});
      await refreshBackups();
      onNotice(
        `Seeded ${result.entries.toLocaleString()} entries and ${result.localImageFiles.toLocaleString()} covers in ${result.elapsedMs}ms.${result.backupPath ? ' Pre-seed snapshot saved to backups.' : ''}`,
      );
    } catch (error) {
      onNotice(`Fixture generation failed: ${String(error)}`);
    } finally {
      setBusy(null);
      setFixtureProgress(null);
    }
  };

  const runDatabaseReset = async (mode: 'synthetic_only' | 'wipe_all') => {
    setBusy(mode);
    try {
      const db = await dbService.connect();
      const res = await invoke<DebugResetDatabaseResult>(
        'debug_reset_dev_database',
        {
          mode,
          databaseUrl: db.path,
        },
      );
      setFixtureResult(null);
      requestMediaQueryInvalidation();
      clearImagePrewarmMarkers();
      await clearImageServiceCache().catch(() => {});
      void resyncMcpDatabase().catch(() => {});
      await refreshBackups();
      onNotice(
        `${mode === 'wipe_all' ? 'Wiped development database' : 'Cleared synthetic fixture data'}: ${res.rowsRemoved.toLocaleString()} rows & ${res.fixtureImagesRemoved.toLocaleString()} fixture covers removed in ${res.elapsedMs}ms.${res.backupPath ? ' Pre-reset snapshot saved to backups.' : ''}`,
      );
    } catch (error) {
      onNotice(`Database reset failed: ${String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Synthetic Corpus & Guarded Dev DB Reset */}
      <DebugPanelCard
        title="Synthetic Library Seeder & Dev Database Reset"
        subtitle="Restricted strictly to com.medialogger.dev debug builds. Replaces or cleans isolated test data without touching production libraries."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={busy != null}
              onClick={() => setConfirmMode('seed-small')}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {busy === 'seed-small' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FlaskConical size={14} />
              )}
              Seed 1,000 Entries (Small)
            </button>

            <button
              type="button"
              disabled={busy != null}
              onClick={() => setConfirmMode('seed-large')}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50"
            >
              {busy === 'seed-large' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <DatabaseZap size={14} />
              )}
              Seed 10,000 Entries (Large)
            </button>

            <button
              type="button"
              disabled={busy != null}
              onClick={() => setConfirmMode('synthetic_only')}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
            >
              <RotateCcw size={14} />
              Clear Synthetic Rows Only
            </button>

            <button
              type="button"
              disabled={busy != null}
              onClick={() => setConfirmMode('wipe_all')}
              className="inline-flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
            >
              <Trash2 size={14} />
              Wipe &amp; Reset Dev DB
            </button>
          </div>

          {fixtureProgress && (
            <div className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs">
              <div className="flex items-center justify-between font-mono">
                <span className="text-[var(--color-text)]">
                  [{fixtureProgress.phase}] {fixtureProgress.message}
                </span>
                <span className="text-cyan-300">
                  {fixtureProgress.completed.toLocaleString()} /{' '}
                  {fixtureProgress.total.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[var(--color-primary)] transition-all"
                  style={{
                    width: `${
                      fixtureProgress.total > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (fixtureProgress.completed / fixtureProgress.total) *
                                100,
                            ),
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {fixtureResult && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <DebugMetricCard
                label="Seeded Entries"
                value={fixtureResult.entries.toLocaleString()}
                subvalue={`${fixtureResult.backlogItems.toLocaleString()} backlog · ${fixtureResult.profiles} profiles`}
                tone="good"
              />
              <DebugMetricCard
                label="Collections / Awards"
                value={`${fixtureResult.collections} / ${fixtureResult.awardCategories}`}
                subvalue={`${fixtureResult.collectionItems.toLocaleString()} collection items`}
              />
              <DebugMetricCard
                label="Generated Cover Files"
                value={fixtureResult.localImageFiles.toLocaleString()}
                subvalue={`${fixtureResult.missingImages} missing · ${fixtureResult.corruptImages} corrupt edge cases`}
              />
              <DebugMetricCard
                label="Bytes / Elapsed"
                value={formatBytes(fixtureResult.bytesWritten)}
                subvalue={`${(fixtureResult.elapsedMs / 1000).toFixed(2)}s total`}
              />
            </div>
          )}
        </div>
      </DebugPanelCard>

      {/* Safety Snapshots */}
      <DebugPanelCard
        title="Development Database Snapshots"
        subtitle="Consistent VACUUM INTO copies. Created automatically before every seed, reset and restore — destructive operations refuse to run when a snapshot cannot be written."
        actions={
          <button
            type="button"
            disabled={busy != null}
            onClick={() => void runManualBackup()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50"
          >
            {busy === 'manual-backup' ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Archive size={13} />
            )}
            Snapshot Now
          </button>
        }
      >
        {!backupsLoaded ? (
          <div className="py-6 text-center text-xs text-[var(--color-text-muted)]">
            Loading snapshots…
          </div>
        ) : backups.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--color-text-muted)]">
            No snapshots yet. The first one is written automatically before the
            next seed or reset — or use Snapshot Now.
          </div>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
            {backups.map((backup) => {
              const created = new Date(backup.createdAtUnix * 1000);
              const ageMs = Date.now() - backup.createdAtUnix * 1000;
              const ageHours = ageMs / 3_600_000;
              const ageLabel =
                ageHours < 1
                  ? `${Math.max(1, Math.round(ageMs / 60_000))}m ago`
                  : ageHours < 48
                    ? `${Math.round(ageHours)}h ago`
                    : `${Math.round(ageHours / 24)}d ago`;
              const rowBusy = busy === `restore-${backup.fileName}` || busy === `delete-${backup.fileName}`;
              return (
                <div
                  key={backup.fileName}
                  className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5"
                >
                  <Archive size={14} className="shrink-0 text-[var(--color-text-muted)]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11px] text-[var(--color-text)]">
                      {backup.fileName}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">
                      {created.toLocaleString()} · {ageLabel} ·{' '}
                      {formatBytes(backup.sizeBytes)} · reason: {backup.reason}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy != null}
                    onClick={() => setRestoreTarget(backup)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    {rowBusy && busy?.startsWith('restore') ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <ArchiveRestore size={12} />
                    )}
                    Restore
                  </button>
                  <button
                    type="button"
                    disabled={busy != null}
                    onClick={() => setDeleteTarget(backup)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--color-text-muted)] hover:bg-white/10 hover:text-red-300 disabled:opacity-50"
                  >
                    {rowBusy && busy?.startsWith('delete') ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Trash2 size={12} />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </DebugPanelCard>

      {/* Fault Injection, Latency & Visual Overlays */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <DebugPanelCard
          title="Latency & Fault Simulators"
          subtitle="Persisted in sessionStorage for the current window session; never affects internal debug_* commands."
          actions={
            <button
              type="button"
              onClick={() => {
                resetDebugSimulators();
                onNotice('Reset all fault and latency simulators.');
              }}
              className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[var(--color-text)] hover:bg-white/10"
            >
              Reset Simulators
            </button>
          }
        >
          <div className="space-y-4 text-xs">
            <div>
              <div className="mb-2 font-semibold text-[var(--color-text)]">
                Artificial IPC &amp; SQL Latency
              </div>
              <div className="grid grid-cols-5 gap-2">
                {LATENCY_PRESETS.map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() =>
                      updateDebugSimulators({ artificialLatencyMs: ms })
                    }
                    className={cn(
                      'rounded-xl border py-2 font-mono font-semibold transition',
                      store.simulators.artificialLatencyMs === ms
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                        : 'border-white/10 bg-black/20 text-[var(--color-text-muted)] hover:bg-white/10',
                    )}
                  >
                    {ms === 0 ? '0ms (Off)' : `+${ms}ms`}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  ['failNextQuery', 'Fail Next SQL Read'],
                  ['failNextMutation', 'Fail Next Mutation'],
                  ['failNextCoverSearch', 'Fail Next Cover Search'],
                ] as const
              ).map(([key, label]) => {
                const active = store.simulators[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => updateDebugSimulators({ [key]: !active })}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left font-semibold transition',
                      active
                        ? 'border-red-400/50 bg-red-500/20 text-red-100'
                        : 'border-white/10 bg-black/20 text-[var(--color-text)] hover:bg-white/[0.06]',
                    )}
                  >
                    <div>{label}</div>
                    <div className="mt-0.5 font-mono text-[10px] opacity-75">
                      {active ? 'ARMED (one-shot)' : 'Disarmed'}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() =>
                  reportMutationError(
                    'Simulated mutation error toast triggered from /debug.',
                    new Error('Simulated constraint violation'),
                  )
                }
                className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 font-semibold text-[var(--color-text)] hover:bg-white/10"
              >
                Trigger MutationErrorToast
              </button>

              <button
                type="button"
                onClick={() => armDebugRenderCrash()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 font-semibold text-red-200 hover:bg-red-500/20"
              >
                <Flame size={13} />
                Trigger RouteErrorBoundary Crash
              </button>
            </div>
          </div>
        </DebugPanelCard>

        <DebugPanelCard
          title="Visual Debug Overlays"
          subtitle="Live DOM inspection layers rendered on cards, grids, and scroll containers."
        >
          <div className="space-y-2 text-xs">
            {(
              [
                [
                  'coverOverlays',
                  'CoverImage Variant & Decode Badges',
                  'Overlay variant, protocol source, natural dimensions, and decode ms on covers.',
                ],
                [
                  'gridOverlays',
                  'VirtualizedCardGrid Inspector',
                  'Show mounted rows/cards, column count, measured row height, and scrollMargin.',
                ],
                [
                  'layoutOutlines',
                  'Scroll Container & Hitbox Outlines',
                  'Draw dashed outlines on <main>, virtualized containers, and interactive elements.',
                ],
                [
                  'forceCoverFallback',
                  'Force Fallback Artwork',
                  'Point every CoverImage at fallback SVG to verify missing-art states.',
                ],
                [
                  'showHudFps',
                  'Corner Pill FPS Readout',
                  'Display live rAF FPS inside the corner DEV pill.',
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
                    'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition',
                    active
                      ? 'border-cyan-400/45 bg-cyan-500/10 text-white'
                      : 'border-white/10 bg-black/20 text-[var(--color-text)] hover:bg-white/[0.04]',
                  )}
                >
                  <div>
                    <div className="font-semibold">{title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                      {desc}
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-lg px-2.5 py-1 font-mono text-[10px] font-bold',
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
        </DebugPanelCard>
      </div>

      <ConfirmDialog
        isOpen={confirmMode != null}
        title={
          confirmMode === 'wipe_all'
            ? 'Wipe Dev Database'
            : confirmMode === 'synthetic_only'
              ? 'Clear Synthetic Data'
              : 'Replace Dev Database With Fixture'
        }
        subject={
          confirmMode === 'wipe_all'
            ? 'Delete all isolated development entries and collections?'
            : confirmMode === 'synthetic_only'
              ? 'Remove synthetic fixture rows and generated cover files?'
              : `Replace isolated dev database with the ${confirmMode === 'seed-large' ? '10,000-entry' : '1,000-entry'} synthetic corpus?`
        }
        tone={confirmMode === 'synthetic_only' ? 'default' : 'danger'}
        confirmLabel={
          confirmMode === 'wipe_all'
            ? 'Wipe Dev Database'
            : confirmMode === 'synthetic_only'
              ? 'Clear Synthetic Data'
              : 'Generate Corpus'
        }
        onClose={() => setConfirmMode(null)}
        onConfirm={async () => {
          if (confirmMode === 'seed-small') await runSeedPreset('small');
          else if (confirmMode === 'seed-large') await runSeedPreset('large');
          else if (confirmMode === 'synthetic_only')
            await runDatabaseReset('synthetic_only');
          else if (confirmMode === 'wipe_all')
            await runDatabaseReset('wipe_all');
        }}
      >
        This affects only the isolated <code className="font-mono">com.medialogger.dev</code>{' '}
        test database and never touches a production Media Logger library. A
        consistent snapshot of the current database is written to the backups
        folder before anything is deleted — the operation refuses to run if
        the snapshot cannot be created.
      </ConfirmDialog>

      <ConfirmDialog
        isOpen={restoreTarget != null}
        title="Restore Database Snapshot"
        subject={`Replace the entire current dev database with ${restoreTarget?.fileName ?? ''}?`}
        tone="danger"
        confirmLabel="Restore Snapshot"
        onClose={() => setRestoreTarget(null)}
        onConfirm={async () => {
          if (restoreTarget) await runRestore(restoreTarget);
        }}
      >
        Every table in the live dev database is replaced with the snapshot's
        contents. A pre-restore snapshot of the current state is written first,
        so this itself stays reversible.
      </ConfirmDialog>

      <ConfirmDialog
        isOpen={deleteTarget != null}
        title="Delete Snapshot"
        subject={`Permanently delete ${deleteTarget?.fileName ?? ''}?`}
        tone="danger"
        confirmLabel="Delete Snapshot"
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) await runDeleteBackup(deleteTarget);
        }}
      >
        Only the snapshot file is removed; the live database is not touched.
      </ConfirmDialog>
    </div>
  );
}
