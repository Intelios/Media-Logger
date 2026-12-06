// What the Settings search knows about. Each entry is one setting the user
// might look for, filed under the door (room) it lives behind. Keywords hold
// the words people reach for that the label doesn't use ("nsfw", "api key",
// "backup"), so search finds a setting by what it does, not only its name.

export type SettingsRoomId = 'you' | 'look' | 'sensitive' | 'covers' | 'ai' | 'library' | 'about';

export interface SettingsRoomMeta {
    id: SettingsRoomId;
    /** Full name, shown on its door and in the search field's scope chip. */
    label: string;
    /** Shorter name for the hop row under the search field. */
    shortLabel: string;
}

export const SETTINGS_ROOMS: readonly SettingsRoomMeta[] = [
    { id: 'you', label: 'You', shortLabel: 'You' },
    { id: 'look', label: 'Look', shortLabel: 'Look' },
    { id: 'sensitive', label: 'Sensitive content', shortLabel: 'Sensitive' },
    { id: 'covers', label: 'Cover art', shortLabel: 'Cover art' },
    { id: 'ai', label: 'AI Access', shortLabel: 'AI Access' },
    { id: 'library', label: 'Library', shortLabel: 'Library' },
    { id: 'about', label: 'About', shortLabel: 'About' },
];

const ROOM_IDS = new Set<string>(SETTINGS_ROOMS.map((room) => room.id));

export function isSettingsRoomId(value: string | null | undefined): value is SettingsRoomId {
    return value != null && ROOM_IDS.has(value);
}

export function getSettingsRoom(id: SettingsRoomId): SettingsRoomMeta {
    return SETTINGS_ROOMS.find((room) => room.id === id) ?? SETTINGS_ROOMS[0];
}

export type SettingId =
    | 'displayName'
    | 'years'
    | 'accent'
    | 'backdrop'
    | 'adultMedia'
    | 'adultFeatured'
    | 'adultLists'
    | 'adultAi'
    | 'coverSearch'
    | 'tmdbKey'
    | 'gameProvider'
    | 'gameKeys'
    | 'freeProviders'
    | 'mcpServer'
    | 'mcpConnections'
    | 'mcpActivity'
    | 'mcpPrivacy'
    | 'mcpEndpoint'
    | 'discoverAiEndpoint'
    | 'discoverAiNotes'
    | 'discoverAiAdult'
    | 'discoverCache'
    | 'dataFolder'
    | 'backupExport'
    | 'backupImport'
    | 'unusedImages'
    | 'imageCache'
    | 'whatsNew'
    | 'debugInfo'
    | 'appDetails';

