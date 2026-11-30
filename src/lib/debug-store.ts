import { useSyncExternalStore } from 'react';
import { buildSanitizedPerformanceReport } from './performance-diagnostics';

export type DebugLogLevel = 'error' | 'warn' | 'info' | 'log' | 'debug';
export type DebugLogSource =
  | 'console'
  | 'uncaught'
  | 'unhandled-rejection'
  | 'mutation-toast'
  | 'render-crash';

export interface DebugLogEntry {
  id: number;
  timestamp: number;
  level: DebugLogLevel;
  source: DebugLogSource;
  message: string;
  detail: string | null;
  stack: string | null;
  route: string;
  repeatCount: number;
}

export type DebugIpcSubsystem =
  | 'sql-select'
  | 'sql-execute'
  | 'db-cmd'
  | 'image'
  | 'cover-search'
  | 'mcp'
  | 'backup'
  | 'window'
  | 'other';

export interface DebugIpcTraceEntry {
  id: number;
  timestamp: number;
  command: string;
  subsystem: DebugIpcSubsystem;
  durationMs: number;
  status: 'ok' | 'error' | 'simulated-error';
  simulatedDelayMs: number;
  sql: string | null;
  argsPreview: string | null;
  resultSummary: string | null;
  errorMessage: string | null;
  route: string;
}

export interface DebugSimulatorState {
  artificialLatencyMs: 0 | 100 | 300 | 1000 | 2500;
  failNextQuery: boolean;
  failNextMutation: boolean;
  failNextCoverSearch: boolean;
}

export interface DebugVisualFlags {
  coverOverlays: boolean;
  gridOverlays: boolean;
  layoutOutlines: boolean;
  forceCoverFallback: boolean;
  showHudFps: boolean;
}

export type DebugHudCorner = 'bottom-right' | 'bottom-left' | 'top-right';

export interface DebugHudState {
  open: boolean;
  corner: DebugHudCorner;
  activeTab: 'feed' | 'state' | 'overlays' | 'sim';
}

export interface DebugStatsWorkerInfo {
  mode: 'initializing' | 'worker' | 'synchronous';
  activeYear: string | null;
  entryCount: number;
  lastDeriveDurationMs: number | null;
  lastUpdatedAt: number | null;
  lastError: string | null;
}

export interface DebugStoreSnapshot {
  logs: DebugLogEntry[];
  ipcTraces: DebugIpcTraceEntry[];
  errorCount: number;
  warnCount: number;
  unreadErrorCount: number;
  lastIpcDurationMs: number | null;
  lastIpcCommand: string | null;
  logsPaused: boolean;
  ipcPaused: boolean;
  simulators: DebugSimulatorState;
  visualFlags: DebugVisualFlags;
  hud: DebugHudState;
  statsWorker: DebugStatsWorkerInfo;
  pendingCrashTrigger: boolean;
}

type Listener = () => void;

const IS_NON_PRODUCTION = import.meta.env.MODE !== 'production';
const LOG_RING_LIMIT = 500;
const IPC_RING_LIMIT = 600;
const SIMULATOR_STORAGE_KEY = 'media-logger-debug-simulators';
const VISUAL_FLAGS_STORAGE_KEY = 'media-logger-debug-visual-flags';
const HUD_CORNER_STORAGE_KEY = 'media-logger-debug-hud-corner';

const DEFAULT_SIMULATORS: DebugSimulatorState = {
  artificialLatencyMs: 0,
  failNextQuery: false,
  failNextMutation: false,
  failNextCoverSearch: false,
};

const DEFAULT_VISUAL_FLAGS: DebugVisualFlags = {
  coverOverlays: false,
  gridOverlays: false,
  layoutOutlines: false,
  forceCoverFallback: false,
  showHudFps: true,
};

const REDACTED_KEY_FRAGMENTS = [
  'token',
  'apikey',
  'api_key',
  'secret',
  'password',
  'authorization',
  'clientid',
  'client_id',
  'credential',
];

