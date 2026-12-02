import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Search as SearchIcon } from "lucide-react";
import { dbService, type EntryCardSummary, type MediaEntry, type SearchFilterOptions, type SearchPageCursor } from "../lib/db";
import { awardsLogic } from "../lib/awards-logic";
import type { MediaAward } from "../components/MediaCard";
import { EntryForm } from "../components/EntryForm";
import { ExpansionsModal } from "../components/ExpansionsModal";
import { RandomPickView } from "../components/random-pick/RandomPickView";
import { SearchField } from "../components/search/SearchField";
import { PictureChips, type ChipGroup } from "../components/search/PictureChips";
import { CoverWall } from "../components/search/CoverWall";
import { WallPanel } from "../components/search/WallPanel";
import { LandingTypeChips } from "../components/search/LandingTypeChips";
import { getVisibleEntryTypes, useAdultMediaEnabled } from "../lib/media-config";
import { loadCoverAspects } from "../lib/cover-aspect";
import { reportMutationError } from "../components/MutationErrorToast";
import { beginPerformanceSpan } from "../lib/performance-diagnostics";
import { mediaQueryKeys, queryClient } from "../lib/query-client";
import { useMainScrollContainer } from "../lib/scroll-container";
import {
  countSearchFilters,
  DEFAULT_SEARCH_FILTERS,
  loadSearchFilters,
  saveSearchFilters,
  toggleValue,
  type SearchFilters,
} from "../lib/search/filters";
import { groupLogs, type WallGroup } from "../lib/search/wall";
import { cn } from "../lib/utils_ui";

const emptyFilterOptions: SearchFilterOptions = {
  platforms: [],
  actresses: [],
  directors: [],
  authors: [],
  franchises: [],
  series: [],
};

/** The sticky field-and-chips bar's height, so a cover scrolled to clears it. */
const STICKY_BAR_HEIGHT = 150;

const shellTransition = { type: "spring", stiffness: 280, damping: 30 } as const;

// Random Pick slides over from the right while Search eases off to the left,
// like a navigation push; going back reverses both. The outgoing view fades
// quickly so it never shows through the translucent panels sliding over it.
const exitFade = { ...shellTransition, opacity: { duration: 0.15 } };
const searchPanelMotion = {
  initial: { x: "-8%", opacity: 0 },
  animate: { x: 0, opacity: 1 },
  exit: { x: "-8%", opacity: 0, transition: exitFade },
};
const randomPanelMotion = {
  initial: { x: "100%", opacity: 0.4 },
  animate: { x: 0, opacity: 1 },
  exit: { x: "100%", opacity: 0, transition: exitFade },
};

/**
 * Search, set out like an image search over your own log: one field, then a
 * wall of covers at their own shapes with picture chips above it that narrow
 * it. A cover opens in place under its row. Random Pick (the dice) slides in
 * over it at /search?view=random.
 */
