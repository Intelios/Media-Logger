import { lazy, Suspense } from 'react';
import { Copy, Loader2 } from 'lucide-react';
import { DB_FILENAME } from '../../lib/db';
import { packageMetadata, type SettingsController } from './useSettingsController';

// The changelog (every release's notes) and its Markdown renderer only load
// once the About door is opened.
const SettingsWhatsNew = lazy(() => import('./SettingsWhatsNew'));

const cleanVersion = (value: string) => value.replace(/^[\^~]/, '');

export function RoomAbout({ ctl }: { ctl: SettingsController }) {
    const meta = ctl.runtimeAppMetadata;

    return (
        <div className="st-grid st-grid-about">
            <section className="st-card st-identity">
                <div className="st-app-mark" aria-hidden />
                <h3 className="st-identity-name">{meta.appName}</h3>
                <div className="st-identity-version">Version {meta.appVersion}</div>
                <p className="st-card-sub">A local-first journal for what you’ve watched, played, read and heard.</p>
                <button type="button" className="st-btn st-full st-gap-top" onClick={() => void ctl.copyDebugInfo()}>
                    <Copy size={14} />
                    Copy debug info
                </button>
                <p className="st-fine is-center">Paths and versions for a bug report. No titles, notes or descriptions.</p>
                <dl className="st-details">
                    <dt>Identifier</dt>
                    <dd>{meta.appIdentifier || '…'}</dd>
                    <dt>Build</dt>
                    <dd>{import.meta.env.DEV ? 'Development' : 'Production'}</dd>
                    <dt>Database</dt>
                    <dd>{DB_FILENAME}</dd>
                    <dt>Tauri</dt>
                    <dd>{cleanVersion(packageMetadata.tauriApiVersion)}</dd>
                    <dt>React</dt>
                    <dd>{cleanVersion(packageMetadata.reactVersion)}</dd>
                    <dt>Fonts</dt>
                    <dd>Inter, Instrument Serif (SIL OFL 1.1)</dd>
                </dl>
            </section>

            <Suspense
                fallback={
                    <section className="st-card st-loading">
                        <Loader2 size={18} className="spin" />
                    </section>
                }
            >
                <SettingsWhatsNew />
            </Suspense>
        </div>
    );
}