function isSensitiveFieldKey(key: string): boolean {
  const lower = key.toLowerCase();
  return REDACTED_KEY_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

const MUTATING_DB_COMMANDS = new Set([
  'database_add_collection_items',
  'database_reorder_collection_items',
  'database_reorder_collections',
  'database_reorder_award_categories',
  'database_create_award_year',
  'database_delete_award_template',
  'database_reorder_backlog_items',
  'database_import_backup',
  'stage_cover_import',
  'commit_cover_import',
  'move_images_to_trash',
]);

const COVER_SEARCH_COMMANDS = new Set([
  'cover_search',
  'cover_stage_from_url',
  'media_synopsis',
]);

const IGNORED_IPC_PREFIXES = [
  'debug_',
  'plugin:event|',
  'plugin:window|',
  'plugin:webview|',
];

const listeners = new Set<Listener>();
const visualListeners = new Set<Listener>();
let logSequence = 0;
let ipcSequence = 0;
let logs: DebugLogEntry[] = [];
let ipcTraces: DebugIpcTraceEntry[] = [];
let errorCount = 0;
let warnCount = 0;
let unreadErrorCount = 0;
let lastIpcDurationMs: number | null = null;
let lastIpcCommand: string | null = null;
let logsPaused = false;
let ipcPaused = false;
let pendingCrashTrigger = false;
let simulators: DebugSimulatorState = { ...DEFAULT_SIMULATORS };
let visualFlags: DebugVisualFlags = { ...DEFAULT_VISUAL_FLAGS };
let hud: DebugHudState = {
  open: false,
  corner: 'bottom-right',
  activeTab: 'feed',
};
let statsWorker: DebugStatsWorkerInfo = {
  mode: 'initializing',
  activeYear: null,
  entryCount: 0,
  lastDeriveDurationMs: null,
  lastUpdatedAt: null,
  lastError: null,
};

const EMPTY_LOGS: DebugLogEntry[] = [];
const EMPTY_IPC: DebugIpcTraceEntry[] = [];
const STATIC_PROD_SNAPSHOT: DebugStoreSnapshot = {
  logs: EMPTY_LOGS,
  ipcTraces: EMPTY_IPC,
  errorCount: 0,
  warnCount: 0,
  unreadErrorCount: 0,
  lastIpcDurationMs: null,
  lastIpcCommand: null,
  logsPaused: false,
  ipcPaused: false,
  simulators: DEFAULT_SIMULATORS,
  visualFlags: DEFAULT_VISUAL_FLAGS,
  hud: { open: false, corner: 'bottom-right', activeTab: 'feed' },
  statsWorker: {
    mode: 'initializing',
    activeYear: null,
    entryCount: 0,
    lastDeriveDurationMs: null,
    lastUpdatedAt: null,
    lastError: null,
  },
  pendingCrashTrigger: false,
};
const NOOP_UNSUBSCRIBE = () => {};
const SUBSCRIBE_NOOP = () => NOOP_UNSUBSCRIBE;

let installed = false;
let inConsoleHook = false;
let notifyQueued = false;
let snapshotVersion = 0;
let cachedVersion = -1;
let cachedSnapshot: DebugStoreSnapshot | null = null;

function loadSessionJson<T extends object>(key: string, fallback: T): T {
  if (!IS_NON_PRODUCTION || typeof sessionStorage === 'undefined') {
    return { ...fallback };
  }
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return { ...fallback };
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return { ...fallback };
  }
}

function saveSessionJson(key: string, value: unknown): void {
  if (!IS_NON_PRODUCTION || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in debug persistence.
  }
}

function loadHudCorner(): DebugHudCorner {
  if (!IS_NON_PRODUCTION || typeof localStorage === 'undefined') {
    return 'bottom-right';
  }
  const stored = localStorage.getItem(HUD_CORNER_STORAGE_KEY);
  if (stored === 'bottom-left' || stored === 'top-right' || stored === 'bottom-right') {
    return stored;
  }
  return 'bottom-right';
}

function applyVisualDomAttributes(): void {
  if (!IS_NON_PRODUCTION || typeof document === 'undefined') return;
  const root = document.documentElement;
  if (visualFlags.layoutOutlines) {
    root.setAttribute('data-debug-outlines', 'true');
  } else {
    root.removeAttribute('data-debug-outlines');
  }
  if (visualFlags.coverOverlays) {
    root.setAttribute('data-debug-covers', 'true');
  } else {
    root.removeAttribute('data-debug-covers');
  }
  if (visualFlags.gridOverlays) {
    root.setAttribute('data-debug-grids', 'true');
  } else {
    root.removeAttribute('data-debug-grids');
  }
}

