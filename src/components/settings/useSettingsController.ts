import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { writeTextFile, readTextFile } from '@tauri-apps/plugin-fs';
import { appLocalDataDir } from '@tauri-apps/api/path';
import { getIdentifier, getName, getVersion } from '@tauri-apps/api/app';
import {
    createFailedImportResult,
    exportToFile,
    importFromFile,
    getDataStats,
    type ImportResult,
} from '../../lib/csv-logic';
import { DB_FILENAME, dbService } from '../../lib/db';
import { scanOrphanedImages, type ScanResult } from '../../lib/image-cleanup';
import {
    getDataDirectory,
    setDataDirectory,
    clearDataDirectory,
    hasCustomDataDirectory,
    getDisplayName,
    setDisplayName,
    clearDisplayName,
    hasCustomDisplayName,
    getNavigationYears,
    isAdultMediaEnabled,
    setAdultMediaEnabled,
    isFeaturedAdultAllowed,
    setFeaturedAdultAllowed,
    isDashboardListAdultAllowed,
    setDashboardListAdultAllowed,
    isCoverArtEnabled,
    setCoverArtEnabled,
    getTmdbApiKey,
    setTmdbApiKey,
    getIgdbClientId,
    setIgdbClientId,
    getIgdbClientSecret,
    setIgdbClientSecret,
    getRawgApiKey,
    setRawgApiKey,
    getGameCoverProvider,
    setGameCoverProvider,
    type GameCoverProvider,
} from '../../lib/settings';
import { useTheme } from '../../lib/ThemeContext';
import { getCurrentYearString, updateNavigationYears } from '../../lib/navigation-years';
import {
    chooseNewMcpEndpoint,
    clearMcpAccessLog,
    createMcpCredential,
    getMcpAccessLog,
    getMcpStatus,
    resyncMcpDatabase,
    revokeMcpCredential,
    setMcpAdultOptIn,
    setMcpEnabled,
    setMcpGlobalAdultEnabled,
    suspendMcpRuntime,
    type McpAuditEvent,
    type McpCredentialSecret,
    type McpStatus,
} from '../../lib/mcp';
import {
    clearDiscoverAiKey,
    clearDiscoverCache,
    fetchDiscoverModels,
    getDiscoverAiConfig,
    getDiscoverCacheStats,
    resyncDiscoverRuntime,
    saveDiscoverAiConfig,
    setDiscoverGlobalAdultPolicy,
    suspendDiscoverRuntime,
    type DiscoverAiConfigView,
    type DiscoverCacheStats,
    type ModelOption,
} from '../../lib/discover';
import { invalidateMediaQueries, mediaQueryKeys } from '../../lib/query-client';
import packageJson from '../../../package.json';
import { IS_DATA_DIRECTORY_ISOLATED } from '../../lib/performance-mode';
import { getImageCacheLimitGiB, initializeImageService, setImageCacheLimitGiB } from '../../lib/image-service';
import type { SettingsRoomId } from '../../lib/settings-page/search-index';

export type BackupFormat = 'json' | 'zip';
export type ImageCacheLimit = 1 | 3 | 5;

type BackupZipReadResult = {
    backupJson: string;
};

type ExtractBackupAssetsResult = {
    assetsRestored: number;
    cleanupWarnings: string[];
};

export const packageMetadata = {
    packageName: packageJson.name,
    packageVersion: packageJson.version,
    tauriApiVersion: packageJson.dependencies['@tauri-apps/api'] ?? 'Unknown',
    tauriCliVersion: packageJson.devDependencies['@tauri-apps/cli'] ?? 'Unknown',
    reactVersion: packageJson.dependencies.react ?? 'Unknown',
};

function getEnvironmentInfo() {
    return {
        platform: navigator.platform || 'Unknown',
        userAgent: navigator.userAgent || 'Unknown',
        language: navigator.language || 'Unknown',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown',
        viewport: `${window.innerWidth} x ${window.innerHeight}`,
        screen: `${window.screen.width} x ${window.screen.height}`,
        devicePixelRatio: String(window.devicePixelRatio || 1),
        hardwareConcurrency: navigator.hardwareConcurrency
            ? `${navigator.hardwareConcurrency} logical processors`
            : 'Unknown',
    };
}

/**
 * Everything the Settings page reads and changes, in one place, so the doors,
 * the search results and the dialogs all act on the same state. `room` is the
 * door that's open: AI Access only polls the native server while its door is.
 */
