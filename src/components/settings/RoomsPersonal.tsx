import { Heart, Layers, MessageCircleHeart, Plus, ShieldCheck, X } from 'lucide-react';
import { useHoverTooltip } from '../HoverTooltip';
import { cn } from '../../lib/utils_ui';
import { SettingSwitch } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

function greetingForNow(): string {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 18) return 'Good Afternoon';
    return 'Good Evening';
}

export function RoomYou({ ctl }: { ctl: SettingsController }) {
    const shownName = ctl.displayName.trim() || 'Collector';
    const currentYear = String(new Date().getFullYear());

    return (
        <div className="st-grid st-grid-2">
            <section className="st-card">
                <h3 className="st-card-title">Display name</h3>
                <p className="st-card-sub">Home greets you with it, after the time of day.</p>
                <div className="st-greeting" aria-hidden>
                    <span className="st-greeting-eyebrow">On Home</span>
                    <span className="st-greeting-line">{greetingForNow()}, {shownName}</span>
                </div>
                <form
                    className="st-inline-form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        ctl.commitDisplayName();
                    }}
                >
                    <input
                        className="st-field"
                        type="text"
                        value={ctl.displayName}
                        onChange={(event) => ctl.setDisplayNameDraft(event.target.value)}
                        onBlur={ctl.commitDisplayName}
                        placeholder="Collector"
                        aria-label="Display name"
                        maxLength={60}
                    />
                    {ctl.isCustomName && (
                        <button type="button" className="st-btn" onClick={ctl.resetDisplayName}>Reset</button>
                    )}
                </form>
            </section>

            <section className="st-card">
                <h3 className="st-card-title">Years in the sidebar</h3>
                <p className="st-card-sub">Also the years Stats offers. Any year you log in is added on its own.</p>
                <ol className="st-years" aria-label="Years in the sidebar">
                    {ctl.navigationYears.map((year) => (
                        <li key={year} className={cn('st-year', year === currentYear && 'is-current')}>
                            <i aria-hidden />
                            <b>{year}</b>
                            <button
                                type="button"
                                className="st-icon-btn"
                                onClick={() => ctl.removeYear(year)}
                                aria-label={`Remove ${year}`}
                            >
                                <X size={13} strokeWidth={2.6} />
                            </button>
                        </li>
                    ))}
                </ol>
                <form
                    className="st-inline-form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        ctl.addYear();
                    }}
                >
                    <input
                        className="st-field"
                        type="text"
                        inputMode="numeric"
                        value={ctl.yearInput}
                        onChange={(event) => ctl.setYearInput(event.target.value)}
                        placeholder="Add a year, like 2027"
                        aria-label="Add a year"
                        aria-invalid={Boolean(ctl.yearError) || undefined}
                    />
                    <button type="submit" className="st-btn">
                        <Plus size={14} strokeWidth={2.6} />
                        Add
                    </button>
                    <button type="button" className="st-btn is-quiet" onClick={ctl.resetYears}>Reset</button>
                </form>
                {ctl.yearError && <p className="st-error" role="alert">{ctl.yearError}</p>}
            </section>
        </div>
    );
}

export function RoomLook({ ctl }: { ctl: SettingsController }) {
    const { bindTooltip } = useHoverTooltip();

    return (
        <div className="st-grid st-grid-look">
            <section className="st-card st-accent-card">
                <div className="st-accent-side">
                    <h3 className="st-card-title">Accent colour</h3>
                    <div className="st-accent-name">{ctl.colorTheme.name}</div>
                    <p className="st-card-sub">Shows up here</p>
                    <div className="st-accent-preview" aria-hidden>
                        <span className="st-preview-add">
                            <span><Plus size={14} strokeWidth={2.8} /></span>
                            Add Entry
                        </span>
                        <span className="st-preview-nav">
                            <Layers size={16} />
                            Collections
                        </span>
                        <span className="st-preview-switch">
                            <span className="st-switch is-on"><span className="st-switch-knob" /></span>
                            Switches
                        </span>
                    </div>
                </div>
                <div className="st-swatches" role="radiogroup" aria-label="Accent colour">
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
            </section>

            <section className="st-card">
                <h3 className="st-card-title">Window backdrop</h3>
                <p className="st-card-sub">How much of your desktop shows through the app.</p>
                <div className="st-windows" role="radiogroup" aria-label="Window backdrop">
                    <button
                        type="button"
                        role="radio"
                        aria-checked={ctl.glassStyle === 'default'}
                        className={cn('st-window', ctl.glassStyle === 'default' && 'is-on')}
                        onClick={() => ctl.changeGlassStyle('default')}
                    >
                        <span className="st-window-frame is-default" aria-hidden><i /></span>
                        <span>
                            <span className="st-window-name">Default</span>
                            <span className="st-window-note">The page stays solid. Only the sidebar is glass.</span>
                        </span>
                    </button>
                    <button
                        type="button"
                        role="radio"
                        aria-checked={ctl.glassStyle === 'clear'}
                        className={cn('st-window', ctl.glassStyle === 'clear' && 'is-on')}
                        onClick={() => ctl.changeGlassStyle('clear')}
                    >
                        <span className="st-window-frame is-clear" aria-hidden><i /></span>
                        <span>
                            <span className="st-window-name">Clear</span>
                            <span className="st-window-note">Liquid Glass or vibrancy on macOS, Mica on Windows.</span>
                        </span>
                    </button>
                </div>
            </section>
        </div>
    );
}