function emit(): void {
  snapshotVersion += 1;
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of listeners) listener();
  });
}

function emitVisualFlags(): void {
  applyVisualDomAttributes();
  for (const listener of visualListeners) listener();
  emit();
}

function currentRoute(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value.length > 320 ? `${value.slice(0, 320)}… (${value.length} chars)` : value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (depth >= 3) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }
  if (Array.isArray(value)) {
    const slice = value.slice(0, 12).map((item) => sanitizeValue(item, depth + 1));
    if (value.length > 12) slice.push(`… +${value.length - 12} more`);
    return slice;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [key, item] of entries.slice(0, 16)) {
      if (isSensitiveFieldKey(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeValue(item, depth + 1);
      }
    }
    if (entries.length > 16) {
      out.__truncatedKeys = entries.length - 16;
    }
    return out;
  }
  return String(value);
}

function stringifyCompact(value: unknown, maxLen = 600): string | null {
  if (value === undefined) return null;
  try {
    const sanitized = sanitizeValue(value);
    const serialized =
      typeof sanitized === 'string' ? sanitized : JSON.stringify(sanitized);
    if (!serialized) return null;
    return serialized.length > maxLen ? `${serialized.slice(0, maxLen)}…` : serialized;
  } catch {
    return '[Unserializable]';
  }
}

function formatConsoleArgs(args: unknown[]): {
  message: string;
  detail: string | null;
  stack: string | null;
} {
  let stack: string | null = null;
  const parts: string[] = [];
  const structured: unknown[] = [];

  for (const arg of args) {
    if (arg instanceof Error) {
      parts.push(arg.message || arg.name);
      stack ??= arg.stack ?? null;
    } else if (typeof arg === 'string') {
      parts.push(arg);
    } else if (typeof arg === 'number' || typeof arg === 'boolean' || arg == null) {
      parts.push(String(arg));
    } else {
      const compact = stringifyCompact(arg, 240);
      if (compact) parts.push(compact);
      structured.push(sanitizeValue(arg));
    }
  }

  const message = (parts.join(' ').trim() || '(empty log)').slice(0, 500);
  const detail =
    structured.length > 0 ? stringifyCompact(structured, 1_500) : null;
  return { message, detail, stack };
}

export function pushDebugLog(input: {
  level: DebugLogLevel;
  source: DebugLogSource;
  message: string;
  detail?: string | null;
  stack?: string | null;
}): void {
  if (!IS_NON_PRODUCTION) return;
  if (logsPaused && input.level !== 'error') return;

  const route = currentRoute();
  const normalizedMessage = input.message.trim().slice(0, 500) || '(empty)';
  const detail = input.detail ?? null;
  const stack = input.stack ?? null;

  if (input.level === 'error') {
    errorCount += 1;
    unreadErrorCount += 1;
  } else if (input.level === 'warn') {
    warnCount += 1;
  }

  const previous = logs[logs.length - 1];
  if (
    previous &&
    previous.level === input.level &&
    previous.source === input.source &&
    previous.message === normalizedMessage &&
    previous.detail === detail
  ) {
    logs[logs.length - 1] = {
      ...previous,
      timestamp: Date.now(),
      repeatCount: previous.repeatCount + 1,
    };
    emit();
    return;
  }

  logSequence += 1;
  logs.push({
    id: logSequence,
    timestamp: Date.now(),
    level: input.level,
    source: input.source,
    message: normalizedMessage,
    detail,
    stack,
    route,
    repeatCount: 1,
  });

  if (logs.length > LOG_RING_LIMIT) {
    logs = logs.slice(logs.length - LOG_RING_LIMIT);
  }
  emit();
}

