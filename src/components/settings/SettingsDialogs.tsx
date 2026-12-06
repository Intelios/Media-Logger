import { AlertCircle, CheckCircle2, Copy, KeyRound, ShieldCheck } from 'lucide-react';
import { BACKUP_TABLE_NAMES, type BackupTableName } from '../../lib/csv-logic';
import {
    buildCodexMcpConfig,
    buildOpenCodeMcpConfig,
    buildVsCodeMcpConfig,
    buildWackCodeMcpFields,
} from '../../lib/mcp';
import { CleanupImagesModal } from '../CleanupImagesModal';
import { ConfirmDialog } from '../ConfirmDialog';
import type { SettingsController } from './useSettingsController';

const IMPORT_TABLE_LABELS: Record<BackupTableName, string> = {
    entries: 'Media entries',
    collections: 'Collections',
    collection_eras: 'Collection eras',
    collection_items: 'Collection items',
    award_years: 'Award years',
    award_templates: 'Award templates',
    award_categories: 'Award categories',
    award_winners: 'Award winners',
    profiles: 'Profiles',
    hidden_profiles: 'Hidden profiles',
    profile_avg_history: 'Profile AVG history',
    backlog_items: 'Backlog items',
};

function ImportResultDialog({ ctl }: { ctl: SettingsController }) {
    const result = ctl.importResult;
    if (!result) return null;

    return (
        <div className="modal-overlay" onClick={ctl.dismissImportResult}>
            <div
                className="modal-content st-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="st-import-title"
                onClick={(event) => event.stopPropagation()}
            >
                <h2 id="st-import-title" className="st-dialog-title">
                    {result.success
                        ? result.warnings.length > 0 ? 'Restored, with warnings' : 'Restored'
                        : 'Restore failed'}
                </h2>
                {result.success ? (
                    <>
                        <div className="st-import-table">
                            <span>Data</span>
                            <span>Added</span>
                            <span>Reused</span>
                            <span>Updated</span>
                            {BACKUP_TABLE_NAMES.map((table) => {
                                const count = result.tableCounts[table];
                                return [
                                    <span key={`${table}-label`}>{IMPORT_TABLE_LABELS[table]}</span>,
                                    <strong key={`${table}-in`} className={count.inserted > 0 ? 'is-accent' : undefined}>{count.inserted}</strong>,
                                    <strong key={`${table}-re`}>{count.reused}</strong>,
                                    <strong key={`${table}-up`}>{count.updated}</strong>,
                                ];
                            })}
                        </div>
                        <div className="st-import-assets">
                            <span>Images restored</span>
                            <strong>{result.assetsRestored}</strong>
                        </div>
                        {result.warnings.length > 0 && (
                            <div className="st-alert is-warning">
                                <AlertCircle size={16} />
                                <div>
                                    {result.warnings.map((warning, index) => (
                                        <p key={`${warning}-${index}`}>{warning}</p>
                                    ))}
                                </div>
                            </div>
                        )}
                    </>
                ) : (
                    <div className="st-alert" role="alert">
                        <AlertCircle size={16} />
                        <div>
                            {result.errors.map((error, index) => (
                                <p key={`${error}-${index}`}>{error}</p>
                            ))}
                        </div>
                    </div>
                )}
                <button type="button" className="st-btn is-accent st-full st-gap-top" onClick={ctl.dismissImportResult}>
                    <CheckCircle2 size={14} />
                    Done
                </button>
            </div>
        </div>
    );
}