export default function SearchPage() {
  const adultEnabled = useAdultMediaEnabled();
  const reducedMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 220);
  const trimmedQuery = debouncedQuery.trim();
  const [results, setResults] = useState<EntryCardSummary[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [hasMoreResults, setHasMoreResults] = useState(false);
  const [nextPage, setNextPage] = useState(1);
  const [filters, setFilters] = useState<SearchFilters>(loadSearchFilters);
  const [filterOptions, setFilterOptions] = useState<SearchFilterOptions>(emptyFilterOptions);
  // The slider fires per pointer move; defer querying until the user pauses so
  // a drag never runs a search per event.
  const debouncedScoreRange = useDebouncedValue(filters.scoreRange, 200);
  // Everything that mirrors the results reads this settled view, so a rating
  // drag behaves exactly like typing: nothing shifts until the pause.
  const settledFilters = useMemo(
    () => ({ ...filters, scoreRange: debouncedScoreRange }),
    [filters, debouncedScoreRange],
  );
  const settledFilterCount = countSearchFilters(settledFilters);
  const [isLoadingResults, setIsLoadingResults] = useState(() => countSearchFilters(loadSearchFilters()) > 0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  // Random Pick lives at /search?view=random so the sidebar Search link and
  // ⌘3 (plain /search) slide straight back to the search view.
  const [searchParams, setSearchParams] = useSearchParams();
  const isRandomView = searchParams.get("view") === "random";
  const { scrollToTop } = useMainScrollContainer();
  const [editingEntry, setEditingEntry] = useState<MediaEntry | null>(null);
  const [awardsMap, setAwardsMap] = useState<Map<number, MediaAward[]>>(new Map());
  const searchGenerationRef = useRef(0);
  // Keyset position of the last served row. The service skips the COUNT on
  // cursor pages, so the page-0 total stays authoritative while loading more.
  const searchCursorRef = useRef<SearchPageCursor | null>(null);

  // Drive the layout off the *debounced* query, not the raw one, so the
  // landing field stays mounted (and focused) while the user is mid-keystroke.
  const showResultsLayout = trimmedQuery.length > 0 || settledFilterCount > 0 || results.length > 0 || isLoadingResults;

  useEffect(() => {
    let isActive = true;
    dbService.getSearchFilterOptions()
      .then((options) => {
        if (!isActive) return;
        setFilterOptions(options);
        // Prune remembered selections that no longer match an offered option
        // or are now hidden by the adult-visibility toggle, so every active
        // filter still has a chip to turn it off.
        const visibleEntryTypes = getVisibleEntryTypes();
        const prune = (selected: string[], available: string[]) => {
          const allowed = new Set(available);
          return selected.filter((value) => allowed.has(value));
        };
        setFilters((current) => ({
          ...current,
          entryTypes: prune(current.entryTypes, visibleEntryTypes),
          platforms: prune(current.platforms, options.platforms),
          actresses: prune(current.actresses, options.actresses),
          directors: prune(current.directors, options.directors),
          authors: prune(current.authors, options.authors),
          franchises: prune(current.franchises, options.franchises),
          series: prune(current.series, options.series),
        }));
      })
      .catch((error) => {
        console.error("Failed to load search filter options:", error);
        if (isActive) setFilterOptions(emptyFilterOptions);
      });
    return () => {
      isActive = false;
    };
  }, [refreshToken, adultEnabled]);

  useEffect(() => {
    saveSearchFilters(filters);
  }, [filters]);

  // The chips' breakdown is of the text alone, so it holds still while chips
  // are toggled. The landing asks for the whole library's types.
  const facetsQuery = useQuery({
    queryKey: mediaQueryKeys.searchFacets(trimmedQuery),
    queryFn: () => dbService.getSearchFacets(trimmedQuery),
    placeholderData: keepPreviousData,
  });

  const buildSearchFilters = useCallback(() => ({
    query: debouncedQuery,
    ...filters,
    scoreRange: debouncedScoreRange,
    scoreMin: debouncedScoreRange?.min,
    scoreMax: debouncedScoreRange?.max,
  }), [debouncedQuery, debouncedScoreRange, filters]);

  useEffect(() => {
    // The slider updates filters.scoreRange per drag frame. Until the debounce
    // settles the query is unchanged, so skip those frames entirely.
    if (filters.scoreRange !== debouncedScoreRange) return;

    const generation = ++searchGenerationRef.current;
    const hasCriteria = debouncedQuery.trim().length > 0 || countSearchFilters(filters) > 0;

    if (!hasCriteria) {
      setResults([]);
      setTotalResults(0);
      setHasMoreResults(false);
      setNextPage(1);
      setAwardsMap(new Map());
      searchCursorRef.current = null;
      setIsLoadingResults(false);
      setIsLoadingMore(false);
      return;
    }

    setIsLoadingResults(true);
    setIsLoadingMore(false);
    const finishTiming = beginPerformanceSpan('search', debouncedQuery.trim().length >= 3 ? 'fts-page' : 'short-page', {
      page: 0,
      queryLength: debouncedQuery.trim().length,
    });

    // The raw scoreRange changes per drag frame; the key must track the
    // debounced range so a drag doesn't mint a new cache key per pointer move.
    const searchFilters = buildSearchFilters();
    queryClient.fetchQuery({
      queryKey: mediaQueryKeys.search(searchFilters, 0),
      queryFn: () => dbService.searchEntriesPaged(searchFilters),
    })
      // Each cover's shape is read before the page shows, so the wall lays
      // out once rather than reflowing as shapes arrive.
      .then(async (page) => {
        await loadCoverAspects(page.items.map((entry) => entry.image_url));
        return page;
      })
      .then((page) => {
        if (searchGenerationRef.current === generation) {
          setResults(page.items);
          setTotalResults(page.total ?? 0);
          setHasMoreResults(page.hasMore);
          setNextPage(1);
          searchCursorRef.current = page.nextCursor;
        }
      })
      .catch((error) => {
        console.error("Failed to search entries:", error);
        if (searchGenerationRef.current === generation) {
          setResults([]);
          setTotalResults(0);
          setHasMoreResults(false);
          setAwardsMap(new Map());
          searchCursorRef.current = null;
        }
      })
      .finally(() => {
        finishTiming();
        if (searchGenerationRef.current === generation) {
          setIsLoadingResults(false);
        }
      });
  }, [debouncedQuery, filters, debouncedScoreRange, refreshToken, adultEnabled, buildSearchFilters]);

  const loadMoreResults = useCallback(() => {
    if (!hasMoreResults || isLoadingResults || isLoadingMore) return;
    const cursor = searchCursorRef.current;
    if (!cursor) return;
    const generation = searchGenerationRef.current;
    const pageNumber = nextPage;
    setIsLoadingMore(true);
    const finishTiming = beginPerformanceSpan('search', debouncedQuery.trim().length >= 3 ? 'fts-next-page' : 'short-next-page', {
      page: pageNumber,
      queryLength: debouncedQuery.trim().length,
    });

    const searchFilters = buildSearchFilters();
    void queryClient.fetchQuery({
      queryKey: mediaQueryKeys.search(searchFilters, pageNumber),
      queryFn: () => dbService.searchEntriesPaged(searchFilters, cursor),
    })
      .then(async (page) => {
        await loadCoverAspects(page.items.map((entry) => entry.image_url));
        return page;
      })
      .then((page) => {
        if (searchGenerationRef.current !== generation) return;
        setResults((current) => {
          const known = new Set(current.map((entry) => entry.id));
          return [...current, ...page.items.filter((entry) => !known.has(entry.id))];
        });
        // Cursor pages skip the COUNT; the page-0 total stays authoritative.
        if (page.total !== null) setTotalResults(page.total);
        setHasMoreResults(page.hasMore);
        setNextPage(pageNumber + 1);
        searchCursorRef.current = page.nextCursor;
      })
      .catch((error) => {
        console.error('Failed to load the next search page:', error);
      })
      .finally(() => {
        finishTiming();
        if (searchGenerationRef.current === generation) setIsLoadingMore(false);
      });
  }, [buildSearchFilters, debouncedQuery, hasMoreResults, isLoadingMore, isLoadingResults, nextPage]);

  useEffect(() => {
    let isActive = true;
    const mediaIds = results.map((entry) => entry.id).filter((id): id is number => typeof id === "number");

    if (mediaIds.length === 0) {
      setAwardsMap(new Map());
      return () => {
        isActive = false;
      };
    }

    awardsLogic.getAwardsForMediaBatch(mediaIds)
      .then((awards) => {
        if (isActive) setAwardsMap(awards);
      })
      .catch((error) => {
        console.error("Failed to load search awards:", error);
        if (isActive) setAwardsMap(new Map());
      });

    return () => {
      isActive = false;
    };
  }, [results]);

  const groups = useMemo(() => groupLogs(results), [results]);
  const selectedGroup = useMemo(
    () => (selectedKey ? groups.find((group) => group.key === selectedKey) ?? null : null),
    [groups, selectedKey],
  );

  // A new search closes whatever was open.
  useEffect(() => {
    setSelectedKey(null);
  }, [debouncedQuery, settledFilters]);

  const stepSelection = useCallback((delta: number) => {
    if (!selectedGroup || groups.length < 2) return;
    const index = groups.indexOf(selectedGroup);
    setSelectedKey(groups[(index + delta + groups.length) % groups.length].key);
  }, [groups, selectedGroup]);

  const handleEdit = useCallback((entry: MediaEntry) => {
    setEditingEntry(entry);
    setIsModalOpen(true);
  }, []);

  const handleSave = async (data: Partial<MediaEntry>) => {
    if (!editingEntry) return;
    const updatedEntry = { ...editingEntry, ...data } as MediaEntry;
    await dbService.updateEntry(updatedEntry);
    setEditingEntry(updatedEntry);
    setRefreshToken((current) => current + 1);
  };

  const handleDelete = useCallback(async (id: number) => {
    try {
      await dbService.deleteEntry(id);
      setRefreshToken((current) => current + 1);
    } catch (error) {
      console.error("Failed to delete entry:", error);
      reportMutationError("Could not delete this entry.", error);
    }
  }, []);

  // Expansions modal for a parent game
  const navigate = useNavigate();
  const [expansionsParent, setExpansionsParent] = useState<{ id: number; name: string } | null>(null);
  const handleNavigateToParent = useCallback(async (parentEntryId: number) => {
    const parent = await dbService.getEntryById(parentEntryId);
    if (!parent?.year_completed) return;
    navigate(`/year/${parent.year_completed}?highlight=${parentEntryId}&type=${encodeURIComponent(parent.entry_type || "")}`);
  }, [navigate]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ parentId: number; parentName: string }>).detail;
      setExpansionsParent({ id: detail.parentId, name: detail.parentName });
    };
    window.addEventListener('media:open-expansions', handler);
    return () => window.removeEventListener('media:open-expansions', handler);
  }, []);

  const toggleChip = useCallback((group: ChipGroup, value: string) => {
    setFilters((current) => {
      if (group === "replays") return { ...current, replaysOnly: !current.replaysOnly };
      if (group === "years") return { ...current, years: toggleValue(current.years, Number(value)) };
      return { ...current, [group]: toggleValue(current[group], value) };
    });
  }, []);

  const updateFilters = useCallback((update: (current: SearchFilters) => SearchFilters) => {
    setFilters(update);
  }, []);

  const clearAll = () => {
    setFilters({ ...DEFAULT_SEARCH_FILTERS });
    setQuery("");
  };

  const openRandomPick = () => {
    scrollToTop("auto");
    setSearchParams({ view: "random" });
  };

  const closeRandomPick = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const handleRandomPickEntryChanged = useCallback(() => {
    setRefreshToken((current) => current + 1);
  }, []);

  const renderPanel = useCallback((group: WallGroup, notchX: number) => (
    <WallPanel
      key={group.key}
      group={group}
      notchX={notchX}
      awardsMap={awardsMap}
      filters={filters}
      canStep={groups.length > 1}
      onToggleChip={toggleChip}
      onEdit={handleEdit}
      onDelete={(id) => void handleDelete(id)}
      onNavigateToParent={(id) => void handleNavigateToParent(id)}
      onPrev={() => stepSelection(-1)}
      onNext={() => stepSelection(1)}
      onClose={() => setSelectedKey(null)}
    />
  ), [awardsMap, filters, groups.length, handleDelete, handleEdit, handleNavigateToParent, stepSelection, toggleChip]);

  const landingTypes = useMemo(() => {
    const visible = new Set(getVisibleEntryTypes());
    return (facetsQuery.data?.entryTypes ?? []).filter((facet) => visible.has(facet.value));
  }, [facetsQuery.data]);

  const resultLabel = isLoadingResults && results.length === 0
    ? "Searching…"
    : `${totalResults} result${totalResults === 1 ? "" : "s"}`;

  return (
    // overflow-x-clip hides the slide without creating a scroll container, so
    // the results bar stays sticky; -mx-6/px-6 keeps its full-bleed edge.
    <div className={cn("relative -mx-6 overflow-x-clip px-6", isRandomView && "h-full")}>
      <AnimatePresence initial={false} mode="popLayout">
        {isRandomView ? (
          <motion.div key="random-pick" {...randomPanelMotion} transition={shellTransition} className="h-full">
            <RandomPickView
              onBack={closeRandomPick}
              searchFilters={settledFilterCount > 0 ? settledFilters : null}
              onEntryChanged={handleRandomPickEntryChanged}
            />
          </motion.div>
        ) : (
          <motion.div key="search" {...searchPanelMotion} transition={shellTransition} className="sr-page">
            <div aria-hidden="true" className="sr-glow" />
            {!showResultsLayout ? (
              <div className="sr-landing">
                <SearchField
                  variant="landing"
                  value={query}
                  onChange={setQuery}
                  onClear={() => setQuery("")}
                  onRandomPick={openRandomPick}
                />
                {landingTypes.length > 1 && (
                  <LandingTypeChips
                    types={landingTypes}
                    onPick={(type) => setFilters((current) => ({ ...current, entryTypes: [type] }))}
                  />
                )}
              </div>
            ) : (
              <>
                <div className="sr-bar">
                  <div aria-hidden="true" className="sr-bar-glow">
                    <div className="sr-glow" />
                  </div>
                  <div className="flex items-center gap-4">
                    <SearchField
                      variant="bar"
                      value={query}
                      onChange={setQuery}
                      onClear={() => setQuery("")}
                      onRandomPick={openRandomPick}
                    />
                    <span className="sr-count" aria-live="polite">
                      {resultLabel}
                    </span>
                  </div>
                  <PictureChips
                    facets={facetsQuery.data}
                    filters={filters}
                    settledFilters={settledFilters}
                    filterOptions={filterOptions}
                    onToggle={toggleChip}
                    onChange={updateFilters}
                    onClearAll={clearAll}
                  />
                </div>

                {groups.length > 0 ? (
                  <>
                    <CoverWall
                      groups={groups}
                      selectedKey={selectedGroup ? selectedKey : null}
                      onSelect={setSelectedKey}
                      renderPanel={renderPanel}
                      onEndReached={loadMoreResults}
                      stickyOffset={STICKY_BAR_HEIGHT}
                      className={cn("transition-opacity duration-150", isLoadingResults && "opacity-80")}
                    />
                    {isLoadingMore && (
                      <div className="flex items-center justify-center gap-2 py-6 text-sm text-[#8e8e93]">
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-primary" />
                        Loading more…
                      </div>
                    )}
                  </>
                ) : isLoadingResults ? null : (
                  <motion.div
                    initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25 }}
                    className="sr-empty"
                  >
                    <SearchIcon size={28} className="text-[#636366]" />
                    <p className="sr-empty-title">
                      {trimmedQuery ? <>Nothing in your log matches “{trimmedQuery}”</> : "Nothing in your log matches these filters"}
                    </p>
                    {settledFilterCount > 0 && (
                      <button type="button" onClick={clearAll} className="sr-btn">
                        Clear search and filters
                      </button>
                    )}
                  </motion.div>
                )}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <EntryForm
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSave}
        initialData={editingEntry}
      />

      {expansionsParent && (
        <ExpansionsModal
          isOpen
          parentId={expansionsParent.id}
          parentName={expansionsParent.name}
          onClose={() => setExpansionsParent(null)}
          onEntriesChange={() => setRefreshToken((current) => current + 1)}
          onNavigateToParent={handleNavigateToParent}
        />
      )}
    </div>
  );
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setDebouncedValue(value);
    }, delayMs);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [value, delayMs]);

  return debouncedValue;
}