function classifyCommand(cmd: string): DebugIpcSubsystem {
  if (cmd === 'plugin:sql|select') return 'sql-select';
  if (cmd === 'plugin:sql|execute' || cmd === 'plugin:sql|load' || cmd === 'plugin:sql|close') {
    return 'sql-execute';
  }
  if (cmd.startsWith('database_') || cmd === 'generate_performance_fixture') {
    return 'db-cmd';
  }
  if (
    cmd.includes('image_service') ||
    cmd === 'prewarm_image_cache' ||
    cmd === 'cover_palettes' ||
    cmd.endsWith('_cover_import') ||
    cmd === 'list_asset_images' ||
    cmd === 'move_images_to_trash'
  ) {
    return 'image';
  }
  if (COVER_SEARCH_COMMANDS.has(cmd)) return 'cover-search';
  if (cmd.startsWith('mcp_')) return 'mcp';
  if (cmd.includes('backup')) return 'backup';
  if (cmd === 'apply_glass_style') return 'window';
  return 'other';
}

function shouldIgnoreIpcCommand(cmd: string): boolean {
  return IGNORED_IPC_PREFIXES.some((prefix) => cmd.startsWith(prefix));
}

function summarizeIpcResult(cmd: string, result: unknown): string | null {
  if (result == null) return 'void';
  if (Array.isArray(result)) {
    return `${result.length} row${result.length === 1 ? '' : 's'}`;
  }
  if (typeof result === 'object') {
    const record = result as Record<string, unknown>;
    if (cmd === 'plugin:sql|execute' && typeof record.rowsAffected === 'number') {
      return `${record.rowsAffected} affected`;
    }
    if (cmd === 'mcp_create_credential') {
      return 'credential created [token redacted]';
    }
    return stringifyCompact(record, 240);
  }
  return stringifyCompact(result, 240);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function installConsoleAndErrorHooks(): void {
  const rawError = console.error.bind(console);
  const rawWarn = console.warn.bind(console);
  const rawInfo = console.info.bind(console);
  const rawLog = console.log.bind(console);
  const rawDebug = console.debug.bind(console);

  const wrap =
    (level: DebugLogLevel, original: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      original(...args);
      if (inConsoleHook) return;
      inConsoleHook = true;
      try {
        const formatted = formatConsoleArgs(args);
        pushDebugLog({
          level,
          source: 'console',
          message: formatted.message,
          detail: formatted.detail,
          stack: formatted.stack,
        });
      } finally {
        inConsoleHook = false;
      }
    };

  console.error = wrap('error', rawError);
  console.warn = wrap('warn', rawWarn);
  console.info = wrap('info', rawInfo);
  console.log = wrap('log', rawLog);
  console.debug = wrap('debug', rawDebug);

  window.addEventListener('error', (event) => {
    const err = event.error instanceof Error ? event.error : null;
    pushDebugLog({
      level: 'error',
      source: 'uncaught',
      message: event.message || err?.message || 'Uncaught window error',
      detail: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : null,
      stack: err?.stack ?? null,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : null;
    pushDebugLog({
      level: 'error',
      source: 'unhandled-rejection',
      message: err ? `${err.name}: ${err.message}` : `Unhandled rejection: ${String(reason)}`,
      detail: err ? null : stringifyCompact(reason, 600),
      stack: err?.stack ?? null,
    });
  });
}

/**
 * IPC interception happens at the fetch layer. Tauri cannot be hooked at
 * `window.__TAURI_INTERNALS__.invoke` because its initialization scripts
 * define that property as non-writable/non-configurable — assignment throws
 * in strict mode and previously killed the entire app bootstrap. All IPC on
 * macOS/Windows (except the postMessage fallback) travels as POST requests
 * to `ipc://localhost/<cmd>` (macOS/Linux) or `http://ipc.localhost/<cmd>`
 * (Windows), which a fetch wrapper can observe end-to-end: command in the
 * URL path, JSON args in the request body, ok/err in the `Tauri-Response`
 * header, and the payload in the response body.
 */
function ipcCommandFromUrl(input: RequestInfo | URL): string | null {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (raw.startsWith('ipc://localhost/')) {
      return decodeURIComponent(raw.slice('ipc://localhost/'.length).split('?')[0]);
    }
    if (raw.startsWith('http://ipc.localhost/')) {
      return decodeURIComponent(raw.slice('http://ipc.localhost/'.length).split('?')[0]);
    }
  } catch {
    // Fall through — malformed URLs are not IPC traffic we care about.
  }
  return null;
}

function syntheticIpcErrorResponse(errorMessage: string): Response {
  return new Response(JSON.stringify(errorMessage), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'Tauri-Response': 'error',
    },
  });
}