function CredentialDialog({ ctl }: { ctl: SettingsController }) {
    const credential = ctl.newCredential;
    if (!credential) return null;

    const fields = [
        { label: 'Codex config.toml', note: 'For Codex only.', value: buildCodexMcpConfig(credential), copyLabel: 'Codex configuration' },
        { label: 'VS Code user mcp.json', note: 'For VS Code; it prompts for the token in a password field.', value: buildVsCodeMcpConfig(credential), copyLabel: 'VS Code configuration' },
        { label: 'OpenCode global opencode.json', note: 'Merge into ~/.config/opencode/opencode.json without replacing other settings.', value: buildOpenCodeMcpConfig(credential), copyLabel: 'OpenCode configuration' },
    ];

    return (
        <div className="modal-overlay">
            <div className="modal-content st-dialog is-wide" role="dialog" aria-modal="true" aria-labelledby="st-credential-title">
                <div className="st-dialog-head">
                    <span className="st-banner-icon"><KeyRound size={20} /></span>
                    <div>
                        <h2 id="st-credential-title" className="st-dialog-title">Connect {credential.credential.label}</h2>
                        <p className="st-card-sub">This token is shown once. Copy it before closing.</p>
                    </div>
                </div>

                <div className="st-alert is-calm">
                    <ShieldCheck size={16} />
                    <span>Media Logger keeps only a one-way hash, so it can’t show this token again.</span>
                </div>

                <div className="st-setup-field">
                    <div className="st-setup-head">
                        <h3>Bearer token</h3>
                        <button type="button" className="st-btn" onClick={() => void ctl.copyText(credential.token, 'Token')}>
                            <Copy size={13} />
                            Copy
                        </button>
                    </div>
                    <code className="st-secret">{credential.token}</code>
                </div>

                <div className="st-setup-field">
                    <div className="st-setup-head">
                        <div>
                            <h3>WackCode</h3>
                            <p>In WackCode, open Settings › MCP servers › New server, choose HTTP, and fill in each field.</p>
                        </div>
                    </div>
                    <dl className="st-fields">
                        {buildWackCodeMcpFields(credential).map((field) => (
                            <div className="st-fields-row" key={field.label}>
                                <dt>{field.label}</dt>
                                <dd>
                                    <code>{field.value}</code>
                                    <button
                                        type="button"
                                        className="st-btn"
                                        aria-label={`Copy WackCode ${field.label.toLowerCase()}`}
                                        onClick={() => void ctl.copyText(field.value, `WackCode ${field.label.toLowerCase()}`)}
                                    >
                                        <Copy size={13} />
                                        Copy
                                    </button>
                                </dd>
                            </div>
                        ))}
                    </dl>
                </div>

                {fields.map((field) => (
                    <div className="st-setup-field" key={field.label}>
                        <div className="st-setup-head">
                            <div>
                                <h3>{field.label}</h3>
                                <p>{field.note}</p>
                            </div>
                            <button type="button" className="st-btn" onClick={() => void ctl.copyText(field.value, field.copyLabel)}>
                                <Copy size={13} />
                                Copy
                            </button>
                        </div>
                        <pre className="st-config"><code>{field.value}</code></pre>
                    </div>
                ))}

                <div className="st-alert is-warning">
                    <AlertCircle size={16} />
                    <span>Use this connection with one assistant only. Make a new one for each, so each can be revoked on its own.</span>
                </div>

                <button type="button" className="st-btn is-accent st-full st-gap-top" onClick={ctl.dismissNewCredential}>
                    <CheckCircle2 size={14} />
                    I’ve saved the token
                </button>
            </div>
        </div>
    );
}

export function SettingsDialogs({ ctl }: { ctl: SettingsController }) {
    return (
        <>
            <ImportResultDialog ctl={ctl} />
            <CredentialDialog ctl={ctl} />

            <CleanupImagesModal
                isOpen={ctl.showCleanupModal}
                orphans={ctl.cleanupScan?.orphans ?? []}
                dataDir={ctl.cleanupScan?.dataDir ?? ''}
                onClose={() => ctl.setShowCleanupModal(false)}
                onTrashed={(trashedNames) => {
                    const trashed = new Set(trashedNames);
                    ctl.setCleanupScan((previous) =>
                        previous
                            ? { ...previous, orphans: previous.orphans.filter((orphan) => !trashed.has(orphan.name)) }
                            : previous
                    );
                }}
                showToast={ctl.showToast}
            />

            <ConfirmDialog
                isOpen={ctl.showEndpointConfirm}
                tone="default"
                title="Choose a New MCP Endpoint?"
                subtitle="Existing AI clients will need updated configuration"
                confirmLabel="Choose New Endpoint"
                onClose={() => ctl.setShowEndpointConfirm(false)}
                onConfirm={ctl.chooseNewEndpoint}
            >
                Media Logger will select and save a new local port. Existing credentials remain valid, but every connected AI client must be updated with the new endpoint.
            </ConfirmDialog>

            <ConfirmDialog
                isOpen={ctl.showAdultConfirm}
                tone="default"
                title="Hide Adult Media?"
                subtitle="Nothing is deleted — this can be undone"
                confirmLabel="Hide"
                onClose={() => ctl.setShowAdultConfirm(false)}
                onConfirm={ctl.hideAdultMedia}
            >
                {ctl.adultCount} existing adult {ctl.adultCount === 1 ? 'entry' : 'entries'} will be hidden everywhere
                (collection, stats, search, backlog, random pick, and review). Nothing is deleted — turn this
                back on anytime to restore them.
            </ConfirmDialog>
        </>
    );
}
