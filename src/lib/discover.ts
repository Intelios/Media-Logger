import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { dbService } from './db';
import {
  ADULT_MEDIA_VISIBILITY_CHANGED_EVENT,
  getGameCoverProvider,
  getIgdbClientId,
  getIgdbClientSecret,
  getRawgApiKey,
  getTmdbApiKey,
  isAdultMediaEnabled,
  type GameCoverProvider,
} from './settings';

export type ObscurityMode = 'popular' | 'balanced' | 'deep_cuts';
export type SeedMode = 'for_you' | 'collection' | 'custom';
export type DismissReason = 'not_interested' | 'tried_dropped' | 'already_seen' | 'not_now';

export interface ProviderTypeStatus {
  entryType: string;
  providerName: string;
  ready: boolean;
  needsKey: boolean;
}

export interface SeedMatch {
  entryId: number;
  title: string;
  score: number | null;
}

export interface DiscoverRecommendation {
  provider: string;
  externalId: string;
  entryType: string;
  title: string;
  overview: string | null;
  posterUrl: string | null;
  originalPosterUrl: string | null;
  releaseYear: number | null;
  genres: string[];
  tags: string[];
  voteAverage: number | null;
  voteCount: number | null;
  sourceUrl: string;
  matchScore: number;
  reason: string;
  matchedSeeds: SeedMatch[];
}

export interface DiscoverFeedResponse {
  items: DiscoverRecommendation[];
  seedsUsed: SeedMatch[];
  providerStatuses: ProviderTypeStatus[];
  warnings: string[];
  generatedAt: string;
}

export interface DismissedItem {
  provider: string;
  externalId: string;
  entryType: string;
  title: string;
  posterUrl: string | null;
  releaseYear: number | null;
  reason: DismissReason | string;
  dismissedAt: string;
  /** When a `not_now` title comes back; null for permanent dismissals. */
  returnsAt: string | null;
}

export interface DiscoverCacheStats {
  cachedItems: number;
  cachedEdges: number;
  linkedEntries: number;
  dismissedCount: number;
  threadCount: number;
}

export interface DiscoverAiConfigView {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyPreview: string | null;
  isLocalEndpoint: boolean;
  isReady: boolean;
  includeNotes: boolean;
  adultOptIn: boolean;
  globalAdultEnabled: boolean;
  adultMediaIncluded: boolean;
}

export interface DiscoverAiConfigUpdate {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  includeNotes?: boolean;
  adultOptIn?: boolean;
}

export interface ModelOption {
  id: string;
  label: string;
}

