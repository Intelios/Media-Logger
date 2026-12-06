import type { ReactNode } from 'react';
import { Bot, ChevronRight, Database, Image, Palette, ShieldCheck, User } from 'lucide-react';
import { describeDataPath } from '../../lib/settings-page/data-path';
import type { SettingsRoomId } from '../../lib/settings-page/search-index';
import { getMcpStateLabel } from './RoomAiAccess';
import type { SettingsController } from './useSettingsController';

function Door({
    icon,
    title,
    lines,
    onOpen,
    index,
}: {
    icon: ReactNode;
    title: string;
    lines: ReactNode[];
    onOpen: () => void;
    index: number;
}) {
    return (
        <button type="button" className="st-door" onClick={onOpen} style={{ animationDelay: `${40 + index * 40}ms` }}>
            <span className="st-door-icon">{icon}</span>
            <ChevronRight size={18} strokeWidth={2.2} className="st-door-go" aria-hidden />
            <span className="st-door-title">{title}</span>
            {lines.map((line, i) => (
                <span key={i} className="st-door-line">{line}</span>
            ))}
        </button>
    );
}

function yearsSummary(years: string[]): string {
    const sorted = [...years].sort();
    if (sorted.length === 0) return 'No years in the sidebar';
    if (sorted.length === 1) return `${sorted[0]} in the sidebar`;
    return `${sorted[0]} – ${sorted[sorted.length - 1]} in the sidebar`;
}

function sensitiveSummary(ctl: SettingsController): [string, string] {
    if (!ctl.adultMediaEnabled) return ['Adult media is hidden', 'Nothing is deleted'];
    const allowed: string[] = [];
    if (ctl.featuredAdultAllowed) allowed.push('featured');
    if (ctl.dashboardListAdultAllowed) allowed.push('shelves');
    if (ctl.mcpStatus?.adultOptIn) allowed.push('AI Access');
    if (allowed.length === 0) return ['Adult media is shown', 'Kept off Home and AI Access'];
    return ['Adult media is shown', `Also allowed in ${allowed.join(', ')}`];
}

function coversSummary(ctl: SettingsController): [string, string] {
    const missing: string[] = [];
    if (!ctl.tmdbKey) missing.push('TMDB');
    if (ctl.gameProvider === 'igdb' ? !(ctl.igdbClientId && ctl.igdbClientSecret) : !ctl.rawgKey) {
        missing.push(ctl.gameProvider === 'igdb' ? 'IGDB' : 'RAWG');
    }
    const keys = missing.length === 0
        ? 'Every type is ready'
        : `${missing.join(' and ')} ${missing.length === 1 ? 'key' : 'keys'} needed`;
    return [ctl.coverArtEnabled ? 'Search is on' : 'Search is off', keys];
}

function aiSummary(ctl: SettingsController): [string, string] {
    const status = ctl.mcpStatus;
    const discover = ctl.discoverAiConfig;
    const mcpLine = !status
        ? (ctl.mcpError ? 'MCP unavailable' : 'Loading…')
        : status.enabled
            ? `MCP ${getMcpStateLabel(status.runtimeState).toLowerCase()} · ${status.credentials.length} connected`
            : 'MCP off';
    const discoverLine = discover?.isReady
        ? `Discover AI · ${discover.model}`
        : 'Discover AI not configured';
    return [discoverLine, mcpLine];
}

export function SettingsDoors({ ctl, onOpen }: { ctl: SettingsController; onOpen: (room: SettingsRoomId) => void }) {
    const [sensitive1, sensitive2] = sensitiveSummary(ctl);
    const [covers1, covers2] = coversSummary(ctl);
    const [ai1, ai2] = aiSummary(ctl);
    const where = describeDataPath(ctl.currentPath);

    return (
        <div className="st-doors">
            <Door
                index={0}
                icon={<User size={20} />}
                title="You"
                lines={[`Home greets “${ctl.savedDisplayName || 'Collector'}”`, yearsSummary(ctl.navigationYears)]}
                onOpen={() => onOpen('you')}
            />
            <Door
                index={1}
                icon={<Palette size={20} />}
                title="Look"
                lines={[
                    <><i className="st-door-dot" style={{ background: ctl.colorTheme.previewGradient }} />{ctl.colorTheme.name} accent</>,
                    `${ctl.glassStyle === 'clear' ? 'Clear' : 'Default'} window backdrop`,
                ]}
                onOpen={() => onOpen('look')}
            />
            <Door
                index={2}
                icon={<ShieldCheck size={20} />}
                title="Sensitive content"
                lines={[sensitive1, sensitive2]}
                onOpen={() => onOpen('sensitive')}
            />
            <Door
                index={3}
                icon={<Image size={20} />}
                title="Cover art"
                lines={[covers1, covers2]}
                onOpen={() => onOpen('covers')}
            />
            <Door
                index={4}
                icon={<Bot size={20} />}
                title="AI Access"
                lines={[ai1, ai2]}
                onOpen={() => onOpen('ai')}
            />
            <Door
                index={5}
                icon={<Database size={20} />}
                title="Library"
                lines={[
                    ctl.isCustomPath ? (where.place ? `${where.place} › ${where.name}` : where.name) : 'The app’s own data folder',
                    'Backups, unused images, cache',
                ]}
                onOpen={() => onOpen('library')}
            />
        </div>
    );
}
