import { useEffect, useState } from 'react';
import { AlertCircle, Bot, KeyRound, Loader2, RefreshCw, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { McpRuntimeState } from '../../lib/mcp';
import { cn } from '../../lib/utils_ui';
import { SavedTag, SettingSwitch } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

const AI_PRESETS = [
    { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
    { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
    { label: 'Ollama (Local)', baseUrl: 'http://localhost:11434/v1' },
    { label: 'LM Studio (Local)', baseUrl: 'http://localhost:1234/v1' },
] as const;

function DiscoverAiSection({ ctl }: { ctl: SettingsController }) {
    const config = ctl.discoverAiConfig;
    const [baseUrl, setBaseUrl] = useState(config?.baseUrl ?? '');
    const [model, setModel] = useState(config?.model ?? '');
    const [apiKeyDraft, setApiKeyDraft] = useState('');
    const [editingKey, setEditingKey] = useState(!config?.hasApiKey);

    useEffect(() => {
        if (!config) return;
        setBaseUrl(config.baseUrl);
        setModel(config.model);
        setEditingKey(!config.hasApiKey);
        setApiKeyDraft('');
    }, [config?.baseUrl, config?.model, config?.hasApiKey]);

    const looksLocal = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(\/|$)/i.test(baseUrl.trim());
    const stats = ctl.discoverCacheStats;

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        const keyUpdate = editingKey ? apiKeyDraft : undefined;
        await ctl.saveDiscoverAiConnection(baseUrl, keyUpdate, model);
        if (editingKey && apiKeyDraft.trim()) {
            setApiKeyDraft('');
            setEditingKey(false);
        }
    };

    return (
        <>
            <section className="st-card">
                <div className="st-card-head">
                    <div className="flex items-center gap-3">
                        <span className="st-banner-icon"><Sparkles size={20} /></span>
                        <div>
                            <div className="st-banner-title-row">
                                <h3 className="st-banner-title">Discover AI assistant</h3>
                                {config?.isReady ? (
                                    <SavedTag>{config.isLocalEndpoint ? 'Local · Ready' : 'Ready'}</SavedTag>
                                ) : (
                                    <span className="st-needs">Not configured</span>
                                )}
                            </div>
                            <p className="st-card-sub">
                                Connect any OpenAI-compatible Chat Completions endpoint (cloud BYOK or local Ollama / LM Studio)
                                to curate deep-cut recommendations and chat inside the Discover page.
                            </p>
                        </div>
                    </div>
                </div>

                {ctl.discoverAiError && (
                    <div className="st-alert st-gap-top" role="alert">
                        <AlertCircle size={16} />
                        <span>{ctl.discoverAiError}</span>
                    </div>
                )}

                <form className="mt-4 space-y-3" onSubmit={(e) => void handleSubmit(e)}>
                    <div>
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                            <label htmlFor="discover-ai-base-url" className="text-xs font-medium text-white/70">
                                Chat Completions Base URL
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                                {AI_PRESETS.map((preset) => (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/65 transition hover:border-white/20 hover:bg-white/[0.09] hover:text-white"
                                        onClick={() => setBaseUrl(preset.baseUrl)}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <input
                            id="discover-ai-base-url"
                            className="st-field w-full"
                            type="text"
                            value={baseUrl}
                            onChange={(e) => setBaseUrl(e.target.value)}
                            placeholder="https://api.openai.com/v1 or http://localhost:11434/v1"
                            spellCheck={false}
                            autoComplete="off"
                        />
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                            <label htmlFor="discover-ai-key" className="mb-1.5 block text-xs font-medium text-white/70">
                                API Key {looksLocal && <span className="text-white/40">(optional for localhost)</span>}
                            </label>
                            {config?.hasApiKey && !editingKey ? (
                                <div className="st-key-row">
                                    <span className="st-mask">{config.apiKeyPreview ?? '••••••••'}</span>
                                    <button type="button" className="st-btn" onClick={() => setEditingKey(true)}>
                                        Replace
                                    </button>
                                    <button
                                        type="button"
                                        className="st-btn is-danger"
                                        disabled={ctl.discoverAiBusy}
                                        onClick={() => void ctl.clearDiscoverAiApiKey()}
                                    >
                                        Remove
                                    </button>
                                </div>
                            ) : (
                                <div className="st-inline-form">
                                    <input
                                        id="discover-ai-key"
                                        className="st-field"
                                        type="password"
                                        value={apiKeyDraft}
                                        onChange={(e) => setApiKeyDraft(e.target.value)}
                                        placeholder={looksLocal ? 'Leave blank for keyless local server' : 'sk-…'}
                                        autoComplete="off"
                                    />
                                    {config?.hasApiKey && (
                                        <button
                                            type="button"
                                            className="st-btn is-quiet"
                                            onClick={() => {
                                                setApiKeyDraft('');
                                                setEditingKey(false);
                                            }}
                                        >
                                            Cancel
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        <div>
                            <label htmlFor="discover-ai-model" className="mb-1.5 block text-xs font-medium text-white/70">
                                Model ID
                            </label>
                            <div className="st-inline-form">
                                <input
                                    id="discover-ai-model"
                                    className="st-field"
                                    type="text"
                                    value={model}
                                    onChange={(e) => setModel(e.target.value)}
                                    placeholder="e.g. gpt-4o-mini, anthropic/claude-sonnet-4, qwen2.5:14b"
                                    spellCheck={false}
                                    autoComplete="off"
                                />
                                <button
                                    type="button"
                                    className="st-btn"
                                    disabled={!baseUrl.trim() || ctl.isFetchingDiscoverModels}
                                    onClick={() => void ctl.fetchDiscoverAvailableModels(baseUrl, editingKey ? apiKeyDraft : undefined)}
                                >
                                    {ctl.isFetchingDiscoverModels ? (
                                        <Loader2 size={14} className="spin" />
                                    ) : (
                                        <RefreshCw size={14} />
                                    )}
                                    Fetch
                                </button>
                            </div>
                        </div>
                    </div>

                    {ctl.discoverModels.length > 0 && (
                        <div>
                            <label htmlFor="discover-ai-model-picker" className="mb-1 block text-xs text-white/55">
                                Pick from fetched models ({ctl.discoverModels.length})
                            </label>
                            <select
                                id="discover-ai-model-picker"
                                className="st-field w-full"
                                value={ctl.discoverModels.some((m) => m.id === model) ? model : ''}
                                onChange={(e) => {
                                    if (e.target.value) setModel(e.target.value);
                                }}
                            >
                                <option value="">Select a model…</option>
                                {ctl.discoverModels.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        {item.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="st-fine m-0">
                            Stored in a local <code>0600</code> config file, never in browser storage or library backups.
                        </p>
                        <button type="submit" className="st-btn is-accent" disabled={ctl.discoverAiBusy}>
                            {ctl.discoverAiBusy && <Loader2 size={14} className="spin" />}
                            Save connection
                        </button>
                    </div>
                </form>

                <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/[0.07] pt-4 md:grid-cols-3">
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                        <div>
                            <p className="text-xs font-medium text-white/90">Include personal notes</p>
                            <p className="mt-0.5 text-[11.5px] leading-snug text-white/50">
                                Off by default. Lets the Discover assistant read entry notes via your configured endpoint.
                            </p>
                        </div>
                        <SettingSwitch
                            checked={Boolean(config?.includeNotes)}
                            disabled={!config || ctl.discoverAiBusy}
                            onChange={(next) => void ctl.toggleDiscoverAiNotes(next)}
                            label="Include personal notes in Discover AI"
                        />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                        <div>
                            <p className="text-xs font-medium text-white/90">Share adult titles</p>
                            <p className="mt-0.5 text-[11.5px] leading-snug text-white/50">
                                {ctl.adultMediaEnabled
                                    ? 'Separate opt-in for Discover AI library reads.'
                                    : 'Disabled while Adult Media is hidden.'}
                            </p>
                        </div>
                        <SettingSwitch
                            checked={ctl.adultMediaEnabled && Boolean(config?.adultOptIn)}
                            disabled={!ctl.adultMediaEnabled || !config || ctl.discoverAiBusy}
                            onChange={(next) => void ctl.toggleDiscoverAiAdult(next)}
                            label="Share adult titles with Discover AI"
                        />
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                        <div>
                            <p className="text-xs font-medium text-white/90">Discover cache</p>
                            <p className="mt-0.5 text-[11.5px] leading-snug text-white/50">
                                {stats
                                    ? `${stats.cachedItems} cached · ${stats.dismissedCount} dismissed · ${stats.threadCount} chats`
                                    : 'Clears API cache only; keeps dismissals & chats.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            className="st-btn is-quiet shrink-0"
                            disabled={ctl.discoverAiBusy}
                            onClick={() => void ctl.clearDiscoverRecommendationCache()}
                        >
                            <Trash2 size={13} />
                            Clear
                        </button>
                    </div>
                </div>
            </section>
        </>
    );
}

export function formatMcpTimestamp(value: string | null | undefined): string {
    if (!value) return 'Never';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatLogTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(date);
}

export function getMcpStateLabel(state: McpRuntimeState | null): string {
    switch (state) {
        case 'running':
            return 'Running';
        case 'starting':
            return 'Starting';
        case 'error':
            return 'Error';
        case 'off':
            return 'Off';
        default:
            return 'Loading';
    }
}

export function RoomAiAccess({ ctl }: { ctl: SettingsController }) {
    const status = ctl.mcpStatus;
    const state: McpRuntimeState | null = status?.runtimeState ?? (ctl.mcpError ? 'error' : null);
    const busy = Boolean(ctl.mcpBusyAction);
    const canCreate = Boolean(status?.endpoint) && !busy;
    const adultShared = Boolean(status?.adultMediaIncluded);

    return (
        <>
            <DiscoverAiSection ctl={ctl} />

            <section className="st-card st-banner">
                <span className="st-banner-icon"><Bot size={21} /></span>
                <div className="st-banner-text">
                    <div className="st-banner-title-row">
                        <h3 className="st-banner-title">Local MCP server</h3>
                        <span className={cn('st-state', state && `is-${state}`)}>
                            <i aria-hidden />
                            {getMcpStateLabel(state)}
                        </span>
                    </div>
                    <p className="st-card-sub">
                        Assistants you approve can read library and backlog data while Media Logger is open.
                        It runs on this computer only.
                    </p>
                </div>
                {status?.endpoint && (
                    <div className="st-endpoint">
                        <code>{status.endpoint}</code>
                        <button type="button" className="st-btn" onClick={() => void ctl.copyText(status.endpoint ?? '', 'Endpoint')}>
                            Copy
                        </button>
                    </div>
                )}
                <SettingSwitch
                    large
                    checked={Boolean(status?.enabled)}
                    disabled={!status || (busy && ctl.mcpBusyAction !== 'enabled')}
                    busy={ctl.mcpBusyAction === 'enabled'}
                    onChange={(next) => void ctl.toggleMcpEnabled(next)}
                    label="Local MCP server"
                />
            </section>

            {ctl.mcpError && (
                <div className="st-alert" role="alert">
                    <AlertCircle size={16} />
                    <span>{ctl.mcpError}</span>
                </div>
            )}

            <div className="st-grid st-grid-2">
                <section className="st-card st-tall">
                    <h3 className="st-card-title">Connections</h3>
                    <p className="st-card-sub">One per assistant, so each can be revoked on its own.</p>
                    <form
                        className="st-inline-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void ctl.createConnection();
                        }}
                    >
                        <input
                            className="st-field"
                            type="text"
                            value={ctl.connectionLabel}
                            onChange={(event) => ctl.setConnectionLabel(event.target.value)}
                            placeholder="Name it, like Codex on this Mac"
                            aria-label="Connection name"
                            maxLength={80}
                            disabled={!canCreate}
                        />
                        <button type="submit" className="st-btn is-accent" disabled={!canCreate}>
                            {ctl.mcpBusyAction === 'create-credential' && <Loader2 size={14} className="spin" />}
                            Create
                        </button>
                    </form>
                    {ctl.connectionError && <p className="st-error" role="alert">{ctl.connectionError}</p>}
                    <div className="st-list">
                        {status?.credentials.length ? (
                            status.credentials.map((credential) => (
                                <div className="st-conn" key={credential.id}>
                                    <KeyRound size={16} aria-hidden />
                                    <div className="st-conn-text">
                                        <strong>{credential.label}</strong>
                                        <span>
                                            Created {formatMcpTimestamp(credential.createdAt)} · last used {formatMcpTimestamp(credential.lastUsedAt).toLowerCase()}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        className="st-btn is-danger"
                                        disabled={busy}
                                        onClick={() => void ctl.revokeConnection(credential.id, credential.label)}
                                    >
                                        {ctl.mcpBusyAction === `revoke-${credential.id}` && <Loader2 size={14} className="spin" />}
                                        Revoke
                                    </button>
                                </div>
                            ))
                        ) : (
                            <div className="st-empty">
                                {status?.endpoint
                                    ? 'No assistants are connected.'
                                    : 'Turn on the server once to connect an assistant.'}
                            </div>
                        )}
                    </div>
                </section>

                <section className="st-card st-tall">
                    <div className="st-card-head">
                        <div>
                            <h3 className="st-card-title">Recent access</h3>
                            <p className="st-card-sub">What each assistant asked for, this session.</p>
                        </div>
                        <button
                            type="button"
                            className="st-btn is-quiet"
                            disabled={ctl.mcpAccessLog.length === 0 || busy}
                            onClick={() => void ctl.clearAccessLog()}
                        >
                            Clear
                        </button>
                    </div>
                    <div className="st-list">
                        {ctl.mcpAccessLog.length > 0 ? (
                            ctl.mcpAccessLog.map((event, index) => {
                                const ok = event.outcome.toLowerCase() === 'success';
                                return (
                                    <div className="st-log" key={`${event.timestamp}-${event.connectionLabel}-${event.toolName}-${index}`}>
                                        <span className="st-log-time">{formatLogTime(event.timestamp)}</span>
                                        <span className="st-log-what">
                                            <code>{event.toolName}</code>
                                            <span>{event.connectionLabel}</span>
                                        </span>
                                        <span className={cn('st-log-outcome', ok ? 'is-ok' : 'is-bad')}>
                                            {ok && event.returnedCount !== null
                                                ? `${event.returnedCount} returned`
                                                : event.outcome.replace(/_/g, ' ')}
                                            {event.repeatCount > 1 ? ` ×${event.repeatCount}` : null}
                                        </span>
                                    </div>
                                );
                            })
                        ) : (
                            <div className="st-empty">Nothing yet.</div>
                        )}
                    </div>
                </section>
            </div>

            <div className="st-grid st-grid-wide-narrow">
                <section className="st-card st-privacy">
                    <ShieldCheck size={20} aria-hidden />
                    <div>
                        <h3 className="st-card-title is-small">Read-only, and deliberately limited</h3>
                        <p className="st-card-sub">
                            Only library and backlog fields useful for recommendations. Notes, image paths, ownership and
                            subtitle flags are never read, and no assistant can add, edit, delete or run its own SQL.
                            Adult titles are {adultShared ? 'included' : 'left out'} (set under Sensitive content).
                        </p>
                        <p className="st-fine">
                            What an assistant reads may fall under that AI provider’s privacy policy. Only connect assistants you trust.
                        </p>
                    </div>
                </section>
                <section className="st-card">
                    <h3 className="st-card-title is-small">Port taken?</h3>
                    <p className="st-card-sub">Choose a new local endpoint. Connected assistants then need updating.</p>
                    <button
                        type="button"
                        className="st-btn st-gap-top"
                        disabled={!status || busy}
                        onClick={() => ctl.setShowEndpointConfirm(true)}
                    >
                        Choose a new endpoint…
                    </button>
                </section>
            </div>
        </>
    );
}
