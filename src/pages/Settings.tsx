import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router';
import { CheckCircle2, Search, X } from 'lucide-react';
import { cn } from '../lib/utils_ui';
import { IS_MACOS } from '../lib/platform';
import { useOptionalMainScrollContainer } from '../lib/scroll-container';
import {
    getSettingsRoom,
    isSettingsRoomId,
    searchSettings,
    SETTINGS_ROOMS,
    type SettingsRoomId,
} from '../lib/settings-page/search-index';
import { useSettingsController, type SettingsController } from '../components/settings/useSettingsController';
import { SettingsDoors } from '../components/settings/SettingsDoors';
import { SettingsSearchResults } from '../components/settings/SettingsSearchResults';
import { SettingsDialogs } from '../components/settings/SettingsDialogs';
import { RoomLook, RoomSensitive, RoomYou } from '../components/settings/RoomsPersonal';
import { RoomCovers } from '../components/settings/RoomCovers';
import { RoomAiAccess } from '../components/settings/RoomAiAccess';
import { RoomLibrary } from '../components/settings/RoomLibrary';
import { RoomAbout } from '../components/settings/RoomAbout';

// Words that show what search can do. Each finds settings the app labels
// differently ("nsfw" → Sensitive content, "port" → the AI endpoint).
const TRY_QUERIES = ['backup', 'api key', 'nsfw', 'years', 'colour', 'port'];

function Room({ room, ctl }: { room: SettingsRoomId; ctl: SettingsController }) {
    switch (room) {
        case 'you':
            return <RoomYou ctl={ctl} />;
        case 'look':
            return <RoomLook ctl={ctl} />;
        case 'sensitive':
            return <RoomSensitive ctl={ctl} />;
        case 'covers':
            return <RoomCovers ctl={ctl} />;
        case 'ai':
            return <RoomAiAccess ctl={ctl} />;
        case 'library':
            return <RoomLibrary ctl={ctl} />;
        case 'about':
            return <RoomAbout ctl={ctl} />;
    }
}

/**
 * Settings, search first. The field finds any setting by what it does and
 * puts its control right in the result. Underneath, six doors summarise the
 * current state; each opens a page laid out around what it controls. Inside a
 * door the field searches just that door, and the hop row moves between doors.
 */
export default function Settings() {
    const [searchParams, setSearchParams] = useSearchParams();
    const sectionParam = searchParams.get('section');
    const room = isSettingsRoomId(sectionParam) ? sectionParam : null;
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const scroll = useOptionalMainScrollContainer();
    const ctl = useSettingsController(room);

    const searching = query.trim().length > 0;
    const groups = useMemo(() => (searching ? searchSettings(query, room) : []), [query, room, searching]);
    const roomMeta = room ? getSettingsRoom(room) : null;

    const openRoom = (next: SettingsRoomId | null) => {
        setQuery('');
        setSearchParams(next ? { section: next } : {});
        scroll?.scrollToTop('auto');
    };

    useEffect(() => {
        const handleKeyDown = (event: globalThis.KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                inputRef.current?.focus();
                inputRef.current?.select();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    const handleFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== 'Escape') return;
        if (query) {
            event.preventDefault();
            setQuery('');
        } else if (room) {
            event.preventDefault();
            openRoom(null);
        }
    };

    return (
        <div className={cn('st-page', room && 'is-in-room')}>
            {ctl.toast && (
                <div className="st-toast" role="status">
                    <CheckCircle2 size={17} />
                    <span>{ctl.toast}</span>
                </div>
            )}

            <div className="st-top">
                <h1 className="st-title">Settings</h1>
                <label className="st-search">
                    <Search size={20} strokeWidth={2.2} aria-hidden className="st-search-icon" />
                    {roomMeta && (
                        <button
                            type="button"
                            className="st-scope"
                            onClick={() => openRoom(null)}
                            aria-label={`Leave ${roomMeta.label} and show all settings`}
                        >
                            {roomMeta.label}
                            <X size={13} strokeWidth={2.6} aria-hidden />
                        </button>
                    )}
                    <input
                        ref={inputRef}
                        type="search"
                        className="st-search-input"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={handleFieldKeyDown}
                        placeholder={roomMeta ? `Search ${roomMeta.label.toLowerCase()}` : 'Search settings'}
                        aria-label="Search settings"
                        spellCheck={false}
                        autoComplete="off"
                    />
                    {query ? (
                        <button type="button" className="st-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                            <X size={14} strokeWidth={2.6} />
                        </button>
                    ) : !room && (
                        <kbd className="st-kbd">{IS_MACOS ? '⌘F' : 'Ctrl+F'}</kbd>
                    )}
                </label>
            </div>

            {room && (
                <nav className="st-hops" aria-label="Settings sections">
                    {SETTINGS_ROOMS.map((meta) => (
                        <button
                            key={meta.id}
                            type="button"
                            className={cn('st-hop', meta.id === room && 'is-on')}
                            aria-current={meta.id === room ? 'page' : undefined}
                            onClick={() => openRoom(meta.id)}
                        >
                            <i aria-hidden />
                            {meta.shortLabel}
                        </button>
                    ))}
                </nav>
            )}

            {searching ? (
                <SettingsSearchResults groups={groups} query={query} ctl={ctl} openRoom={openRoom} />
            ) : room ? (
                <div key={room} className="st-room">
                    <Room room={room} ctl={ctl} />
                </div>
            ) : (
                <>
                    <div className="st-try">
                        <span>Try</span>
                        {TRY_QUERIES.map((word) => (
                            <button key={word} type="button" className="st-try-chip" onClick={() => setQuery(word)}>
                                {word}
                            </button>
                        ))}
                    </div>
                    <SettingsDoors ctl={ctl} onOpen={openRoom} />
                    <footer className="st-foot">
                        <span>{ctl.runtimeAppMetadata.appName} {ctl.runtimeAppMetadata.appVersion}</span>
                        <span aria-hidden>·</span>
                        <button type="button" onClick={() => openRoom('about')}>What’s new</button>
                        <span aria-hidden>·</span>
                        <button type="button" onClick={() => void ctl.copyDebugInfo()}>Copy debug info</button>
                    </footer>
                </>
            )}

            <SettingsDialogs ctl={ctl} />
        </div>
    );
}
