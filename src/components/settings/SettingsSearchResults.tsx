import type { ReactNode } from 'react';
import { ChevronRight, Copy, Download, Loader2, Upload } from 'lucide-react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useHoverTooltip } from '../HoverTooltip';
import { IS_MACOS } from '../../lib/platform';
import { cn } from '../../lib/utils_ui';
import type { SettingId, SettingsRoomId, SettingsSearchGroup } from '../../lib/settings-page/search-index';
import { SavedTag, SettingSegmented, SettingSwitch } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

function Highlighted({ text, match }: { text: string; match: { start: number; end: number } | null }) {
    if (!match) return <>{text}</>;
    return (
        <>
            {text.slice(0, match.start)}
            <mark className="st-hit">{text.slice(match.start, match.end)}</mark>
            {text.slice(match.end)}
        </>
    );
}

function NeedsKey() {
    return <span className="st-needs">Needs a key</span>;
}

/**
 * The control a search result carries, so most settings change right in the
 * results. Ones that need more room (keys, connections) open their door.
 */
function ResultControl({
    id,
    ctl,
    openRoom,
}: {
    id: SettingId;
    ctl: SettingsController;
    openRoom: (room: SettingsRoomId) => void;
}): ReactNode {
    const { bindTooltip } = useHoverTooltip();
    const adult = ctl.adultMediaEnabled;
    const open = (room: SettingsRoomId, label = 'Open') => (
        <button type="button" className="st-btn" onClick={() => openRoom(room)}>{label}</button>
    );

    switch (id) {
        case 'displayName':
            return (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        ctl.commitDisplayName();
                    }}
                >
                    <input
                        className="st-field is-compact"
                        type="text"
                        value={ctl.displayName}
                        onChange={(event) => ctl.setDisplayNameDraft(event.target.value)}
                        onBlur={ctl.commitDisplayName}
                        placeholder="Collector"
                        aria-label="Display name"
                        maxLength={60}
                    />
                </form>
            );
        case 'years': {
            const years = [...ctl.navigationYears].sort();
            return (
                <>
                    <span className="st-value">
                        {years.length > 1 ? `${years[0]} – ${years[years.length - 1]}` : years[0]}
                    </span>
                    {open('you', 'Edit')}
                </>
            );
        }
        case 'accent':
            return (
                <div className="st-swatches is-compact" role="radiogroup" aria-label="Accent colour">
                    {ctl.colorThemes.map((theme) => (
                        <button
                            key={theme.id}
                            type="button"
                            role="radio"
                            aria-checked={ctl.colorTheme.id === theme.id}
                            aria-label={theme.name}
                            className={cn('st-swatch', ctl.colorTheme.id === theme.id && 'is-on')}
                            style={{ background: theme.previewGradient }}
                            onClick={() => ctl.setColorTheme(theme)}
                            {...bindTooltip(theme.name, { tier: 'inspect', delay: 240, group: 'settings-themes' })}
                        />
                    ))}
                </div>
            );
        case 'backdrop':
            return (
                <SettingSegmented
                    label="Window backdrop"
                    value={ctl.glassStyle}
                    onChange={ctl.changeGlassStyle}
                    options={[
                        { value: 'default', label: 'Default' },
                        { value: 'clear', label: 'Clear' },
                    ]}
                />
            );
        case 'adultMedia':
            return (
                <SettingSwitch
                    checked={adult}
                    busy={ctl.isAdultPolicyBusy}
                    onChange={(next) => void ctl.toggleAdultMedia(next)}
                    label="Show adult media"
                />
            );
        case 'adultFeatured':
            return (
                <SettingSwitch
                    checked={adult && ctl.featuredAdultAllowed}
                    disabled={!adult}
                    onChange={ctl.toggleFeaturedAdult}
                    label="Adult titles as Home’s featured title"
                />
            );
        case 'adultLists':
            return (
                <SettingSwitch
                    checked={adult && ctl.dashboardListAdultAllowed}
                    disabled={!adult}
                    onChange={ctl.toggleDashboardListAdult}
                    label="Adult titles in Recent and On This Day"
                />
            );
        case 'adultAi':
            return (
                <SettingSwitch
                    checked={adult && Boolean(ctl.mcpStatus?.adultOptIn)}
                    disabled={!adult || !ctl.mcpStatus}
                    busy={ctl.mcpBusyAction === 'adult'}
                    onChange={(next) => void ctl.toggleMcpAdult(next)}
                    label="Share adult titles with AI Access"
                />
            );
        case 'coverSearch':
            return <SettingSwitch checked={ctl.coverArtEnabled} onChange={ctl.toggleCoverArt} label="Cover art search" />;
        case 'tmdbKey':
            return <>{ctl.tmdbKey ? <SavedTag /> : <NeedsKey />}{open('covers', ctl.tmdbKey ? 'Edit' : 'Add')}</>;
        case 'gameProvider':
            return (
                <SettingSegmented
                    label="Game cover provider"
                    value={ctl.gameProvider}
                    onChange={ctl.changeGameProvider}
                    options={[
                        { value: 'igdb', label: 'IGDB' },
                        { value: 'rawg', label: 'RAWG' },
                    ]}
                />
            );
        case 'gameKeys': {
            const ready = ctl.gameProvider === 'igdb'
                ? Boolean(ctl.igdbClientId && ctl.igdbClientSecret)
                : Boolean(ctl.rawgKey);
            return <>{ready ? <SavedTag /> : <NeedsKey />}{open('covers', ready ? 'Edit' : 'Add')}</>;
        }
        case 'freeProviders':
            return <span className="st-value">Ready</span>;
        case 'mcpServer':
            return (
                <SettingSwitch
                    checked={Boolean(ctl.mcpStatus?.enabled)}
                    disabled={!ctl.mcpStatus}
                    busy={ctl.mcpBusyAction === 'enabled'}
                    onChange={(next) => void ctl.toggleMcpEnabled(next)}
                    label="Local MCP server"
                />
            );
        case 'mcpConnections': {
            const count = ctl.mcpStatus?.credentials.length ?? 0;
            return (
                <>
                    <span className="st-value">{count === 0 ? 'None' : count === 1 ? '1 assistant' : `${count} assistants`}</span>
                    {open('ai')}
                </>
            );
        }
        case 'mcpActivity':
        case 'mcpPrivacy':
            return open('ai');
        case 'mcpEndpoint':
            return (
                <button
                    type="button"
                    className="st-btn"
                    disabled={!ctl.mcpStatus || Boolean(ctl.mcpBusyAction)}
                    onClick={() => ctl.setShowEndpointConfirm(true)}
                >
                    Choose…
                </button>
            );
        case 'discoverAiEndpoint':
            return (
                <>
                    {ctl.discoverAiConfig?.isReady ? <SavedTag>Ready</SavedTag> : <NeedsKey />}
                    {open('ai', ctl.discoverAiConfig?.isReady ? 'Edit' : 'Set up')}
                </>
            );
        case 'discoverAiNotes':
            return (
                <SettingSwitch
                    checked={Boolean(ctl.discoverAiConfig?.includeNotes)}
                    disabled={!ctl.discoverAiConfig || ctl.discoverAiBusy}
                    onChange={(next) => void ctl.toggleDiscoverAiNotes(next)}
                    label="Include personal notes in Discover AI"
                />
            );
        case 'discoverAiAdult':
            return (
                <SettingSwitch
                    checked={adult && Boolean(ctl.discoverAiConfig?.adultOptIn)}
                    disabled={!adult || !ctl.discoverAiConfig || ctl.discoverAiBusy}
                    onChange={(next) => void ctl.toggleDiscoverAiAdult(next)}
                    label="Share adult titles with Discover AI"
                />
            );
        case 'discoverCache':
            return (
                <button
                    type="button"
                    className="st-btn"
                    disabled={ctl.discoverAiBusy}
                    onClick={() => void ctl.clearDiscoverRecommendationCache()}
                >
                    Clear cache
                </button>
            );
        case 'dataFolder':
            return (
                <>
                    <button
                        type="button"
                        className="st-btn"
                        disabled={!ctl.currentPath}
                        onClick={() => void revealItemInDir(ctl.currentPath)}
                    >
                        {IS_MACOS ? 'Show in Finder' : 'Show in Explorer'}
                    </button>
                    {open('library')}
                </>
            );
        case 'backupExport':
            return (
                <button type="button" className="st-btn" disabled={ctl.isExporting} onClick={() => void ctl.exportBackup()}>
                    {ctl.isExporting ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                    {ctl.backupFormat === 'zip' ? 'Export ZIP…' : 'Export JSON…'}
                </button>
            );
        case 'backupImport':
            return (
                <button type="button" className="st-btn" disabled={ctl.isImporting} onClick={() => void ctl.importBackup()}>
                    {ctl.isImporting ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                    Import…
                </button>
            );
        case 'unusedImages':
            return (
                <button type="button" className="st-btn" disabled={ctl.isScanning} onClick={() => void ctl.scanUnusedImages()}>
                    {ctl.isScanning && <Loader2 size={14} className="spin" />}
                    Find
                </button>
            );
        case 'imageCache':
            return (
                <SettingSegmented
                    label="Image cache limit"
                    value={ctl.cacheLimit}
                    disabled={ctl.isCacheLimitBusy}
                    onChange={ctl.changeCacheLimit}
                    options={[
                        { value: 1, label: '1 GB' },
                        { value: 3, label: '3 GB' },
                        { value: 5, label: '5 GB' },
                    ]}
                />
            );
        case 'whatsNew':
        case 'appDetails':
            return open('about');
        case 'debugInfo':
            return (
                <button type="button" className="st-btn" onClick={() => void ctl.copyDebugInfo()}>
                    <Copy size={14} />
                    Copy
                </button>
            );
    }
}