export function useSettingsController(room: SettingsRoomId | null) {
    const [toast, setToast] = useState<string | null>(null);
    const toastTimeoutRef = useRef<number | null>(null);

    const showToast = useCallback((message: string) => {
        setToast(message);
        if (toastTimeoutRef.current !== null) window.clearTimeout(toastTimeoutRef.current);
        toastTimeoutRef.current = window.setTimeout(() => setToast(null), 3000);
    }, []);

    useEffect(() => () => {
        if (toastTimeoutRef.current !== null) window.clearTimeout(toastTimeoutRef.current);
    }, []);

    const [runtimeAppMetadata, setRuntimeAppMetadata] = useState({
        appName: 'Media Logger',
        appVersion: packageJson.version,
        appIdentifier: '',
    });

    // ── You ──────────────────────────────────────────────────────────────
    const [displayName, setDisplayNameDraft] = useState<string>(() => getDisplayName());
    const [savedDisplayName, setSavedDisplayName] = useState<string>(() => getDisplayName());
    const [isCustomName, setIsCustomName] = useState(() => hasCustomDisplayName());
    const [navigationYears, setNavigationYearsState] = useState<string[]>(() => getNavigationYears());
    const [yearInput, setYearInput] = useState('');
    const [yearError, setYearError] = useState('');

    // ── Look ─────────────────────────────────────────────────────────────
    const { colorTheme, glassStyle, setColorTheme, setGlassStyle, colorThemes } = useTheme();

    // ── Sensitive content ────────────────────────────────────────────────
    const [adultMediaEnabled, setAdultMediaEnabledState] = useState<boolean>(() => isAdultMediaEnabled());
    const [showAdultConfirm, setShowAdultConfirm] = useState(false);
    const [adultCount, setAdultCount] = useState(0);
    const [isAdultPolicyBusy, setIsAdultPolicyBusy] = useState(false);
    const adultPolicyBusyRef = useRef(false);
    const [featuredAdultAllowed, setFeaturedAdultAllowedState] = useState<boolean>(() => isFeaturedAdultAllowed());
    const [dashboardListAdultAllowed, setDashboardListAdultAllowedState] = useState<boolean>(() => isDashboardListAdultAllowed());

    // ── Cover art ────────────────────────────────────────────────────────
    const [coverArtEnabled, setCoverArtEnabledState] = useState<boolean>(() => isCoverArtEnabled());
    const [tmdbKey, setTmdbKeyState] = useState<string>(() => getTmdbApiKey() ?? '');
    const [igdbClientId, setIgdbClientIdState] = useState<string>(() => getIgdbClientId() ?? '');
    const [igdbClientSecret, setIgdbClientSecretState] = useState<string>(() => getIgdbClientSecret() ?? '');
    const [rawgKey, setRawgKeyState] = useState<string>(() => getRawgApiKey() ?? '');
    const [gameProvider, setGameProviderState] = useState<GameCoverProvider>(() => getGameCoverProvider());

    // ── Library ──────────────────────────────────────────────────────────
    const [currentPath, setCurrentPath] = useState('');
    const [defaultPath, setDefaultPath] = useState('');
    const [isCustomPath, setIsCustomPath] = useState(() => hasCustomDataDirectory());
    const [backupFormat, setBackupFormat] = useState<BackupFormat>('zip');
    const [isExporting, setIsExporting] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const [importResult, setImportResult] = useState<ImportResult | null>(null);
    const [cacheLimit, setCacheLimitState] = useState<ImageCacheLimit>(() => getImageCacheLimitGiB());
    const [isCacheLimitBusy, setIsCacheLimitBusy] = useState(false);
    const [isScanning, setIsScanning] = useState(false);
    const [cleanupScan, setCleanupScan] = useState<ScanResult | null>(null);
    const [showCleanupModal, setShowCleanupModal] = useState(false);

    // ── AI Access ────────────────────────────────────────────────────────
    const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);
    const [mcpAccessLog, setMcpAccessLog] = useState<McpAuditEvent[]>([]);
    const [mcpLoadError, setMcpLoadError] = useState<string | null>(null);
    const [mcpBusyAction, setMcpBusyAction] = useState<string | null>(null);
    const [connectionLabel, setConnectionLabel] = useState('');
    const [connectionError, setConnectionError] = useState('');
    const [newCredential, setNewCredential] = useState<McpCredentialSecret | null>(null);
    const [showEndpointConfirm, setShowEndpointConfirm] = useState(false);

    // ── Discover AI Assistant ────────────────────────────────────────────
    const [discoverAiConfig, setDiscoverAiConfig] = useState<DiscoverAiConfigView | null>(null);
    const [discoverCacheStats, setDiscoverCacheStats] = useState<DiscoverCacheStats | null>(null);
    const [discoverAiBusy, setDiscoverAiBusy] = useState(false);
    const [discoverAiError, setDiscoverAiError] = useState<string | null>(null);
    const [discoverModels, setDiscoverModels] = useState<ModelOption[]>([]);
    const [isFetchingDiscoverModels, setIsFetchingDiscoverModels] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void Promise.all([getName(), getVersion(), getIdentifier()])
            .then(([appName, appVersion, appIdentifier]) => {
                if (!cancelled) setRuntimeAppMetadata({ appName, appVersion, appIdentifier });
            })
            .catch((error: unknown) => {
                console.error('Unable to load runtime application metadata:', error);
            });
        void Promise.all([getDataDirectory(), appLocalDataDir()])
            .then(([dataDir, appDir]) => {
                if (cancelled) return;
                setCurrentPath(dataDir);
                setDefaultPath(appDir);
                setIsCustomPath(hasCustomDataDirectory());
            })
            .catch((error: unknown) => {
                console.error('Unable to load the data directory:', error);
            });
        // AI Access state shows on the doors and in Sensitive content, so it
        // loads once up front; only the AI Access door keeps it polled.
        void Promise.all([getMcpStatus(), getMcpAccessLog()])
            .then(([status, accessLog]) => {
                if (cancelled) return;
                setMcpStatus(status);
                setMcpAccessLog(accessLog);
            })
            .catch((error: unknown) => {
                if (!cancelled) setMcpLoadError(String(error));
            });
        void getDiscoverAiConfig()
            .then((config) => {
                if (!cancelled) setDiscoverAiConfig(config);
            })
            .catch((error: unknown) => {
                if (!cancelled) setDiscoverAiError(String(error));
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const refreshMcpData = useCallback(async () => {
        const [status, accessLog] = await Promise.all([getMcpStatus(), getMcpAccessLog()]);
        setMcpStatus(status);
        setMcpAccessLog(accessLog);
        setMcpLoadError(null);
    }, []);

    useEffect(() => {
        if (room !== 'ai') return;
        let cancelled = false;
        const refresh = async () => {
            try {
                const [status, accessLog, aiConfig, cacheStats] = await Promise.all([
                    getMcpStatus(),
                    getMcpAccessLog(),
                    getDiscoverAiConfig(),
                    getDiscoverCacheStats().catch(() => null),
                ]);
                if (cancelled) return;
                setMcpStatus(status);
                setMcpAccessLog(accessLog);
                setDiscoverAiConfig(aiConfig);
                if (cacheStats) setDiscoverCacheStats(cacheStats);
                setMcpLoadError(null);
            } catch (error) {
                if (!cancelled) setMcpLoadError(String(error));
            }
        };
        void refresh();
        const refreshTimer = window.setInterval(() => void refresh(), 5000);
        return () => {
            cancelled = true;
            window.clearInterval(refreshTimer);
        };
    }, [room]);

    // ── You ──────────────────────────────────────────────────────────────

    const commitDisplayName = () => {
        if (displayName.trim() === savedDisplayName.trim()) return;
        setDisplayName(displayName);
        const saved = getDisplayName();
        setDisplayNameDraft(saved);
        setSavedDisplayName(saved);
        setIsCustomName(hasCustomDisplayName());
        showToast('Display name saved');
    };

    const resetDisplayName = () => {
        clearDisplayName();
        const saved = getDisplayName();
        setDisplayNameDraft(saved);
        setSavedDisplayName(saved);
        setIsCustomName(false);
        showToast('Display name reset');
    };

    const saveNavigationYears = (years: string[]) => {
        setNavigationYearsState(updateNavigationYears(years));
    };

    const addYear = () => {
        const trimmed = yearInput.trim();
        if (!/^\d{4}$/.test(trimmed)) {
            setYearError('Enter a 4-digit year, like 2027.');
            return;
        }
        if (navigationYears.includes(trimmed)) {
            setYearError('That year is already in the sidebar.');
            return;
        }
        saveNavigationYears([...navigationYears, trimmed]);
        setYearInput('');
        setYearError('');
        showToast(`Added ${trimmed} to the sidebar`);
    };

    const removeYear = (year: string) => {
        const next = navigationYears.filter((y) => y !== year);
        if (next.length === 0) {
            setYearError('Keep at least one year.');
            return;
        }
        saveNavigationYears(next);
        setYearError('');
        showToast(`Removed ${year} from the sidebar`);
    };

    const resetYears = () => {
        saveNavigationYears([getCurrentYearString()]);
        setYearError('');
        showToast('Years reset to this year');
    };

    // ── Look ─────────────────────────────────────────────────────────────

    const changeGlassStyle = (style: typeof glassStyle) => {
        if (style === glassStyle) return;
        setGlassStyle(style);
        showToast(style === 'clear' ? 'Backdrop set to Clear' : 'Backdrop set to Default');
    };

    // ── Sensitive content ────────────────────────────────────────────────

    const applyAdultMedia = async (enabled: boolean) => {
        if (adultPolicyBusyRef.current) return;
        adultPolicyBusyRef.current = true;
        setIsAdultPolicyBusy(true);

        try {
            if (!enabled) {
                const status = await setMcpGlobalAdultEnabled(false);
                setMcpStatus(status);
                setMcpLoadError(null);
                void setDiscoverGlobalAdultPolicy(false)
                    .then(setDiscoverAiConfig)
                    .catch(() => {});

                setAdultMediaEnabled(false);
                setAdultMediaEnabledState(false);
                showToast('Adult media hidden');
                return;
            }

            // Enabling the app-wide preference first is safe because MCP remains
            // fail-closed until its native policy update succeeds.
            setAdultMediaEnabled(true);
            setAdultMediaEnabledState(true);
            void setDiscoverGlobalAdultPolicy(true)
                .then(setDiscoverAiConfig)
                .catch(() => {});
            try {
                const status = await setMcpGlobalAdultEnabled(true);
                setMcpStatus(status);
                setMcpLoadError(null);
                showToast('Adult media shown');
            } catch (error) {
                console.error('Unable to update AI Access adult policy:', error);
                setMcpLoadError(String(error));
                showToast('Adult media shown; AI Access remains filtered');
            }
        } catch (error) {
            console.error('Unable to update AI Access adult policy:', error);
            setMcpLoadError(String(error));
            showToast('Adult media was not hidden because AI Access could not be secured');
            throw error;
        } finally {
            adultPolicyBusyRef.current = false;
            setIsAdultPolicyBusy(false);
        }
    };

    const toggleAdultMedia = async (enabled: boolean) => {
        if (enabled === adultMediaEnabled || adultPolicyBusyRef.current) return;
        // Turning off while adult entries exist: confirm they'll be hidden (not deleted).
        if (!enabled) {
            adultPolicyBusyRef.current = true;
            setIsAdultPolicyBusy(true);
            try {
                const count = await dbService.countAdultEntries();
                if (count > 0) {
                    setAdultCount(count);
                    setShowAdultConfirm(true);
                    return;
                }
            } finally {
                adultPolicyBusyRef.current = false;
                setIsAdultPolicyBusy(false);
            }
        }
        try {
            await applyAdultMedia(enabled);
        } catch {
            // applyAdultMedia reports the fail-closed error to the user.
        }
    };

    const toggleFeaturedAdult = (allowed: boolean) => {
        if (allowed === featuredAdultAllowed) return;
        setFeaturedAdultAllowed(allowed);
        setFeaturedAdultAllowedState(allowed);
        showToast(allowed ? 'Adult titles can be featured on Home' : 'Adult titles kept out of Home’s featured spot');
    };

    const toggleDashboardListAdult = (allowed: boolean) => {
        if (allowed === dashboardListAdultAllowed) return;
        setDashboardListAdultAllowed(allowed);
        setDashboardListAdultAllowedState(allowed);
        showToast(allowed ? 'Adult titles shown on Home’s shelves' : 'Adult titles kept off Home’s shelves');
    };

    const toggleMcpAdult = async (enabled: boolean) => {
        if (!mcpStatus || !adultMediaEnabled || mcpStatus.adultOptIn === enabled || mcpBusyAction) return;

        setMcpBusyAction('adult');
        try {
            const status = await setMcpAdultOptIn(enabled);
            setMcpStatus(status);
            setMcpLoadError(null);
            showToast(enabled ? 'Adult titles shared with AI Access' : 'Adult titles kept from AI Access');
        } catch (error) {
            console.error('Unable to update AI Access adult opt-in:', error);
            setMcpLoadError(String(error));
            showToast('Unable to update the AI Access adult setting');
        } finally {
            setMcpBusyAction(null);
        }
    };

    // ── Cover art ────────────────────────────────────────────────────────

    const toggleCoverArt = (enabled: boolean) => {
        setCoverArtEnabled(enabled);
        setCoverArtEnabledState(enabled);
    };

    const changeGameProvider = (provider: GameCoverProvider) => {
        setGameCoverProvider(provider);
        setGameProviderState(provider);
    };

    const saveTmdbKey = (value: string) => {
        setTmdbApiKey(value);
        setTmdbKeyState(value.trim());
        showToast(value.trim() ? 'TMDB key saved' : 'TMDB key cleared');
    };

    const saveIgdbCredentials = (clientId: string, clientSecret: string) => {
        setIgdbClientId(clientId);
        setIgdbClientSecret(clientSecret);
        setIgdbClientIdState(clientId.trim());
        setIgdbClientSecretState(clientSecret.trim());
        const complete = Boolean(clientId.trim() && clientSecret.trim());
        showToast(complete ? 'IGDB client ID and secret saved' : 'IGDB credentials cleared');
    };

    const saveRawgKey = (value: string) => {
        setRawgApiKey(value);
        setRawgKeyState(value.trim());
        showToast(value.trim() ? 'RAWG key saved' : 'RAWG key cleared');
    };

    // ── AI Access ────────────────────────────────────────────────────────

    const syncMcpForDataDirectory = async (): Promise<boolean> => {
        try {
            const status = await resyncMcpDatabase();
            setMcpStatus(status);
            setMcpLoadError(null);
            return true;
        } catch (error) {
            console.error('AI Access database resync failed:', error);
            setMcpLoadError(String(error));
            return false;
        }
    };

    const toggleMcpEnabled = async (enabled: boolean) => {
        if (!mcpStatus || mcpStatus.enabled === enabled || mcpBusyAction) return;

        setMcpBusyAction('enabled');
        try {
            const status = await setMcpEnabled(enabled);
            setMcpStatus(status);
            setMcpLoadError(null);
            showToast(enabled ? 'AI Access turned on' : 'AI Access turned off');
        } catch (error) {
            console.error('Unable to update AI Access:', error);
            setMcpLoadError(String(error));
            showToast('Unable to update AI Access');
        } finally {
            setMcpBusyAction(null);
        }
    };

    const createConnection = async () => {
        const label = connectionLabel.trim();
        if (!label) {
            setConnectionError('Name it so you can tell connections apart and revoke one later.');
            return;
        }
        if (!mcpStatus?.endpoint || mcpBusyAction) return;

        setMcpBusyAction('create-credential');
        setConnectionError('');
        try {
            const secret = await createMcpCredential(label);
            setNewCredential(secret);
            setConnectionLabel('');
            await refreshMcpData();
        } catch (error) {
            console.error('Unable to create AI Access connection:', error);
            setConnectionError(String(error));
        } finally {
            setMcpBusyAction(null);
        }
    };

    const revokeConnection = async (credentialId: string, label: string) => {
        if (mcpBusyAction) return;

        setMcpBusyAction(`revoke-${credentialId}`);
        try {
            const status = await revokeMcpCredential(credentialId);
            setMcpStatus(status);
            setMcpLoadError(null);
            showToast(`${label} can no longer connect`);
        } catch (error) {
            console.error('Unable to revoke AI Access connection:', error);
            setMcpLoadError(String(error));
            showToast('Unable to revoke that connection');
        } finally {
            setMcpBusyAction(null);
        }
    };

    const clearAccessLog = async () => {
        if (mcpBusyAction) return;

        setMcpBusyAction('clear-log');
        try {
            await clearMcpAccessLog();
            setMcpAccessLog([]);
            showToast('Recent AI access cleared');
        } catch (error) {
            console.error('Unable to clear AI access activity:', error);
            setMcpLoadError(String(error));
            showToast('Unable to clear recent activity');
        } finally {
            setMcpBusyAction(null);
        }
    };

    const chooseNewEndpoint = async () => {
        if (mcpBusyAction) return;

        setMcpBusyAction('endpoint');
        try {
            const status = await chooseNewMcpEndpoint();
            setMcpStatus(status);
            setMcpLoadError(null);
            showToast('New local endpoint chosen');
        } catch (error) {
            console.error('Unable to choose a new MCP endpoint:', error);
            setMcpLoadError(String(error));
            showToast('Unable to choose a new endpoint');
            throw error;
        } finally {
            setMcpBusyAction(null);
        }
    };

    const copyText = async (value: string, label: string) => {
        try {
            await navigator.clipboard.writeText(value);
            showToast(`${label} copied`);
        } catch (error) {
            console.error(`Unable to copy ${label.toLowerCase()}:`, error);
            showToast(`Unable to copy ${label.toLowerCase()}`);
        }
    };

    // ── Discover AI Assistant ────────────────────────────────────────────

    const saveDiscoverAiConnection = async (baseUrl: string, apiKey: string | undefined, model: string) => {
        if (discoverAiBusy) return;
        setDiscoverAiBusy(true);
        setDiscoverAiError(null);
        try {
            const view = await saveDiscoverAiConfig({
                baseUrl,
                ...(apiKey !== undefined ? { apiKey } : {}),
                model,
            });
            setDiscoverAiConfig(view);
            void invalidateMediaQueries(mediaQueryKeys.discoverAiConfig());
            showToast('Discover AI settings saved');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
            showToast('Could not save Discover AI settings');
        } finally {
            setDiscoverAiBusy(false);
        }
    };

    const clearDiscoverAiApiKey = async () => {
        if (discoverAiBusy) return;
        setDiscoverAiBusy(true);
        setDiscoverAiError(null);
        try {
            const view = await clearDiscoverAiKey();
            setDiscoverAiConfig(view);
            void invalidateMediaQueries(mediaQueryKeys.discoverAiConfig());
            showToast('Discover AI key removed');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
        } finally {
            setDiscoverAiBusy(false);
        }
    };

    const fetchDiscoverAvailableModels = async (baseUrl: string, apiKey?: string) => {
        if (isFetchingDiscoverModels) return;
        setIsFetchingDiscoverModels(true);
        setDiscoverAiError(null);
        try {
            const models = await fetchDiscoverModels(baseUrl, apiKey);
            setDiscoverModels(models);
            showToast(models.length > 0 ? `Found ${models.length} models` : 'No models returned by endpoint');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
        } finally {
            setIsFetchingDiscoverModels(false);
        }
    };

    const toggleDiscoverAiNotes = async (includeNotes: boolean) => {
        if (discoverAiBusy) return;
        setDiscoverAiBusy(true);
        setDiscoverAiError(null);
        try {
            const view = await saveDiscoverAiConfig({ includeNotes });
            setDiscoverAiConfig(view);
            void invalidateMediaQueries(mediaQueryKeys.discoverAiConfig());
            showToast(includeNotes ? 'Discover AI can now read personal notes' : 'Personal notes excluded from Discover AI');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
        } finally {
            setDiscoverAiBusy(false);
        }
    };

    const toggleDiscoverAiAdult = async (adultOptIn: boolean) => {
        if (discoverAiBusy) return;
        setDiscoverAiBusy(true);
        setDiscoverAiError(null);
        try {
            const view = await saveDiscoverAiConfig({ adultOptIn });
            setDiscoverAiConfig(view);
            void invalidateMediaQueries(mediaQueryKeys.discoverAiConfig());
            showToast(adultOptIn ? 'Discover AI may read adult entries' : 'Adult entries excluded from Discover AI');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
        } finally {
            setDiscoverAiBusy(false);
        }
    };

    const clearDiscoverRecommendationCache = async () => {
        if (discoverAiBusy) return;
        setDiscoverAiBusy(true);
        setDiscoverAiError(null);
        try {
            const stats = await clearDiscoverCache();
            setDiscoverCacheStats(stats);
            void invalidateMediaQueries(mediaQueryKeys.discover);
            showToast('Discover cache cleared');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setDiscoverAiError(message);
        } finally {
            setDiscoverAiBusy(false);
        }
    };

    // ── Library ──────────────────────────────────────────────────────────

    const chooseDataFolder = async () => {
        if (IS_DATA_DIRECTORY_ISOLATED) {
            showToast('Development data is permanently isolated');
            return;
        }
        if (mcpBusyAction) return;

        const selected = await open({
            directory: true,
            multiple: false,
            title: 'Select Data Directory',
        });

        if (selected && typeof selected === 'string') {
            setMcpBusyAction('data-directory');
            try {
                const suspendedStatus = await suspendMcpRuntime();
                setMcpStatus(suspendedStatus);
                await suspendDiscoverRuntime();
                setDataDirectory(selected);
                await initializeImageService(true);
                setCurrentPath(selected);
                setIsCustomPath(true);
                const mcpSynced = await syncMcpForDataDirectory();
                void resyncDiscoverRuntime().catch(() => {});
                showToast(mcpSynced
                    ? 'Data folder changed'
                    : 'Data folder changed; AI Access remains unavailable');
            } catch (error) {
                console.error('Unable to safely change the data directory:', error);
                setMcpLoadError(String(error));
                showToast('Data folder was not changed because AI Access could not be suspended');
            } finally {
                setMcpBusyAction(null);
            }
        }
    };

    const resetDataFolder = async () => {
        if (mcpBusyAction) return;

        setMcpBusyAction('data-directory');
        try {
            const appDir = await appLocalDataDir();
            const suspendedStatus = await suspendMcpRuntime();
            setMcpStatus(suspendedStatus);
            await suspendDiscoverRuntime();
            clearDataDirectory();
            await initializeImageService(true);
            setCurrentPath(appDir);
            setIsCustomPath(false);
            const mcpSynced = await syncMcpForDataDirectory();
            void resyncDiscoverRuntime().catch(() => {});
            showToast(mcpSynced
                ? 'Back to the default location'
                : 'Default restored; AI Access remains unavailable');
        } catch (error) {
            console.error('Unable to safely reset the data directory:', error);
            setMcpLoadError(String(error));
            showToast('Data folder was not reset because AI Access could not be suspended');
        } finally {
            setMcpBusyAction(null);
        }
    };

    const exportBackup = async () => {
        if (isExporting) return;
        setIsExporting(true);
        try {
            const today = new Date().toISOString().split('T')[0];
            const content = await exportToFile();
            if (backupFormat === 'zip') {
                const filePath = await save({
                    defaultPath: `media-logger-backup-${today}.zip`,
                    filters: [{ name: 'ZIP', extensions: ['zip'] }],
                });
                if (!filePath) return;
                const dataDir = await getDataDirectory();
                await invoke('create_backup_zip', { outputPath: filePath, backupJson: content, dataDir });
                showToast('ZIP backup saved');
            } else {
                const filePath = await save({
                    defaultPath: `media-logger-backup-${today}.json`,
                    filters: [{ name: 'JSON', extensions: ['json'] }],
                });
                if (!filePath) return;
                await writeTextFile(filePath, content);
                showToast('JSON backup saved');
            }
        } catch (error) {
            console.error('Export error:', error);
            showToast('Export failed: ' + String(error));
        } finally {
            setIsExporting(false);
        }
    };

    const importBackup = async () => {
        try {
            const filePath = await open({
                multiple: false,
                filters: [{ name: 'Backup Files', extensions: ['json', 'zip'] }],
            });
            if (!filePath || typeof filePath !== 'string') return;

            setIsImporting(true);
            let result: ImportResult;

            if (filePath.toLowerCase().endsWith('.zip')) {
                const { backupJson } = await invoke<BackupZipReadResult>('read_backup_zip', { filePath });
                result = await importFromFile(backupJson);

                if (result.success) {
                    try {
                        const dataDir = await getDataDirectory();
                        const { assetsRestored, cleanupWarnings } = await invoke<ExtractBackupAssetsResult>('extract_backup_assets', {
                            filePath,
                            dataDir,
                        });
                        result = {
                            ...result,
                            assetsRestored,
                            warnings: [...result.warnings, ...cleanupWarnings],
                        };
                    } catch (assetError) {
                        result = {
                            ...result,
                            warnings: [...result.warnings, `Assets could not be fully restored: ${String(assetError)}`],
                        };
                    }
                }
            } else {
                const content = await readTextFile(filePath);
                result = await importFromFile(content);
            }

            setImportResult(result);

            // Imported entries may introduce new years — refresh the
            // sidebar year list (Layout/Stats listen for this).
            if (result.success && result.tableCounts.entries.inserted > 0) {
                window.dispatchEvent(new CustomEvent('entry-added'));
                setNavigationYearsState(getNavigationYears());
            }
        } catch (error) {
            console.error('Import error:', error);
            setImportResult(createFailedImportResult(error));
        } finally {
            setIsImporting(false);
        }
    };

    const scanUnusedImages = async () => {
        if (isScanning) return;
        setIsScanning(true);
        try {
            const result = await scanOrphanedImages();
            if (result.orphans.length === 0) {
                showToast('No unused images found');
            } else {
                setCleanupScan(result);
                setShowCleanupModal(true);
            }
        } catch (error) {
            showToast('Scan failed: ' + String(error));
        } finally {
            setIsScanning(false);
        }
    };

    const changeCacheLimit = (limit: ImageCacheLimit) => {
        if (limit === cacheLimit || isCacheLimitBusy) return;
        setIsCacheLimitBusy(true);
        void setImageCacheLimitGiB(limit)
            .then(() => setCacheLimitState(limit))
            .catch((error) => {
                console.error('[Settings] Failed to set image cache limit:', error);
                showToast('Unable to change the cache limit');
            })
            .finally(() => setIsCacheLimitBusy(false));
    };

    // ── About ────────────────────────────────────────────────────────────

    const copyDebugInfo = async () => {
        try {
            const stats = await getDataStats().catch(() => null);
            const info = JSON.stringify({
                application: {
                    appName: runtimeAppMetadata.appName,
                    appVersion: runtimeAppMetadata.appVersion,
                    appIdentifier: runtimeAppMetadata.appIdentifier,
                    packageName: packageMetadata.packageName,
                    packageVersion: packageMetadata.packageVersion,
                    tauriApiVersion: packageMetadata.tauriApiVersion,
                    tauriCliVersion: packageMetadata.tauriCliVersion,
                    reactVersion: packageMetadata.reactVersion,
                    viteMode: import.meta.env.MODE,
                    buildType: import.meta.env.DEV ? 'development' : 'production',
                },
                data: {
                    currentDataDirectory: currentPath || 'Loading',
                    defaultDataDirectory: defaultPath || 'Loading',
                    storageMode: isCustomPath ? 'custom' : 'default',
                    databaseFile: DB_FILENAME,
                },
                library: {
                    mediaEntries: stats?.mediaCount ?? null,
                    collections: stats?.collectionCount ?? null,
                    awards: stats?.awardCount ?? null,
                },
                preferences: {
                    displayName: savedDisplayName,
                    colorTheme: colorTheme.name,
                    glassStyle,
                    navigationYears,
                },
                environment: getEnvironmentInfo(),
            }, null, 2);
            await navigator.clipboard.writeText(info);
            showToast('Debug info copied');
        } catch (error) {
            console.error('Copy debug info error:', error);
            showToast('Unable to copy debug info');
        }
    };

    return {
        toast,
        showToast,
        runtimeAppMetadata,

        // You
        displayName,
        setDisplayNameDraft,
        savedDisplayName,
        isCustomName,
        commitDisplayName,
        resetDisplayName,
        navigationYears,
        yearInput,
        setYearInput: (value: string) => {
            setYearInput(value);
            if (yearError) setYearError('');
        },
        yearError,
        addYear,
        removeYear,
        resetYears,

        // Look
        colorTheme,
        colorThemes,
        setColorTheme,
        glassStyle,
        changeGlassStyle,

        // Sensitive content
        adultMediaEnabled,
        isAdultPolicyBusy,
        toggleAdultMedia,
        showAdultConfirm,
        setShowAdultConfirm,
        adultCount,
        hideAdultMedia: () => applyAdultMedia(false),
        featuredAdultAllowed,
        toggleFeaturedAdult,
        dashboardListAdultAllowed,
        toggleDashboardListAdult,
        toggleMcpAdult,

        // Cover art
        coverArtEnabled,
        toggleCoverArt,
        tmdbKey,
        saveTmdbKey,
        igdbClientId,
        igdbClientSecret,
        saveIgdbCredentials,
        rawgKey,
        saveRawgKey,
        gameProvider,
        changeGameProvider,

        // AI Access
        mcpStatus,
        mcpAccessLog,
        mcpError: mcpStatus?.error ?? mcpLoadError,
        mcpBusyAction,
        toggleMcpEnabled,
        connectionLabel,
        setConnectionLabel: (value: string) => {
            setConnectionLabel(value);
            if (connectionError) setConnectionError('');
        },
        connectionError,
        createConnection,
        revokeConnection,
        clearAccessLog,
        newCredential,
        dismissNewCredential: () => setNewCredential(null),
        showEndpointConfirm,
        setShowEndpointConfirm,
        chooseNewEndpoint,
        copyText,

        // Discover AI Assistant
        discoverAiConfig,
        discoverCacheStats,
        discoverAiBusy,
        discoverAiError,
        discoverModels,
        isFetchingDiscoverModels,
        saveDiscoverAiConnection,
        clearDiscoverAiApiKey,
        fetchDiscoverAvailableModels,
        toggleDiscoverAiNotes,
        toggleDiscoverAiAdult,
        clearDiscoverRecommendationCache,

        // Library
        currentPath,
        defaultPath,
        isCustomPath,
        isDataFolderLocked: IS_DATA_DIRECTORY_ISOLATED,
        chooseDataFolder,
        resetDataFolder,
        backupFormat,
        setBackupFormat,
        isExporting,
        exportBackup,
        isImporting,
        importBackup,
        importResult,
        dismissImportResult: () => setImportResult(null),
        isScanning,
        scanUnusedImages,
        cleanupScan,
        setCleanupScan,
        showCleanupModal,
        setShowCleanupModal,
        cacheLimit,
        isCacheLimitBusy,
        changeCacheLimit,

        // About
        copyDebugInfo,
    };
}

export type SettingsController = ReturnType<typeof useSettingsController>;
