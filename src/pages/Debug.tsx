import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Activity,
  Bug,
  Cpu,
  Database,
  Gauge,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import { toggleDebugHud, useDebugStore } from '../lib/debug-store';
import { cn } from '../lib/utils_ui';
import { OverviewTab } from '../components/debug/OverviewTab';
import { ConsoleTab } from '../components/debug/ConsoleTab';
import { IpcSqlTab } from '../components/debug/IpcSqlTab';
import { DatabaseStorageTab } from '../components/debug/DatabaseStorageTab';
import { PerformanceTab } from '../components/debug/PerformanceTab';
import { SubsystemsTab } from '../components/debug/SubsystemsTab';
import { SimulatorsSeederTab } from '../components/debug/SimulatorsSeederTab';

type DebugTabId =
  | 'overview'
  | 'console'
  | 'ipc'
  | 'database'
  | 'performance'
  | 'subsystems'
  | 'simulators';

const DEBUG_TABS: Array<{
  id: DebugTabId;
  label: string;
  icon: typeof Bug;
}> = [
  { id: 'overview', label: 'Overview & Env', icon: Activity },
  { id: 'console', label: 'Console & Errors', icon: Terminal },
  { id: 'ipc', label: 'IPC & SQL Trace', icon: Zap },
  { id: 'database', label: 'Database & Cache', icon: Database },
  { id: 'performance', label: 'Performance & Frames', icon: Gauge },
  { id: 'subsystems', label: 'Native Subsystems', icon: Cpu },
  { id: 'simulators', label: 'Seeder & Simulators', icon: Wrench },
];

function isValidTab(value: string | null): value is DebugTabId {
  return DEBUG_TABS.some((tab) => tab.id === value);
}

export default function DebugPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const store = useDebugStore();
  const [notice, setNotice] = useState<string | null>(null);

  const paramTab = searchParams.get('tab');
  const activeTab: DebugTabId = isValidTab(paramTab) ? paramTab : 'overview';

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectTab = (tab: string) => {
    const valid: DebugTabId = isValidTab(tab) ? tab : 'overview';
    setSearchParams({ tab: valid }, { replace: true });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--color-primary)] to-[var(--color-secondary)] text-white shadow-lg">
            <Bug size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="bg-gradient-to-r from-[var(--color-primary)] to-[var(--color-secondary)] bg-clip-text text-2xl font-bold text-transparent">
                Debug Workbench
              </h1>
              <span className="rounded-full border border-red-400/40 bg-red-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-red-200">
                com.medialogger.dev · Isolated Test Data
              </span>
            </div>
            <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">
              Always-on telemetry, IPC &amp; SQL tracing, read-only SQLite explorer, subsystem diagnostics, and fault simulation.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => toggleDebugHud()}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-[var(--color-text)] transition hover:bg-white/10"
        >
          <Bug size={14} />
          {store.hud.open ? 'Hide Floating HUD' : 'Open Floating HUD'}
        </button>
      </header>

      {notice && (
        <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-2.5 text-xs font-medium text-cyan-100">
          {notice}
        </div>
      )}

      {/* Tab Bar */}
      <nav
        aria-label="Debug sections"
        className="flex flex-wrap gap-1.5 rounded-2xl border border-white/10 bg-[var(--color-surface)] p-1.5"
      >
        {DEBUG_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const badge =
            tab.id === 'console' && store.errorCount > 0
              ? String(store.errorCount)
              : tab.id === 'ipc' && store.ipcTraces.length > 0
                ? String(store.ipcTraces.length)
                : null;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition',
                isActive
                  ? 'bg-[var(--color-primary)] text-white shadow'
                  : 'text-[var(--color-text-muted)] hover:bg-white/5 hover:text-[var(--color-text)]',
              )}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
              {badge && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                    tab.id === 'console' && !isActive
                      ? 'bg-red-500/30 text-red-200'
                      : 'bg-black/25 text-white/90',
                  )}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Active Tab Content */}
      {activeTab === 'overview' && (
        <OverviewTab onNotice={setNotice} onNavigateTab={selectTab} />
      )}
      {activeTab === 'console' && <ConsoleTab onNotice={setNotice} />}
      {activeTab === 'ipc' && <IpcSqlTab onNotice={setNotice} />}
      {activeTab === 'database' && <DatabaseStorageTab onNotice={setNotice} />}
      {activeTab === 'performance' && <PerformanceTab onNotice={setNotice} />}
      {activeTab === 'subsystems' && <SubsystemsTab onNotice={setNotice} />}
      {activeTab === 'simulators' && <SimulatorsSeederTab onNotice={setNotice} />}
    </div>
  );
}