export interface SettingsIndexEntry {
    id: SettingId;
    room: SettingsRoomId;
    label: string;
    help: string;
    keywords: string;
}

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
    { id: 'displayName', room: 'you', label: 'Display name', help: 'Home greets you with this.', keywords: 'name greeting collector home hello welcome' },
    { id: 'years', room: 'you', label: 'Years in the sidebar', help: 'Also the years Stats offers. Years you log in are added on their own.', keywords: 'year years sidebar timeline navigation stats add remove' },
    { id: 'accent', room: 'look', label: 'Accent colour', help: 'Lights Add Entry, selections and switches.', keywords: 'theme color colour accent palette tint highlight' },
    { id: 'backdrop', room: 'look', label: 'Window backdrop', help: 'Clear lets the desktop show through.', keywords: 'glass transparent transparency backdrop mica vibrancy clear blur window translucent' },
    { id: 'adultMedia', room: 'sensitive', label: 'Show adult media', help: 'JAV, Hentai and Adult Visual Novel. Off hides them everywhere; nothing is deleted.', keywords: 'adult nsfw 18+ explicit jav hentai porn hide sensitive visual novel' },
    { id: 'adultFeatured', room: 'sensitive', label: 'Adult titles as Home’s featured title', help: 'The big backdrop at the top of Home.', keywords: 'adult nsfw featured hero home backdrop sensitive dashboard' },
    { id: 'adultLists', room: 'sensitive', label: 'Adult titles in Recent and On This Day', help: 'Home’s shelves. They stay visible everywhere else.', keywords: 'adult nsfw recent on this day home shelf shelves sensitive dashboard lists' },
    { id: 'adultAi', room: 'sensitive', label: 'Share adult titles with AI Access', help: 'A separate opt-in for connected assistants.', keywords: 'adult nsfw ai mcp assistant claude codex sensitive' },
    { id: 'coverSearch', room: 'covers', label: 'Cover art search', help: 'Search Cover Art in the entry and backlog forms, and Backlog synopses.', keywords: 'cover covers art poster image search online artwork synopsis' },
    { id: 'tmdbKey', room: 'covers', label: 'TMDB key', help: 'Movies, Shows and K-Dramas.', keywords: 'tmdb api key token movie movies show shows kdrama k-drama' },
    { id: 'gameProvider', room: 'covers', label: 'Game covers from', help: 'IGDB box art, or RAWG wide screenshots.', keywords: 'games game igdb rawg provider box art screenshots' },
    { id: 'gameKeys', room: 'covers', label: 'Game provider keys', help: 'IGDB client ID and secret, or a RAWG key.', keywords: 'igdb rawg twitch client id secret api key token games' },
    { id: 'freeProviders', room: 'covers', label: 'Anime, Books and Albums', help: 'AniList, Open Library and iTunes need no key.', keywords: 'anime anilist book books open library album albums itunes music' },
    { id: 'mcpServer', room: 'ai', label: 'Local MCP server', help: 'Lets assistants you approve read library and backlog data while the app is open.', keywords: 'ai mcp claude codex chatgpt assistant server llm access' },
    { id: 'mcpConnections', room: 'ai', label: 'AI connections', help: 'One credential per assistant, revocable on its own.', keywords: 'ai connection connections credential token revoke client assistant' },
    { id: 'mcpActivity', room: 'ai', label: 'Recent AI access', help: 'What each assistant asked for this session.', keywords: 'ai log activity history access audit' },
    { id: 'mcpPrivacy', room: 'ai', label: 'What assistants can see', help: 'Read-only. Notes, image paths and subtitle flags are never read.', keywords: 'ai privacy read only security data fields' },
    { id: 'mcpEndpoint', room: 'ai', label: 'Choose a new endpoint', help: 'Only if another app took the port.', keywords: 'port endpoint localhost repair url address' },
    { id: 'discoverAiEndpoint', room: 'ai', label: 'Discover AI assistant', help: 'BYOK OpenAI-compatible Chat Completions URL, key, and model (supports local Ollama/LM Studio).', keywords: 'discover ai assistant chat openai openrouter ollama lm studio local llm model url api key recommendations' },
    { id: 'discoverAiNotes', room: 'ai', label: 'Include personal notes in Discover AI', help: 'Off by default. Lets the in-app Discover assistant read entry notes.', keywords: 'discover ai notes privacy personal diary assistant' },
    { id: 'discoverAiAdult', room: 'ai', label: 'Share adult titles with Discover AI', help: 'Off by default. Separate opt-in for the in-app Discover assistant.', keywords: 'discover ai adult nsfw sensitive assistant' },
    { id: 'discoverCache', room: 'ai', label: 'Clear Discover cache', help: 'Clears cached recommendation graphs in discover.db; keeps dismissals and saved chats.', keywords: 'discover cache clear recommendations refresh' },
    { id: 'dataFolder', room: 'library', label: 'Data folder', help: 'Where your database and images live.', keywords: 'data folder directory icloud location path database storage move finder' },
    { id: 'backupExport', room: 'library', label: 'Back up everything', help: 'ZIP with your images, or JSON data only.', keywords: 'backup back up export save zip json copy' },
    { id: 'backupImport', room: 'library', label: 'Restore from a backup', help: 'Entries that already match are skipped.', keywords: 'import restore backup zip json load' },
    { id: 'unusedImages', room: 'library', label: 'Unused images', help: 'Covers nothing uses any more. They go to the Trash.', keywords: 'images unused cleanup clean delete trash space disk orphan' },
    { id: 'imageCache', room: 'library', label: 'Image cache limit', help: 'Resized copies only. Originals are never touched.', keywords: 'cache disk space storage size limit gb' },
    { id: 'whatsNew', room: 'about', label: 'What’s new', help: 'Release notes, bundled for offline reading.', keywords: 'changelog release notes version update new about' },
    { id: 'debugInfo', room: 'about', label: 'Copy debug info', help: 'Paths and versions for a bug report. No titles or notes.', keywords: 'debug info support bug diagnostics report' },
    { id: 'appDetails', room: 'about', label: 'Version and build details', help: 'Identifier, build, runtime and database.', keywords: 'version build tauri react identifier about details environment' },
];

export interface SettingsSearchHit {
    entry: SettingsIndexEntry;
    /** Where the query appears in the label, for highlighting; null when it matched elsewhere. */
    labelMatch: { start: number; end: number } | null;
}

export interface SettingsSearchGroup {
    room: SettingsRoomMeta;
    hits: SettingsSearchHit[];
}

function words(text: string): string[] {
    return text.toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);
}

/**
 * Every query word must start some word of the entry's label, help,
 * keywords or room name. Matching word starts (not substrings) keeps "port"
 * on the endpoint instead of "import" and "support".
 */
export function searchSettings(query: string, scope: SettingsRoomId | null): SettingsSearchGroup[] {
    const trimmed = query.trim().toLowerCase();
    const terms = words(trimmed);
    const groups: SettingsSearchGroup[] = [];

    for (const entry of SETTINGS_INDEX) {
        if (scope && entry.room !== scope) continue;
        const room = getSettingsRoom(entry.room);
        if (terms.length > 0) {
            const haystack = words(`${entry.label} ${entry.help} ${entry.keywords} ${room.label}`);
            if (!terms.every((term) => haystack.some((word) => word.startsWith(term)))) continue;
        }

        const at = trimmed ? entry.label.toLowerCase().indexOf(trimmed) : -1;
        const hit: SettingsSearchHit = {
            entry,
            labelMatch: at >= 0 ? { start: at, end: at + trimmed.length } : null,
        };
        const group = groups.find((candidate) => candidate.room.id === entry.room);
        if (group) group.hits.push(hit);
        else groups.push({ room, hits: [hit] });
    }

    return groups;
}