function installTauriInvokeInterceptor(): void {
  const originalFetch = window.fetch.bind(window);

  const wrappedFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const cmd = ipcCommandFromUrl(input);
    if (!cmd || shouldIgnoreIpcCommand(cmd)) {
      return originalFetch(input, init);
    }

    const subsystem = classifyCommand(cmd);
    const route = currentRoute();

    // Read the args body, then pass a fresh copy onward. SQL payloads are
    // JSON text (Uint8Array bindings serialize as arrays); anything else is
    // treated as opaque and skipped.
    let sql: string | null = null;
    let argsPreview: string | null = null;
    let forwardInput = input;
    let forwardInit = init;
    try {
      const bodyText =
        typeof input === 'string' || input instanceof URL
          ? typeof init?.body === 'string'
            ? init.body
            : null
          : await input.clone().text();
      if (typeof input !== 'string' && !(input instanceof URL) && bodyText != null) {
        forwardInput = new Request(input, { body: bodyText });
        forwardInit = undefined;
      }
      if (bodyText && bodyText.length > 0 && bodyText.length < 200_000) {
        const parsedArgs = JSON.parse(bodyText) as unknown;
        if (parsedArgs && typeof parsedArgs === 'object') {
          const recordArgs = parsedArgs as Record<string, unknown>;
          if (typeof recordArgs.query === 'string') {
            sql = recordArgs.query.trim();
            argsPreview = stringifyCompact(recordArgs.values ?? [], 400);
          } else {
            argsPreview = stringifyCompact(parsedArgs, 500);
          }
        }
      }
    } catch {
      // Unparseable or binary payloads still get traced, just without args.
    }

    const delayMs = simulators.artificialLatencyMs;
    const started = performance.now();

    if (delayMs > 0) {
      await sleep(delayMs);
    }

    let simulatedErrorMessage: string | null = null;
    if (simulators.failNextQuery && subsystem === 'sql-select') {
      simulators = { ...simulators, failNextQuery: false };
      saveSessionJson(SIMULATOR_STORAGE_KEY, simulators);
      simulatedErrorMessage = '[Debug Simulator] Forced SQL query failure';
    } else if (
      simulators.failNextMutation &&
      (subsystem === 'sql-execute' || MUTATING_DB_COMMANDS.has(cmd))
    ) {
      simulators = { ...simulators, failNextMutation: false };
      saveSessionJson(SIMULATOR_STORAGE_KEY, simulators);
      simulatedErrorMessage = `[Debug Simulator] Forced mutation failure on ${cmd}`;
    } else if (simulators.failNextCoverSearch && COVER_SEARCH_COMMANDS.has(cmd)) {
      simulators = { ...simulators, failNextCoverSearch: false };
      saveSessionJson(SIMULATOR_STORAGE_KEY, simulators);
      simulatedErrorMessage = `[Debug Simulator] Forced cover-search failure on ${cmd}`;
    }

    if (simulatedErrorMessage) {
      recordIpcEntry({
        command: cmd,
        subsystem,
        durationMs: roundMs(performance.now() - started),
        status: 'simulated-error',
        simulatedDelayMs: delayMs,
        sql,
        argsPreview,
        resultSummary: null,
        errorMessage: simulatedErrorMessage,
        route,
      });
      return syntheticIpcErrorResponse(simulatedErrorMessage);
    }

    let response: Response;
    try {
      response = await originalFetch(forwardInput, forwardInit);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      recordIpcEntry({
        command: cmd,
        subsystem,
        durationMs: roundMs(performance.now() - started),
        status: 'error',
        simulatedDelayMs: delayMs,
        sql,
        argsPreview,
        resultSummary: null,
        errorMessage: `IPC transport failure: ${errorMessage}`,
        route,
      });
      throw error;
    }

    // Read the payload off a clone so the real consumer's body stays intact.
    // If cloning fails (opaque/stream-less custom protocol bodies), the trace
    // degrades to timing+status only rather than breaking the command.
    const durationMs = roundMs(performance.now() - started);
    const isError = response.headers.get('Tauri-Response') === 'error';
    try {
      const clone = response.clone();
      clone
        .text()
        .then((text) => {
          let parsed: unknown = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // Non-JSON payloads (text/plain, binary) are summarized raw.
          }
          if (isError) {
            const errorMessage =
              typeof parsed === 'string' ? parsed : stringifyCompact(parsed, 400) ?? 'IPC error';
            recordIpcEntry({
              command: cmd,
              subsystem,
              durationMs,
              status: 'error',
              simulatedDelayMs: delayMs,
              sql,
              argsPreview,
              resultSummary: null,
              errorMessage: errorMessage.slice(0, 400),
              route,
            });
          } else {
            recordIpcEntry({
              command: cmd,
              subsystem,
              durationMs,
              status: 'ok',
              simulatedDelayMs: delayMs,
              sql,
              argsPreview,
              resultSummary: summarizeIpcResult(cmd, parsed),
              errorMessage: null,
              route,
            });
          }
        })
        .catch(() => {
          recordIpcEntry({
            command: cmd,
            subsystem,
            durationMs,
            status: isError ? 'error' : 'ok',
            simulatedDelayMs: delayMs,
            sql,
            argsPreview,
            resultSummary: null,
            errorMessage: isError ? 'IPC error (unreadable payload)' : null,
            route,
          });
        });
    } catch {
      recordIpcEntry({
        command: cmd,
        subsystem,
        durationMs,
        status: isError ? 'error' : 'ok',
        simulatedDelayMs: delayMs,
        sql,
        argsPreview,
        resultSummary: null,
        errorMessage: isError ? 'IPC error (uncloneable response)' : null,
        route,
      });
    }

    return response;
  };

  try {
    window.fetch = wrappedFetch as typeof window.fetch;
  } catch {
    pushDebugLog({
      level: 'warn',
      source: 'console',
      message: '[Debug] window.fetch is not writable — IPC tracing unavailable',
    });
  }
}

