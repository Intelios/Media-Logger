import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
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
import { mediaQueryKeys } from "../lib/query-client";
import {
  currentDiscoverBatch,
  dismissDiscoverItem,
  getDiscoverAiConfig,
  getDiscoverProviderReadiness,
  getDiscoverRecommendations,
  listDismissedDiscoverItems,
  startDiscoverBatch,
  undismissDiscoverItem,
  type DiscoverRecommendation,
  type DismissedItem,
  type DismissReason,
  type ObscurityMode,
  type SeedMode,
} from "../lib/discover";
import { useSeenTracker } from "../lib/discover-seen";
import {
  POSTER_MAX_ITEM_WIDTH,
  VirtualizedCardGrid,
} from "../components/VirtualizedCardGrid";
import { useHoverTooltip } from "../components/HoverTooltip";
import { reportMutationError } from "../components/MutationErrorToast";
import { DiscoverCard } from "../components/discover/DiscoverCard";
import { DiscoverAboutModal } from "../components/discover/DiscoverAboutModal";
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
  // The set of titles on show. It holds for the day, across navigation and
  // refetches, until Refresh or the first visit on another day.
  const [batch, setBatch] = useState(currentDiscoverBatch);
  const forceRefreshNext = useRef(false);
  const { trackSeen, flushSeen } = useSeenTracker(batch);

  const [seedMenuOpen, setSeedMenuOpen] = useState(false);
  const seedMenuRef = useRef<HTMLDivElement>(null);

  const [isSeedPickerOpen, setIsSeedPickerOpen] = useState(false);
  const [isDismissedOpen, setIsDismissedOpen] = useState(false);
  const [aboutItem, setAboutItem] = useState<DiscoverRecommendation | null>(null);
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

  useEffect(() => {
    if (!seedMenuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (seedMenuRef.current && !seedMenuRef.current.contains(event.target as Node)) {
        setSeedMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSeedMenuOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [seedMenuOpen]);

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
      batch,
    }),
    [entryTypesFilter, seedMode, selectedCollectionId, customSeedIds, obscurity, batch],
  );

  const {
    data: feed,
    isLoading,
    isFetching,
    error: feedError,
  } = useQuery({
    queryKey: mediaQueryKeys.discoverFeed(feedQueryParams),
    queryFn: async () => {
      const force = forceRefreshNext.current;
      forceRefreshNext.current = false;
      return getDiscoverRecommendations({
        entryTypes: entryTypesFilter,
        seedMode,
        collectionId: seedMode === "collection" ? selectedCollectionId : null,
        seedEntryIds: seedMode === "custom" ? customSeedIds : [],
        obscurity,
        batch,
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

  // A new set comes from cached provider data. Re-downloading it (`force`) is
  // only worth the wait when there is nothing left to show.
  const handleRefresh = async (force: boolean) => {
    await flushSeen();
    forceRefreshNext.current = force;
    setHiddenKeys(new Set());
    setBatch(startDiscoverBatch());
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
        showToast(
          reason === "not_now"
            ? `“${item.title}” will be back in about a month`
            : `Dismissed “${item.title}”`,
          item,
        );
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

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionId) ?? null,
    [collections, selectedCollectionId],
  );

  const seedTriggerLabel =
    seedMode === "for_you"
      ? "For You"
      : seedMode === "collection"
        ? activeCollection?.name ?? "Collection"
        : customSeeds.length > 0
          ? `${customSeeds.length} ${customSeeds.length === 1 ? "seed" : "seeds"}`
          : "Pick 1–3";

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
        {/* Clean editorial page header matching Backlog / Collections */}
        <header className="ds-header">
          <h1 className="text-[30px] font-extrabold leading-[38px] tracking-[-0.025em] text-white">
            Discover
          </h1>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="ds-pill-btn"
              onClick={() => setIsDismissedOpen(true)}
              {...bindTooltip("View or restore dismissed titles", { side: "bottom", group: "discover-top" })}
            >
              <EyeOff size={14} />
              <span>Dismissed</span>
              {dismissedItems.length > 0 && (
                <span className="ds-count-badge">{dismissedItems.length}</span>
              )}
            </button>

            <button
              type="button"
              className="ds-round-btn"
              disabled={isFetching || !canQueryFeed}
              onClick={() => void handleRefresh(false)}
              aria-label="Show new recommendations"
              {...bindTooltip("Show new recommendations", { side: "bottom", group: "discover-top" })}
            >
              <RefreshCw size={15} className={isFetching ? "animate-spin" : undefined} />
            </button>

            <button
              type="button"
              className={cn("ds-ai-pill", isChatOpen && "is-open")}
              onClick={() => setIsChatOpen((prev) => !prev)}
            >
              <Sparkles size={14} />
              <span>Ask AI</span>
              {aiConfig?.isReady && !isChatOpen && (
                <span className="ds-ai-dot" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        {/* Borderless underline-bar type navigation + inline seed/obscurity controls */}
        <div className="ds-nav-bar">
          <nav className="ds-tabs" role="tablist" aria-label="Filter recommendations by media type">
            {TYPE_TABS.map((tab) => {
              const status = tab === "All" ? null : readinessMap.get(tab);
              const isActive = activeType === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={cn("backlog-tab ds-tab", isActive && "is-active")}
                  onClick={() => setActiveType(tab)}
                >
                  <span>{tab}</span>
                  {status?.needsKey && (
                    <KeyRound size={11} className="text-amber-400/75" aria-hidden="true" />
                  )}
                  <span aria-hidden className="backlog-tab-bar" />
                </button>
              );
            })}
          </nav>

          <div className="ds-filter-actions">
            {/* Seed scope custom dropdown */}
            <div className="relative" ref={seedMenuRef}>
              <button
                type="button"
                className={cn("ds-pill-btn is-compact", seedMenuOpen && "is-open")}
                aria-haspopup="menu"
                aria-expanded={seedMenuOpen}
                onClick={() => setSeedMenuOpen((prev) => !prev)}
              >
                {seedMode === "collection" ? (
                  <Layers size={13} className="text-white/65" />
                ) : seedMode === "custom" ? (
                  <SlidersHorizontal size={13} className="text-white/65" />
                ) : null}
                <span className="max-w-[130px] truncate">{seedTriggerLabel}</span>
                <ChevronDown
                  size={13}
                  className={cn("text-white/50 transition-transform duration-150", seedMenuOpen && "rotate-180")}
                />
              </button>

              {seedMenuOpen && (
                <div className="reel-menu ds-seed-menu" role="menu">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={seedMode === "for_you"}
                    className="reel-menu-item justify-between"
                    onClick={() => {
                      setSeedMode("for_you");
                      setSeedMenuOpen(false);
                    }}
                  >
                    <span>For You</span>
                    {seedMode === "for_you" && <Check size={14} className="text-[var(--color-primary)]" />}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className="reel-menu-item justify-between"
                    onClick={() => {
                      setSeedMode("custom");
                      setSeedMenuOpen(false);
                      setIsSeedPickerOpen(true);
                    }}
                  >
                    <span className="inline-flex items-center gap-2">
                      <SlidersHorizontal size={13} className="text-white/60" />
                      Pick 1–3 titles…
                    </span>
                    {seedMode === "custom" && <Check size={14} className="text-[var(--color-primary)]" />}
                  </button>

                  {collections.length > 0 && (
                    <>
                      <div className="my-1.5 h-px bg-white/[0.08]" />
                      <div className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">
                        From a collection
                      </div>
                      <div className="max-h-52 overflow-y-auto custom-scrollbar">
                        {collections.map((col) => {
                          const selected = seedMode === "collection" && selectedCollectionId === col.id;
                          return (
                            <button
                              key={col.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              className="reel-menu-item justify-between"
                              onClick={() => {
                                setSeedMode("collection");
                                setSelectedCollectionId(col.id);
                                setSeedMenuOpen(false);
                              }}
                            >
                              <span className="truncate">{col.name}</span>
                              {selected ? (
                                <Check size={14} className="shrink-0 text-[var(--color-primary)]" />
                              ) : (
                                <span className="shrink-0 text-[11px] tabular-nums text-white/35">
                                  {col.item_count ?? 0}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Minimal obscurity pill switch */}
            <div className="ds-obscurity" role="radiogroup" aria-label="Obscurity level">
              {OBSCURITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={obscurity === opt.value}
                  className={cn("ds-obscurity-btn", obscurity === opt.value && "is-active")}
                  onClick={() => setObscurity(opt.value)}
                  {...bindTooltip(opt.hint, { side: "bottom", group: "discover-obscurity" })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Custom seed chips (only visible when user explicitly chose Pick 1–3) */}
        {seedMode === "custom" && (
          <div className="mb-5 flex flex-wrap items-center gap-2">
            {customSeeds.map((seed) => (
              <span key={seed.id} className="ds-seed-chip">
                <span className="max-w-[160px] truncate">{seed.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${seed.name}`}
                  onClick={() =>
                    setCustomSeeds((prev) => prev.filter((s) => s.id !== seed.id))
                  }
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <button
              type="button"
              className="ds-pill-btn is-compact"
              onClick={() => setIsSeedPickerOpen(true)}
            >
              {customSeeds.length > 0 ? "Edit seeds" : "Choose titles…"}
            </button>
          </div>
        )}

        {feed?.warnings && feed.warnings.length > 0 && !activeTypeNeedsKey && (
          <div className="mb-5 flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-200/90">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{feed.warnings.join(" ")}</span>
          </div>
        )}

        {feedError && (
          <div className="mb-5 flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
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
                className="reel-primary"
                onClick={() => navigate("/settings?section=covers")}
              >
                Open Cover art settings
              </button>
              <button
                type="button"
                className="ds-pill-btn"
                onClick={() => setActiveType("Anime")}
              >
                Browse Anime
              </button>
            </div>
          </div>
        ) : !canQueryFeed ? (
          <div className="ds-empty-card">
            <SlidersHorizontal size={24} className="text-white/55" />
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
                className="reel-primary mt-3"
                onClick={() => setIsSeedPickerOpen(true)}
              >
                Choose seed entries
              </button>
            )}
          </div>
        ) : isLoading ? (
          <div className="ds-loading">
            <Loader2 size={22} className="animate-spin text-white/55" />
            <p>Finding recommendations…</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="ds-empty-card">
            <Compass size={26} className="text-white/50" />
            <h2>No fresh recommendations right now</h2>
            <p>
              Try switching to another media type, picking different seeds, adjusting the Obscurity
              dial, or asking Discover AI to dig deeper across catalogs.
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" className="ds-pill-btn" onClick={() => void handleRefresh(true)}>
                <RefreshCw size={14} />
                Refresh
              </button>
              <button
                type="button"
                className="reel-primary"
                onClick={() => setIsChatOpen(true)}
              >
                <Sparkles size={14} />
                Ask AI
              </button>
            </div>
          </div>
        ) : (
          <VirtualizedCardGrid
            items={visibleItems}
            getItemKey={(item) => `${item.provider}:${item.externalId}`}
            maxItemWidth={POSTER_MAX_ITEM_WIDTH}
            gap={20}
            estimatedRowHeight={340}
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
                  onShowInfo={setAboutItem}
                  trackSeen={trackSeen}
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

      {/* Toggleable iMessage-style AI Side Sheet */}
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

      <DiscoverAboutModal
        item={aboutItem}
        isInBacklog={aboutItem ? backlogKeys.has(`${aboutItem.provider}:${aboutItem.externalId}`) : false}
        isAddingToBacklog={
          aboutItem ? addingBacklogKey === `${aboutItem.provider}:${aboutItem.externalId}` : false
        }
        onClose={() => setAboutItem(null)}
        onAddToBacklog={(target) => void handleAddToBacklog(target)}
        onDismiss={(target, reason) => void handleDismiss(target, reason)}
        onAskAi={handleAskAiAboutCard}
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