export function RoomSensitive({ ctl }: { ctl: SettingsController }) {
    const adult = ctl.adultMediaEnabled;
    const aiAvailable = Boolean(ctl.mcpStatus);

    return (
        <>
            <section className="st-card st-banner">
                <span className="st-banner-icon"><ShieldCheck size={21} /></span>
                <div className="st-banner-text">
                    <h3 className="st-banner-title">Show adult media</h3>
                    <p className="st-card-sub">
                        {adult
                            ? 'Shown in your library. Choose below where else they can appear.'
                            : 'Hidden everywhere in the app. Nothing is deleted; turn this back on and they return.'}
                    </p>
                    <div className="st-chips">
                        <span className="st-chip"><Heart size={13} />JAV</span>
                        <span className="st-chip"><Heart size={13} />Hentai</span>
                        <span className="st-chip"><MessageCircleHeart size={13} />Adult Visual Novel</span>
                    </div>
                </div>
                <SettingSwitch
                    large
                    checked={adult}
                    busy={ctl.isAdultPolicyBusy}
                    onChange={(next) => void ctl.toggleAdultMedia(next)}
                    label="Show adult media"
                />
            </section>

            <h3 className="st-label">Where else they can appear</h3>
            <div className={cn('st-grid st-grid-3 st-where', !adult && 'is-dim')}>
                <section className="st-card st-where-card">
                    <div className="st-where-art is-featured" aria-hidden>
                        <span className="st-where-eyebrow">Featured</span>
                        <span className="st-where-bar" />
                    </div>
                    <div className="st-where-row">
                        <div>
                            <h4 className="st-card-title is-small">Home’s featured title</h4>
                            <p className="st-card-sub">The big backdrop.</p>
                        </div>
                        <SettingSwitch
                            checked={adult && ctl.featuredAdultAllowed}
                            disabled={!adult}
                            onChange={ctl.toggleFeaturedAdult}
                            label="Adult titles can be Home’s featured title"
                        />
                    </div>
                </section>
                <section className="st-card st-where-card">
                    <div className="st-where-art is-shelf" aria-hidden>
                        <i /><i /><i /><i /><i />
                    </div>
                    <div className="st-where-row">
                        <div>
                            <h4 className="st-card-title is-small">Recent and On This Day</h4>
                            <p className="st-card-sub">Home’s shelves.</p>
                        </div>
                        <SettingSwitch
                            checked={adult && ctl.dashboardListAdultAllowed}
                            disabled={!adult}
                            onChange={ctl.toggleDashboardListAdult}
                            label="Adult titles in Recent and On This Day"
                        />
                    </div>
                </section>
                <section className="st-card st-where-card">
                    <div className="st-where-art is-ai" aria-hidden>
                        <code>search_media</code>
                        <code>get_media_details</code>
                        <code>list_backlog</code>
                    </div>
                    <div className="st-where-row">
                        <div>
                            <h4 className="st-card-title is-small">AI Access</h4>
                            <p className="st-card-sub">{aiAvailable ? 'Connected assistants.' : 'AI Access is unavailable.'}</p>
                        </div>
                        <SettingSwitch
                            checked={adult && Boolean(ctl.mcpStatus?.adultOptIn)}
                            disabled={!adult || !aiAvailable}
                            busy={ctl.mcpBusyAction === 'adult'}
                            onChange={(next) => void ctl.toggleMcpAdult(next)}
                            label="Share adult titles with AI Access"
                        />
                    </div>
                </section>
            </div>
            <p className="st-footnote">Turning any of these off only hides titles. Nothing is ever deleted.</p>
        </>
    );
}