function recordIpcEntry(
  entry: Omit<DebugIpcTraceEntry, 'id' | 'timestamp'>,
): void {
  lastIpcDurationMs = entry.durationMs;
  lastIpcCommand = entry.command;

  if (ipcPaused) {
    emit();
    return;
  }

  ipcSequence += 1;
  ipcTraces.push({
    id: ipcSequence,
    timestamp: Date.now(),
    ...entry,
  });
  if (ipcTraces.length > IPC_RING_LIMIT) {
    ipcTraces = ipcTraces.slice(ipcTraces.length - IPC_RING_LIMIT);
  }
  emit();
}

export function installDebugInstrumentation(): void {
  if (!IS_NON_PRODUCTION || installed || typeof window === 'undefined') return;
  installed = true;
  simulators = loadSessionJson(SIMULATOR_STORAGE_KEY, DEFAULT_SIMULATORS);
  visualFlags = loadSessionJson(VISUAL_FLAGS_STORAGE_KEY, DEFAULT_VISUAL_FLAGS);
  hud = { ...hud, corner: loadHudCorner() };
  applyVisualDomAttributes();
  try {
    installConsoleAndErrorHooks();
    installTauriInvokeInterceptor();
  } catch (error) {
    // Debug instrumentation must never take the app down with it.
    console.error('[Debug] Instrumentation install failed', error);
  }
}

export function getDebugStoreSnapshot(): DebugStoreSnapshot {
  if (!IS_NON_PRODUCTION) return STATIC_PROD_SNAPSHOT;
  if (cachedSnapshot && cachedVersion === snapshotVersion) {
    return cachedSnapshot;
  }
  cachedSnapshot = {
    logs,
    ipcTraces,
    errorCount,
    warnCount,
    unreadErrorCount,
    lastIpcDurationMs,
    lastIpcCommand,
    logsPaused,
    ipcPaused,
    simulators,
    visualFlags,
    hud,
    statsWorker,
    pendingCrashTrigger,
  };
  cachedVersion = snapshotVersion;
  return cachedSnapshot;
}

export function subscribeDebugStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDebugStore(): DebugStoreSnapshot {
  return useSyncExternalStore(
    IS_NON_PRODUCTION ? subscribeDebugStore : SUBSCRIBE_NOOP,
    getDebugStoreSnapshot,
    getDebugStoreSnapshot,
  );
}