const ADULT_DEPENDENTS = new Set<SettingId>(['adultFeatured', 'adultLists', 'adultAi']);

export function SettingsSearchResults({
    groups,
    query,
    ctl,
    openRoom,
}: {
    groups: SettingsSearchGroup[];
    query: string;
    ctl: SettingsController;
    openRoom: (room: SettingsRoomId) => void;
}) {
    const trimmed = query.trim();

    if (groups.length === 0) {
        return (
            <div className="st-no-results" role="status">
                <div className="st-no-results-title">Nothing matches “{trimmed}”</div>
                <div className="st-card-sub">Try a word for what it changes, like “covers”, “years” or “backup”.</div>
            </div>
        );
    }

    let index = 0;
    return (
        <div className="st-results" role="region" aria-label="Matching settings">
            {groups.map((group) => (
                <section key={group.room.id} className="st-result-group">
                    <button type="button" className="st-result-group-head" onClick={() => openRoom(group.room.id)}>
                        {group.room.label}
                        <ChevronRight size={14} strokeWidth={2.4} aria-hidden />
                    </button>
                    <div className="st-result-list">
                        {group.hits.map(({ entry, labelMatch }) => {
                            const lower = trimmed.toLowerCase();
                            const why = Boolean(trimmed)
                                && !labelMatch
                                && !entry.help.toLowerCase().includes(lower);
                            const dim = ADULT_DEPENDENTS.has(entry.id) && !ctl.adultMediaEnabled;
                            const delay = `${Math.min(index++, 12) * 30}ms`;
                            return (
                                <div key={entry.id} className={cn('st-result', dim && 'is-dim')} style={{ animationDelay: delay }}>
                                    <div className="st-result-text">
                                        <div className="st-result-label">
                                            <Highlighted text={entry.label} match={labelMatch} />
                                        </div>
                                        <div className="st-result-help">
                                            {entry.help}
                                            {why && <span className="st-why">matches “{trimmed}”</span>}
                                        </div>
                                    </div>
                                    <div className="st-result-control">
                                        <ResultControl id={entry.id} ctl={ctl} openRoom={openRoom} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
}
