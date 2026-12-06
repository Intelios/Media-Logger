import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { collectionsLogic } from "../lib/collections-logic";
import { dbService } from "../lib/db";
import { stageCoverFromUrl } from "../lib/cover-search";
import { commitCoverImport } from "../lib/image-service";
import { getLocalTodayDate } from "../lib/dates";
import { getEntryTypeIcon } from "../lib/media-config";
import { mediaQueryKeys } from "../lib/query-client";
import {
  dismissDiscoverItem,
  getDiscoverAiConfig,
  getDiscoverProviderReadiness,
  getDiscoverRecommendations,
  listDismissedDiscoverItems,
  undismissDiscoverItem,
  type DiscoverRecommendation,
  type DismissedItem,
  type DismissReason,
  type ObscurityMode,
  type SeedMode,
} from "../lib/discover";
import {
  POSTER_MAX_ITEM_WIDTH,
  VirtualizedCardGrid,
} from "../components/VirtualizedCardGrid";
import { useHoverTooltip } from "../components/HoverTooltip";
import { reportMutationError } from "../components/MutationErrorToast";
import { DiscoverCard } from "../components/discover/DiscoverCard";
import {
  DiscoverSeedPickerModal,
  type SelectedSeed,
} from "../components/discover/DiscoverSeedPickerModal";
import { DiscoverDismissedModal } from "../components/discover/DiscoverDismissedModal";
import { DiscoverChatDrawer } from "../components/discover/DiscoverChatDrawer";
import { cn } from "../lib/utils_ui";

const TYPE_TABS = ["All", "Movie", "Show", "K-Drama", "Anime", "Game"] as const;
const OBSCURITY_OPTIONS: { value: ObscurityMode; label: string; hint: string }[] = [
  { value: "popular", label: "Popular", hint: "Well-known & widely acclaimed" },
  { value: "balanced", label: "Balanced", hint: "Mix of acclaimed & lesser-known" },
  { value: "deep_cuts", label: "Deep Cuts", hint: "Prioritize niche, under-the-radar gems" },
];

