import type { ReactNode } from 'react';
import { cn } from '../../lib/utils_ui';

export interface DebugTableCount {
  table: string;
  rowCount: number;
}

export interface DebugDatabaseInspection {
  databasePath: string;
  exists: boolean;
  dbBytes: number;
  walBytes: number;
  shmBytes: number;
  schemaVersion: number;
  expectedSchemaVersion: number;
  journalMode: string;
  pageSize: number;
  pageCount: number;
  freelistCount: number;
  quickCheckOk: boolean;
  quickCheckDetail: string;
  entriesFtsCount: number;
  tables: DebugTableCount[];
  fixtureImageFiles: number;
  localImageFiles: number;
}

export interface DebugReadonlyQueryResult {
  columns: string[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface DebugResetDatabaseResult {
  mode: string;
  rowsRemoved: number;
  fixtureImagesRemoved: number;
  backupPath: string | null;
  elapsedMs: number;
}

export interface DebugBackupInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  createdAtUnix: number;
  reason: string;
}

export interface DebugBackupResult {
  backup: DebugBackupInfo;
  prunedCount: number;
  elapsedMs: number;
}

export interface DebugRestoreBackupResult {
  backupFileName: string;
  safetyBackupPath: string;
  rowsRestored: number;
  elapsedMs: number;
}

export function formatBytes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = value / 1024;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${date.toTimeString().slice(0, 8)}.${ms}`;
}

export function DebugMetricCard({
  label,
  value,
  subvalue,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  subvalue?: ReactNode;
  tone?: 'default' | 'danger' | 'warn' | 'good';
}) {
  const toneClasses = {
    default: 'border-white/10 bg-black/20 text-[var(--color-text)]',
    danger: 'border-red-500/35 bg-red-500/10 text-red-100',
    warn: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
    good: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100',
  }[tone];

  return (
    <div className={cn('rounded-xl border px-4 py-3', toneClasses)}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--color-text-subtle)]">
        {label}
      </div>
      <div className="mt-1 font-mono text-lg font-semibold leading-snug">{value}</div>
      {subvalue && (
        <div className="mt-0.5 text-xs text-[var(--color-text-muted)]">{subvalue}</div>
      )}
    </div>
  );
}

export function DebugPanelCard({
  title,
  subtitle,
  actions,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'rounded-2xl border border-white/10 bg-[var(--color-surface)] p-5',
        className,
      )}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{title}</h2>
          {subtitle && (
            <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