export function useDebugVisualFlags(): DebugVisualFlags {
  return useSyncExternalStore(
    IS_NON_PRODUCTION
      ? (listener) => {
          visualListeners.add(listener);
          return () => visualListeners.delete(listener);
        }
      : SUBSCRIBE_NOOP,
    () => (IS_NON_PRODUCTION ? visualFlags : DEFAULT_VISUAL_FLAGS),
    () => DEFAULT_VISUAL_FLAGS,
  );
}

export function markDebugErrorsRead(): void {
  if (unreadErrorCount === 0) return;
  unreadErrorCount = 0;
  emit();
}

export function clearDebugLogs(): void {
  logs = [];
  errorCount = 0;
  warnCount = 0;
  unreadErrorCount = 0;
  emit();
}

export function clearDebugIpcTraces(): void {
  ipcTraces = [];
  lastIpcDurationMs = null;
  lastIpcCommand = null;
  emit();
}

export function setDebugLogsPaused(paused: boolean): void {
  logsPaused = paused;
  emit();
}

export function setDebugIpcPaused(paused: boolean): void {
  ipcPaused = paused;
  emit();
}

export function updateDebugSimulators(patch: Partial<DebugSimulatorState>): void {
  simulators = { ...simulators, ...patch };
  saveSessionJson(SIMULATOR_STORAGE_KEY, simulators);
  emit();
}

export function resetDebugSimulators(): void {
  simulators = { ...DEFAULT_SIMULATORS };
  saveSessionJson(SIMULATOR_STORAGE_KEY, simulators);
  emit();
}

export function updateDebugVisualFlags(patch: Partial<DebugVisualFlags>): void {
  visualFlags = { ...visualFlags, ...patch };
  saveSessionJson(VISUAL_FLAGS_STORAGE_KEY, visualFlags);
  emitVisualFlags();
}

export function toggleDebugHud(forceOpen?: boolean): void {
  const nextOpen = forceOpen ?? !hud.open;
  hud = { ...hud, open: nextOpen };
  if (nextOpen) unreadErrorCount = 0;
  emit();
}

export function setDebugHudCorner(corner: DebugHudCorner): void {
  hud = { ...hud, corner };
  if (IS_NON_PRODUCTION && typeof localStorage !== 'undefined') {
    localStorage.setItem(HUD_CORNER_STORAGE_KEY, corner);
  }
  emit();
}

export function setDebugHudTab(activeTab: DebugHudState['activeTab']): void {
  hud = { ...hud, activeTab };
  emit();
}

export function recordStatsWorkerStatus(patch: Partial<DebugStatsWorkerInfo>): void {
  if (!IS_NON_PRODUCTION) return;
  statsWorker = {
    ...statsWorker,
    ...patch,
    lastUpdatedAt: Date.now(),
  };
  emit();
}

export function armDebugRenderCrash(): void {
  if (!IS_NON_PRODUCTION) return;
  pendingCrashTrigger = true;
  emit();
}

export function consumeDebugRenderCrash(): boolean {
  if (!pendingCrashTrigger) return false;
  pendingCrashTrigger = false;
  emit();
  return true;
}

export function buildFullDebugBundleReport(extra: Record<string, unknown> = {}): string {
  const snapshot = getDebugStoreSnapshot();
  return buildSanitizedPerformanceReport({
    debugSummary: {
      errorCount: snapshot.errorCount,
      warnCount: snapshot.warnCount,
      simulators: snapshot.simulators,
      visualFlags: snapshot.visualFlags,
      statsWorker: snapshot.statsWorker,
    },
    recentLogs: snapshot.logs.slice(-150).map((entry) => ({
      timestamp: entry.timestamp,
      level: entry.level,
      source: entry.source,
      route: entry.route,
      message: entry.message,
      repeatCount: entry.repeatCount,
    })),
    recentIpc: snapshot.ipcTraces.slice(-150).map((entry) => ({
      timestamp: entry.timestamp,
      command: entry.command,
      subsystem: entry.subsystem,
      durationMs: entry.durationMs,
      status: entry.status,
      route: entry.route,
      errorMessage: entry.errorMessage,
    })),
    ...extra,
  });
}