export default function Discover() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { bindTooltip } = useHoverTooltip();

  const [activeType, setActiveType] = useState<(typeof TYPE_TABS)[number]>("All");
  const [seedMode, setSeedMode] = useState<SeedMode>("for_you");
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);
  const [customSeeds, setCustomSeeds] = useState<SelectedSeed[]>([]);
  const [obscurity, setObscurity] = useState<ObscurityMode>("balanced");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [forceRefreshNext, setForceRefreshNext] = useState(false);

  const [isSeedPickerOpen, setIsSeedPickerOpen] = useState(false);
  const [isDismissedOpen, setIsDismissedOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [queuedPrompt, setQueuedPrompt] = useState<{ id: number; text: string } | null>(null);

  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  const [backlogKeys, setBacklogKeys] = useState<Set<string>>(() => new Set());
  const [addingBacklogKey, setAddingBacklogKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    undoItem?: DiscoverRecommendation;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, undoItem?: DiscoverRecommendation) => {
    setToast({ message, undoItem });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), undoItem ? 5500 : 3000);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const providerReadiness = useMemo(() => getDiscoverProviderReadiness(), []);
  const readinessMap = useMemo(
    () => new Map(providerReadiness.map((s) => [s.entryType, s])),
    [providerReadiness],
  );

  const { data: collections = [] } = useQuery({
    queryKey: [...mediaQueryKeys.collections, ...mediaQueryKeys.scope(), "discover-picker"],
    queryFn: () => collectionsLogic.getAllCollections(),
  });

  const { data: dismissedItems = [] } = useQuery({
    queryKey: mediaQueryKeys.discoverDismissed(),
    queryFn: listDismissedDiscoverItems,
  });

  const { data: aiConfig } = useQuery({
    queryKey: mediaQueryKeys.discoverAiConfig(),
    queryFn: getDiscoverAiConfig,
  });

  const entryTypesFilter = useMemo(
    () => (activeType === "All" ? [] : [activeType]),
    [activeType],
  );
  const customSeedIds = useMemo(() => customSeeds.map((s) => s.id), [customSeeds]);

  const canQueryFeed =
    seedMode === "for_you" ||
    (seedMode === "collection" && selectedCollectionId != null) ||
    (seedMode === "custom" && customSeedIds.length > 0);

  const feedQueryParams = useMemo(
    () => ({
      entryTypes: entryTypesFilter,
      seedMode,
      collectionId: seedMode === "collection" ? selectedCollectionId : null,
      seedEntryIds: seedMode === "custom" ? customSeedIds : [],
      obscurity,
      refreshNonce,
    }),
    [entryTypesFilter, seedMode, selectedCollectionId, customSeedIds, obscurity, refreshNonce],
  );

  const {
    data: feed,
    isLoading,
    isFetching,
    error: feedError,
  } = useQuery({
    queryKey: mediaQueryKeys.discoverFeed(feedQueryParams),
    queryFn: async () => {
      const force = forceRefreshNext;
      setForceRefreshNext(false);
      return getDiscoverRecommendations({
        entryTypes: entryTypesFilter,
        seedMode,
        collectionId: seedMode === "collection" ? selectedCollectionId : null,
        seedEntryIds: seedMode === "custom" ? customSeedIds : [],
        obscurity,
        forceRefresh: force,
      });
    },
    enabled: canQueryFeed,
  });

  const visibleItems = useMemo(() => {
    const raw = feed?.items ?? [];
    if (hiddenKeys.size === 0) return raw;
    return raw.filter((item) => !hiddenKeys.has(`${item.provider}:${item.externalId}`));
  }, [feed?.items, hiddenKeys]);

  const handleRefresh = () => {
    setHiddenKeys(new Set());
    setForceRefreshNext(true);
    setRefreshNonce((n) => n + 1);
  };

  const handleAddToBacklog = useCallback(
    async (item: DiscoverRecommendation) => {
      const key = `${item.provider}:${item.externalId}`;
      if (addingBacklogKey === key || backlogKeys.has(key)) return;
      setAddingBacklogKey(key);
      try {
        let localImagePath: string | null = null;
        const remoteCover = item.originalPosterUrl || item.posterUrl;
        if (remoteCover) {
          try {
            const staged = await stageCoverFromUrl(remoteCover);
            const committed = await commitCoverImport(staged.token);
            localImagePath = committed.imagePath;
          } catch (coverError) {
            console.warn("[Discover] Backlog cover download failed, saving without cover:", coverError);
          }
        }
        const sortOrder = await dbService.getNextBacklogSortOrder("planning");
        await dbService.addBacklogItem({
          name: item.title,
          entry_type: item.entryType,
          genre: item.genres.length > 0 ? item.genres.slice(0, 4).join(", ") : null,
          image_url: localImagePath,
          status: "planning",
          added_date: getLocalTodayDate(),
          sort_order: sortOrder,
          release_date: item.releaseYear != null ? String(item.releaseYear) : null,
          in_progress_since: null,
        });
        setBacklogKeys((prev) => new Set(prev).add(key));
        showToast(`Added “${item.title}” to Backlog`);
      } catch (error) {
        reportMutationError(`Could not add “${item.title}” to Backlog.`, error);
      } finally {
        setAddingBacklogKey(null);
      }
    },
    [addingBacklogKey, backlogKeys, showToast],
  );

  const handleDismiss = useCallback(
    async (item: DiscoverRecommendation, reason: DismissReason) => {
      const key = `${item.provider}:${item.externalId}`;
      setHiddenKeys((prev) => new Set(prev).add(key));
      try {
        await dismissDiscoverItem(item, reason);
        void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverDismissed() });
        showToast(`Dismissed “${item.title}”`, item);
      } catch (error) {
        setHiddenKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        reportMutationError(`Could not dismiss “${item.title}”.`, error);
      }
    },
    [queryClient, showToast],
  );

  const handleRestoreDismissed = useCallback(
    async (item: Pick<DismissedItem, "provider" | "externalId" | "title">) => {
      const key = `${item.provider}:${item.externalId}`;
      try {
        await undismissDiscoverItem(item.provider, item.externalId);
        setHiddenKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discoverDismissed() });
        void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.discover });
        showToast(`Restored “${item.title}”`);
      } catch (error) {
        reportMutationError(`Could not restore “${item.title}”.`, error);
      }
    },
    [queryClient, showToast],
  );

  const handleAskAiAboutCard = useCallback((item: DiscoverRecommendation) => {
    setIsChatOpen(true);
    setQueuedPrompt({
      id: Date.now(),
      text: `Tell me about “${item.title}” (${item.entryType}${item.releaseYear ? `, ${item.releaseYear}` : ""}) and whether it genuinely fits my taste — compare it to my library highs and lows, and feel free to check ${item.sourceUrl} if helpful.`,
    });
  }, []);

  const activeTypeNeedsKey =
    activeType !== "All" && Boolean(readinessMap.get(activeType)?.needsKey);

  const showsTmdbAttribution =
    visibleItems.some((i) => i.provider === "tmdb_movie" || i.provider === "tmdb_tv") ||
    activeType === "Movie" ||
    activeType === "Show" ||
    activeType === "K-Drama";

  return (
    <div className={cn("ds-shell", isChatOpen && "is-drawer-open")}>
      <div className="ds-main min-w-0 flex-1">
        {/* Header */}
        <header className="ds-header">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="ds-header-icon">
                <Compass size={20} />
              </span>
              <h1 className="text-2xl font-bold tracking-tight text-white">Discover</h1>
            </div>
            <p className="mt-1 text-sm text-white/50">
              Graph-matched picks from your library, filtered against what you’ve logged, planned, or dismissed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="st-btn"
              onClick={() => setIsDismissedOpen(true)}
              {...bindTooltip("View or restore dismissed items", { side: "bottom", group: "discover-top" })}
            >
              <EyeOff size={14} />
              <span>Dismissed</span>
              {dismissedItems.length > 0 && (
                <span className="ds-count-badge">{dismissedItems.length}</span>
              )}
            </button>

            <button
              type="button"
              className="st-btn"
              disabled={isFetching || !canQueryFeed}
              onClick={handleRefresh}
              {...bindTooltip("Force refresh from provider APIs", { side: "bottom", group: "discover-top" })}
            >
              <RefreshCw size={14} className={isFetching ? "animate-spin" : undefined} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              className={cn("ds-ai-toggle", isChatOpen && "is-active")}
              onClick={() => setIsChatOpen((prev) => !prev)}
            >
              <Sparkles size={14} />
              <span>Discover AI</span>
              {aiConfig?.isReady && <span className="ds-ai-dot" aria-hidden="true" />}
            </button>
          </div>
        </header>

        {/* Controls Bar */}
        <section className="ds-controls" aria-label="Discover filters">
          {/* Media type tabs */}
          <div className="ds-type-row" role="tablist" aria-label="Media type">
            {TYPE_TABS.map((tab) => {
              const status = tab === "All" ? null : readinessMap.get(tab);
              const Icon = tab === "All" ? Compass : getEntryTypeIcon(tab);
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={activeType === tab}
                  className={cn(
                    "ds-type-tab",
                    activeType === tab && "is-active",
                    status?.needsKey && "is-locked",
                  )}
                  onClick={() => setActiveType(tab)}
                >
                  <Icon size={13} />
                  <span>{tab}</span>
                  {status?.needsKey && (
                    <KeyRound size={11} className="text-amber-400/80" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="ds-subcontrols">
            {/* Seed Mode */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="ds-segmented" role="radiogroup" aria-label="Recommendation seeds">
                <button
                  type="button"
                  role="radio"
                  aria-checked={seedMode === "for_you"}
                  className={cn("ds-seg-btn", seedMode === "for_you" && "is-active")}
                  onClick={() => setSeedMode("for_you")}
                >
                  For You
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={seedMode === "collection"}
                  className={cn("ds-seg-btn", seedMode === "collection" && "is-active")}
                  onClick={() => {
                    setSeedMode("collection");
                    if (selectedCollectionId == null && collections.length > 0) {
                      setSelectedCollectionId(collections[0].id);
                    }
                  }}
                >
                  <Layers size={12} />
                  Collection
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={seedMode === "custom"}
                  className={cn("ds-seg-btn", seedMode === "custom" && "is-active")}
                  onClick={() => {
                    setSeedMode("custom");
                    if (customSeeds.length === 0) setIsSeedPickerOpen(true);
                  }}
                >
                  <SlidersHorizontal size={12} />
                  Pick 1–3
                </button>
              </div>

              {seedMode === "collection" && (
                <select
                  className="ds-select"
                  value={selectedCollectionId ?? ""}
                  aria-label="Choose collection"
                  onChange={(e) =>
                    setSelectedCollectionId(e.target.value ? Number(e.target.value) : null)
                  }
                >
                  {collections.length === 0 ? (
                    <option value="">No collections yet</option>
                  ) : (
                    collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.item_count ?? 0})
                      </option>
                    ))
                  )}
                </select>
              )}

              {seedMode === "custom" && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {customSeeds.map((seed) => (
                    <span key={seed.id} className="ds-seed-chip">
                      <span className="max-w-[140px] truncate">{seed.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${seed.name}`}
                        onClick={() =>
                          setCustomSeeds((prev) => prev.filter((s) => s.id !== seed.id))
                        }
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    className="st-btn"
                    onClick={() => setIsSeedPickerOpen(true)}
                  >
                    {customSeeds.length > 0 ? "Edit seeds" : "Pick entries…"}
                  </button>
                </div>
              )}
            </div>

            {/* Obscurity dial */}
            <div className="ds-segmented" role="radiogroup" aria-label="Obscurity level">
              {OBSCURITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={obscurity === opt.value}
                  className={cn("ds-seg-btn", obscurity === opt.value && "is-active")}
                  onClick={() => setObscurity(opt.value)}
                  {...bindTooltip(opt.hint, { side: "bottom", group: "discover-obscurity" })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Active seed context & warnings */}
        {feed && feed.seedsUsed.length > 0 && !activeTypeNeedsKey && (
          <p className="ds-seed-summary">
            Seeded from{" "}
            <span>
              {feed.seedsUsed
                .slice(0, 5)
                .map((s) => s.title)
                .join(", ")}
              {feed.seedsUsed.length > 5 ? ` + ${feed.seedsUsed.length - 5} more` : ""}
            </span>
          </p>
        )}

        {feed?.warnings && feed.warnings.length > 0 && !activeTypeNeedsKey && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200/90">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{feed.warnings.join(" ")}</span>
          </div>
        )}

        {feedError && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{feedError instanceof Error ? feedError.message : String(feedError)}</span>
          </div>
        )}

        {/* Grid or Empty / Setup States */}
        {activeTypeNeedsKey ? (
          <div className="ds-empty-card">
            <KeyRound size={26} className="text-amber-300/80" />
            <h2>
              {readinessMap.get(activeType)?.providerName} key needed for {activeType}s
            </h2>
            <p>
              Discover reuses your Cover Art credentials automatically. Add your free{" "}
              {readinessMap.get(activeType)?.providerName} key in Settings → Cover art to unlock
              live graph recommendations here (Anime works right now with no key).
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                className="bf-submit"
                onClick={() => navigate("/settings?section=covers")}
              >
                Open Cover art settings
              </button>
              <button
                type="button"
                className="st-btn"
                onClick={() => setActiveType("Anime")}
              >
                Browse Anime (no key)
              </button>
            </div>
          </div>
        ) : !canQueryFeed ? (
          <div className="ds-empty-card">
            <SlidersHorizontal size={24} className="text-white/60" />
            <h2>
              {seedMode === "collection"
                ? "Pick a collection to seed recommendations"
                : "Pick 1–3 titles from your library"}
            </h2>
            <p>
              Triangulating from a small cluster of favorites is one of the sharpest ways to find
              non-obvious recommendations.
            </p>
            {seedMode === "custom" && (
              <button
                type="button"
                className="bf-submit mt-3"
                onClick={() => setIsSeedPickerOpen(true)}
              >
                Choose seed entries
              </button>
            )}
          </div>
        ) : isLoading ? (
          <div className="ds-loading">
            <Loader2 size={22} className="animate-spin text-white/60" />
            <p>Building your recommendation graph…</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="ds-empty-card">
            <Compass size={26} className="text-white/55" />
            <h2>No fresh recommendations right now</h2>
            <p>
              Try switching to another media type, picking different seeds, adjusting the Obscurity
              dial, or asking Discover AI to dig deeper across catalogs (including Books &amp; Albums).
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" className="st-btn" onClick={handleRefresh}>
                <RefreshCw size={14} />
                Refresh
              </button>
              <button
                type="button"
                className="bf-submit"
                onClick={() => setIsChatOpen(true)}
              >
                <Sparkles size={14} />
                Ask Discover AI
              </button>
            </div>
          </div>
        ) : (
          <VirtualizedCardGrid
            items={visibleItems}
            getItemKey={(item) => `${item.provider}:${item.externalId}`}
            maxItemWidth={POSTER_MAX_ITEM_WIDTH}
            gap={18}
            estimatedRowHeight={460}
            ariaLabel="Discover recommendations"
            renderItem={(item) => {
              const key = `${item.provider}:${item.externalId}`;
              return (
                <DiscoverCard
                  item={item}
                  isInBacklog={backlogKeys.has(key)}
                  isAddingToBacklog={addingBacklogKey === key}
                  onAddToBacklog={(target) => void handleAddToBacklog(target)}
                  onDismiss={(target, reason) => void handleDismiss(target, reason)}
                  onAskAi={handleAskAiAboutCard}
                />
              );
            }}
          />
        )}

        {showsTmdbAttribution && (
          <footer className="ds-attribution">
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </footer>
        )}
      </div>

      {/* Toggleable docked AI Side Drawer */}
      <DiscoverChatDrawer
        isOpen={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        visibleFeed={visibleItems}
        queuedPrompt={queuedPrompt}
        onConsumeQueuedPrompt={() => setQueuedPrompt(null)}
        backlogKeys={backlogKeys}
        addingBacklogKey={addingBacklogKey}
        onAddToBacklog={(target) => void handleAddToBacklog(target)}
        onDismiss={(target, reason) => void handleDismiss(target, reason)}
      />

      {/* Modals */}
      <DiscoverSeedPickerModal
        isOpen={isSeedPickerOpen}
        initialSelected={customSeeds}
        onClose={() => setIsSeedPickerOpen(false)}
        onApply={(seeds) => {
          setCustomSeeds(seeds);
          setSeedMode("custom");
        }}
      />

      <DiscoverDismissedModal
        isOpen={isDismissedOpen}
        items={dismissedItems}
        onClose={() => setIsDismissedOpen(false)}
        onRestore={(item) => void handleRestoreDismissed(item)}
      />

      {/* Floating toast with optional Undo for dismissals */}
      {toast && (
        <div className="ds-toast" role="status">
          <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
          <span>{toast.message}</span>
          {toast.undoItem && (
            <button
              type="button"
              className="ds-toast-undo"
              onClick={() => {
                const target = toast.undoItem;
                setToast(null);
                if (target) void handleRestoreDismissed(target);
              }}
            >
              <Undo2 size={12} />
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
