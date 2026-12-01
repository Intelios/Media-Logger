import { useState } from 'react';
import { Image } from 'lucide-react';
import { getEntryTypeIcon } from '../../lib/media-config';
import { cn } from '../../lib/utils_ui';
import { maskSecret, SavedTag, SecretKeyField, SettingSegmented, SettingSwitch } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

function TypeChip({ type, label }: { type: string; label: string }) {
    const Icon = getEntryTypeIcon(type);
    return (
        <span className="st-chip">
            <Icon size={13} />
            {label}
        </span>
    );
}

function IgdbCredentials({ ctl }: { ctl: SettingsController }) {
    const saved = Boolean(ctl.igdbClientId && ctl.igdbClientSecret);
    const [editing, setEditing] = useState(!saved);
    const [clientId, setClientId] = useState('');
    const [secret, setSecret] = useState('');

    if (saved && !editing) {
        return (
            <div className="st-key-row">
                <span className="st-mask"><b>Client ID</b>{maskSecret(ctl.igdbClientId)}</span>
                <span className="st-mask"><b>Secret</b>{'•'.repeat(10)}</span>
                <button
                    type="button"
                    className="st-btn"
                    onClick={() => {
                        setClientId(ctl.igdbClientId);
                        setSecret(ctl.igdbClientSecret);
                        setEditing(true);
                    }}
                >
                    Replace
                </button>
            </div>
        );
    }

    return (
        <form
            className="st-key-row"
            onSubmit={(event) => {
                event.preventDefault();
                ctl.saveIgdbCredentials(clientId, secret);
                setEditing(!(clientId.trim() && secret.trim()));
            }}
        >
            <input
                className="st-field"
                type="text"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder="Client ID"
                aria-label="IGDB client ID"
                spellCheck={false}
                autoComplete="off"
            />
            <input
                className="st-field"
                type="password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                placeholder="Client secret"
                aria-label="IGDB client secret"
                autoComplete="off"
            />
            <button type="submit" className="st-btn is-accent">Save</button>
            {saved && (
                <button type="button" className="st-btn is-quiet" onClick={() => setEditing(false)}>Cancel</button>
            )}
        </form>
    );
}

export function RoomCovers({ ctl }: { ctl: SettingsController }) {
    const isIgdb = ctl.gameProvider === 'igdb';
    const gamesReady = isIgdb ? Boolean(ctl.igdbClientId && ctl.igdbClientSecret) : Boolean(ctl.rawgKey);

    return (
        <>
            <section className="st-card st-banner">
                <span className="st-banner-icon"><Image size={21} /></span>
                <div className="st-banner-text">
                    <h3 className="st-banner-title">Cover art search</h3>
                    <p className="st-card-sub">
                        Adds Search Cover Art to the entry and backlog forms, and fetches Backlog synopses.
                        Nothing is sent until you press Search, and then only the title you typed, to one provider.
                    </p>
                </div>
                <SettingSwitch large checked={ctl.coverArtEnabled} onChange={ctl.toggleCoverArt} label="Cover art search" />
            </section>

            <div className={cn('st-dimmable', !ctl.coverArtEnabled && 'is-dim')}>
                <div className="st-grid st-grid-2">
                    <section className="st-card">
                        <div className="st-card-head">
                            <h3 className="st-card-title">TMDB</h3>
                            {ctl.tmdbKey ? <SavedTag>Ready</SavedTag> : <span className="st-needs">Needs a key</span>}
                        </div>
                        <div className="st-chips">
                            <TypeChip type="Movie" label="Movies" />
                            <TypeChip type="Show" label="Shows" />
                            <TypeChip type="K-Drama" label="K-Dramas" />
                        </div>
                        <SecretKeyField
                            saved={ctl.tmdbKey}
                            onSave={ctl.saveTmdbKey}
                            fieldLabel="API key"
                            placeholder="TMDB API key"
                        />
                        <p className="st-fine">
                            Free at developer.themoviedb.org (Settings › API). This product uses the TMDB API but is not
                            endorsed or certified by TMDB.
                        </p>
                    </section>

                    <section className="st-card">
                        <div className="st-card-head">
                            <h3 className="st-card-title">Games</h3>
                            <SettingSegmented
                                label="Game cover provider"
                                value={ctl.gameProvider}
                                onChange={ctl.changeGameProvider}
                                options={[
                                    { value: 'igdb', label: 'IGDB' },
                                    { value: 'rawg', label: 'RAWG' },
                                ]}
                            />
                        </div>
                        <p className="st-card-sub st-games-note">
                            {isIgdb
                                ? 'IGDB has traditional box art.'
                                : 'RAWG has wide, high-resolution promotional screenshots.'}
                            {' '}
                            {gamesReady ? <SavedTag>Ready</SavedTag> : <span className="st-needs">Needs a key</span>}
                        </p>
                        {isIgdb ? (
                            <IgdbCredentials ctl={ctl} />
                        ) : (
                            <SecretKeyField
                                saved={ctl.rawgKey}
                                onSave={ctl.saveRawgKey}
                                fieldLabel="API key"
                                placeholder="RAWG API key"
                            />
                        )}
                        <p className="st-fine">
                            {isIgdb
                                ? 'Register a free app at dev.twitch.tv/console (two-factor authentication required) and copy its client ID and secret. The access token refreshes on its own.'
                                : 'One free key from rawg.io/apidocs. No sign-in flow, 20,000 requests a month.'}
                        </p>
                    </section>
                </div>

                <section className="st-card st-free">
                    <span className="st-free-label">No key needed</span>
                    {([
                        ['Anime', 'Anime', 'AniList'],
                        ['Book', 'Books', 'Open Library'],
                        ['Album', 'Albums', 'iTunes'],
                    ] as const).map(([type, label, provider]) => {
                        const Icon = getEntryTypeIcon(type);
                        return (
                            <div key={type} className="st-free-item">
                                <span className="st-free-icon"><Icon size={17} /></span>
                                <span>
                                    <span className="st-free-type">{label}</span>
                                    <span className="st-free-provider">{provider}</span>
                                </span>
                            </div>
                        );
                    })}
                </section>
            </div>
        </>
    );
}
