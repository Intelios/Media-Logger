import { Download, ExternalLink, FolderOpen, Loader2, Upload } from 'lucide-react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { DB_FILENAME } from '../../lib/db';
import { IS_MACOS } from '../../lib/platform';
import { describeDataPath } from '../../lib/settings-page/data-path';
import { SettingSegmented } from './SettingsControls';
import type { SettingsController } from './useSettingsController';

export function RoomLibrary({ ctl }: { ctl: SettingsController }) {
    const where = describeDataPath(ctl.currentPath);
    const busy = ctl.mcpBusyAction === 'data-directory';

    return (
        <>
            <section className="st-card st-folder">
                <span className="st-folder-icon"><FolderOpen size={30} strokeWidth={1.8} /></span>
                <div className="st-folder-text">
                    <h3 className="st-label is-inline">Your library lives in</h3>
                    <div className="st-folder-name">{where.name || 'Loading…'}</div>
                    <div className="st-folder-place">
                        {ctl.isCustomPath ? where.place : 'The app’s own data folder (the default)'}
                    </div>
                    <div className="st-chips">
                        <span className="st-chip is-mono">{DB_FILENAME}</span>
                        <span className="st-chip is-mono">assets/</span>
                    </div>
                </div>
                <div className="st-folder-actions">
                    <button
                        type="button"
                        className="st-btn"
                        disabled={!ctl.currentPath || busy}
                        onClick={() => void revealItemInDir(ctl.currentPath)}
                    >
                        <ExternalLink size={14} />
                        {IS_MACOS ? 'Show in Finder' : 'Show in Explorer'}
                    </button>
                    <button
                        type="button"
                        className="st-btn"
                        disabled={ctl.isDataFolderLocked || busy}
                        onClick={() => void ctl.chooseDataFolder()}
                    >
                        {busy && <Loader2 size={14} className="spin" />}
                        {ctl.isDataFolderLocked ? 'Locked to development data' : 'Move to another folder…'}
                    </button>
                    {ctl.isCustomPath && !ctl.isDataFolderLocked && (
                        <button type="button" className="st-btn is-quiet" disabled={busy} onClick={() => void ctl.resetDataFolder()}>
                            Use the default location
                        </button>
                    )}
                </div>
            </section>

            <div className="st-grid st-grid-2">
                <section className="st-card">
                    <h3 className="st-card-title">Back up everything</h3>
                    <p className="st-card-sub">Entries, collections, awards, backlog and profiles, with images and AVG history.</p>
                    <div className="st-inline-form">
                        <SettingSegmented
                            className="st-grow"
                            label="Backup format"
                            value={ctl.backupFormat}
                            onChange={ctl.setBackupFormat}
                            options={[
                                { value: 'zip', label: 'ZIP with images' },
                                { value: 'json', label: 'JSON only' },
                            ]}
                        />
                        <button type="button" className="st-btn is-accent" disabled={ctl.isExporting} onClick={() => void ctl.exportBackup()}>
                            {ctl.isExporting ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                            Export…
                        </button>
                    </div>
                    <p className="st-fine">
                        {ctl.backupFormat === 'zip'
                            ? 'Carries your assets folder, so covers and profile art survive a restore on a new computer.'
                            : 'Smaller and quicker. Images are not included.'}
                    </p>
                    <div className="st-split">
                        <div>
                            <h4 className="st-card-title is-small">Restore from a backup</h4>
                            <p className="st-card-sub">JSON or ZIP. Entries that already match are skipped.</p>
                        </div>
                        <button type="button" className="st-btn" disabled={ctl.isImporting} onClick={() => void ctl.importBackup()}>
                            {ctl.isImporting ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                            Import…
                        </button>
                    </div>
                </section>

                <section className="st-card">
                    <div className="st-card-head">
                        <div>
                            <h3 className="st-card-title">Unused images</h3>
                            <p className="st-card-sub">Covers nothing uses any more. They go to the Trash, so they can be restored.</p>
                        </div>
                        <button type="button" className="st-btn" disabled={ctl.isScanning} onClick={() => void ctl.scanUnusedImages()}>
                            {ctl.isScanning && <Loader2 size={14} className="spin" />}
                            Find
                        </button>
                    </div>
                    <div className="st-split is-stacked">
                        <h4 className="st-card-title is-small">Cache for resized covers</h4>
                        <p className="st-card-sub">Originals are never counted or removed.</p>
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
                    </div>
                </section>
            </div>
        </>
    );
}