export interface ToolEventSummary {
  callId: string;
  name: string;
  label: string;
  ok: boolean;
  summary: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatMessageRecord {
  id: number;
  threadId: string;
  role: 'user' | 'assistant' | string;
  content: string;
  reasoning: string | null;
  toolEvents: ToolEventSummary[];
  cards: DiscoverRecommendation[];
  createdAt: string;
}

export interface ChatThreadDetail {
  thread: ChatThreadSummary;
  messages: ChatMessageRecord[];
}

export type DiscoverChatEvent =
  | { type: 'textDelta'; text: string }
  | { type: 'thinkingDelta'; text: string }
  | { type: 'draftCleared' }
  | { type: 'toolStart'; callId: string; name: string; label: string }
  | { type: 'toolEnd'; callId: string; name: string; ok: boolean; summary: string }
  | { type: 'cards'; cards: DiscoverRecommendation[] }
  | { type: 'done'; threadId: string; messageId: number; threadTitle: string }
  | { type: 'error'; message: string };

const DISCOVER_BATCH_KEY = 'media-logger-discover-batch';

/** Begins a new Discover set and returns its ID, which is its start time. */
export function startDiscoverBatch(): string {
  const batch = new Date().toISOString();
  localStorage.setItem(DISCOVER_BATCH_KEY, batch);
  return batch;
}

/** The set to show: today's, or a new one if the last began on another day. */
export function currentDiscoverBatch(): string {
  const stored = localStorage.getItem(DISCOVER_BATCH_KEY);
  const isToday =
    stored !== null && new Date(stored).toDateString() === new Date().toDateString();
  return isToday ? stored : startDiscoverBatch();
}

export const DISCOVER_AI_CONFIG_CHANGED_EVENT = 'discover-ai-config-changed';

function currentProviderCredentials() {
  return {
    tmdbApiKey: getTmdbApiKey(),
    igdbClientId: getIgdbClientId(),
    igdbClientSecret: getIgdbClientSecret(),
    rawgApiKey: getRawgApiKey(),
    gameProvider: getGameCoverProvider(),
  };
}

let pendingSync: Promise<void> | null = null;

export function syncDiscoverRuntime(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  if (pendingSync) return pendingSync;

  const sync = (async () => {
    const db = await dbService.connect();
    await invoke<void>('discover_sync_runtime', {
      dbPath: db.path,
      globalAdultEnabled: isAdultMediaEnabled(),
    });
  })();

  pendingSync = sync;
  void sync.then(
    () => {
      if (pendingSync === sync) pendingSync = null;
    },
    () => {
      if (pendingSync === sync) pendingSync = null;
    },
  );
  return sync;
}

export async function suspendDiscoverRuntime(): Promise<void> {
  if (!isTauri()) return;
  if (pendingSync) {
    try {
      await pendingSync;
    } catch {
      // Proceed with suspend even after a failed initial sync.
    }
  }
  await invoke<void>('discover_suspend_runtime');
}

export async function resyncDiscoverRuntime(): Promise<void> {
  await syncDiscoverRuntime();
}

export async function setDiscoverGlobalAdultPolicy(enabled: boolean): Promise<DiscoverAiConfigView> {
  const view = await invoke<DiscoverAiConfigView>('discover_set_global_adult_policy', { enabled });
  window.dispatchEvent(new CustomEvent<DiscoverAiConfigView>(DISCOVER_AI_CONFIG_CHANGED_EVENT, { detail: view }));
  return view;
}

export interface DiscoverFeedParams {
  entryTypes: string[];
  seedMode: SeedMode;
  collectionId?: number | null;
  seedEntryIds?: number[];
  obscurity: ObscurityMode;
  /** From `currentDiscoverBatch` / `startDiscoverBatch`. */
  batch: string;
  forceRefresh?: boolean;
}

export async function getDiscoverRecommendations(
  params: DiscoverFeedParams,
): Promise<DiscoverFeedResponse> {
  await syncDiscoverRuntime();
  return invoke<DiscoverFeedResponse>('discover_get_recommendations', {
    request: {
      entryTypes: params.entryTypes,
      seedMode: params.seedMode,
      collectionId: params.collectionId ?? null,
      seedEntryIds: params.seedEntryIds ?? [],
      obscurity: params.obscurity,
      batchStartedAt: params.batch,
      forceRefresh: Boolean(params.forceRefresh),
      ...currentProviderCredentials(),
    },
  });
}

export async function dismissDiscoverItem(
  item: Pick<DiscoverRecommendation, 'provider' | 'externalId' | 'entryType' | 'title' | 'posterUrl' | 'releaseYear'>,
  reason: DismissReason = 'not_interested',
): Promise<DismissedItem> {
  await syncDiscoverRuntime();
  return invoke<DismissedItem>('discover_dismiss_item', {
    item: {
      provider: item.provider,
      externalId: item.externalId,
      entryType: item.entryType,
      title: item.title,
      posterUrl: item.posterUrl,
      releaseYear: item.releaseYear,
      reason,
    },
  });
}

export async function undismissDiscoverItem(provider: string, externalId: string): Promise<boolean> {
  await syncDiscoverRuntime();
  return invoke<boolean>('discover_undismiss_item', { provider, externalId });
}

export async function listDismissedDiscoverItems(): Promise<DismissedItem[]> {
  await syncDiscoverRuntime();
  return invoke<DismissedItem[]>('discover_list_dismissed');
}

/** Records feed cards as seen in the given set, so later sets move on from them. */
export async function recordDiscoverImpressions(
  batch: string,
  items: Pick<DiscoverRecommendation, 'provider' | 'externalId'>[],
): Promise<void> {
  await syncDiscoverRuntime();
  await invoke<void>('discover_record_impressions', {
    batchStartedAt: batch,
    items: items.map(({ provider, externalId }) => ({ provider, externalId })),
  });
}

export async function recordDiscoverEntryLink(params: {
  entryId: number;
  entryType: string;
  externalId: string;
  title: string;
  releaseYear?: number | null;
  gameProvider?: GameCoverProvider;
}): Promise<void> {
  if (!isTauri()) return;
  try {
    await syncDiscoverRuntime();
    await invoke<void>('discover_record_entry_link', {
      request: {
        entryId: params.entryId,
        entryType: params.entryType,
        gameProvider: params.gameProvider ?? getGameCoverProvider(),
        externalId: params.externalId,
        title: params.title,
        releaseYear: params.releaseYear ?? null,
      },
    });
  } catch {
    // Opportunistic link recording must never block entry creation/editing.
  }
}

export async function clearDiscoverCache(): Promise<DiscoverCacheStats> {
  await syncDiscoverRuntime();
  return invoke<DiscoverCacheStats>('discover_clear_cache');
}

export async function getDiscoverCacheStats(): Promise<DiscoverCacheStats> {
  await syncDiscoverRuntime();
  return invoke<DiscoverCacheStats>('discover_get_cache_stats');
}

export async function getDiscoverAiConfig(): Promise<DiscoverAiConfigView> {
  return invoke<DiscoverAiConfigView>('discover_get_ai_config');
}

export async function saveDiscoverAiConfig(
  update: DiscoverAiConfigUpdate,
): Promise<DiscoverAiConfigView> {
  const view = await invoke<DiscoverAiConfigView>('discover_save_ai_config', { update });
  window.dispatchEvent(new CustomEvent<DiscoverAiConfigView>(DISCOVER_AI_CONFIG_CHANGED_EVENT, { detail: view }));
  return view;
}

export async function clearDiscoverAiKey(): Promise<DiscoverAiConfigView> {
  const view = await invoke<DiscoverAiConfigView>('discover_clear_ai_key');
  window.dispatchEvent(new CustomEvent<DiscoverAiConfigView>(DISCOVER_AI_CONFIG_CHANGED_EVENT, { detail: view }));
  return view;
}

export async function fetchDiscoverModels(
  baseUrl?: string,
  apiKey?: string,
): Promise<ModelOption[]> {
  return invoke<ModelOption[]>('discover_fetch_models', {
    baseUrl: baseUrl?.trim() ? baseUrl.trim() : null,
    apiKey: apiKey?.trim() ? apiKey.trim() : null,
  });
}

export async function listDiscoverThreads(): Promise<ChatThreadSummary[]> {
  await syncDiscoverRuntime();
  return invoke<ChatThreadSummary[]>('discover_list_threads');
}

export async function getDiscoverThread(threadId: string): Promise<ChatThreadDetail | null> {
  await syncDiscoverRuntime();
  return invoke<ChatThreadDetail | null>('discover_get_thread', { threadId });
}

export async function createDiscoverThread(title?: string): Promise<ChatThreadSummary> {
  await syncDiscoverRuntime();
  return invoke<ChatThreadSummary>('discover_create_thread', { title: title ?? null });
}

export async function deleteDiscoverThread(threadId: string): Promise<boolean> {
  await syncDiscoverRuntime();
  return invoke<boolean>('discover_delete_thread', { threadId });
}

export async function sendDiscoverChatMessage(
  params: {
    threadId: string | null;
    message: string;
    visibleFeed: DiscoverRecommendation[];
  },
  onEvent: (event: DiscoverChatEvent) => void,
): Promise<void> {
  await syncDiscoverRuntime();
  const channel = new Channel<DiscoverChatEvent>();
  channel.onmessage = onEvent;
  return invoke<void>('discover_send_message', {
    request: {
      threadId: params.threadId,
      message: params.message,
      visibleFeed: params.visibleFeed.slice(0, 30),
      ...currentProviderCredentials(),
    },
    onEvent: channel,
  });
}

export async function cancelDiscoverChatRun(threadId?: string | null): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>('discover_cancel_run', { threadId: threadId ?? null });
}

