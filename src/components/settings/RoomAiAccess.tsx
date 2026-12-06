import { AlertCircle, Bot, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import type { McpRuntimeState } from '../../lib/mcp';
import { cn } from '../../lib/utils_ui';
import { SettingSwitch } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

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