export function getDiscoverProviderReadiness(): ProviderTypeStatus[] {
  const tmdb = Boolean(getTmdbApiKey());
  const gameProvider = getGameCoverProvider();
  const gamesReady =
    gameProvider === 'rawg'
      ? Boolean(getRawgApiKey())
      : Boolean(getIgdbClientId() && getIgdbClientSecret());

  return [
    { entryType: 'Movie', providerName: 'TMDB', ready: tmdb, needsKey: !tmdb },
    { entryType: 'Show', providerName: 'TMDB', ready: tmdb, needsKey: !tmdb },
    { entryType: 'K-Drama', providerName: 'TMDB', ready: tmdb, needsKey: !tmdb },
    { entryType: 'Anime', providerName: 'AniList', ready: true, needsKey: false },
    {
      entryType: 'Game',
      providerName: gameProvider === 'rawg' ? 'RAWG' : 'IGDB',
      ready: gamesReady,
      needsKey: !gamesReady,
    },
  ];
}

export function useDiscoverLifecycle(): void {
  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;

    void syncDiscoverRuntime().catch((error: unknown) => {
      if (mounted) console.error('[Discover] Failed to synchronize runtime:', error);
    });

    const handleAdultPolicyChange = () => {
      void setDiscoverGlobalAdultPolicy(isAdultMediaEnabled()).catch((error: unknown) => {
        if (mounted) console.error('[Discover] Failed to update adult-media policy:', error);
      });
    };
    window.addEventListener(ADULT_MEDIA_VISIBILITY_CHANGED_EVENT, handleAdultPolicyChange);

    return () => {
      mounted = false;
      window.removeEventListener(ADULT_MEDIA_VISIBILITY_CHANGED_EVENT, handleAdultPolicyChange);
    };
  }, []);
}
