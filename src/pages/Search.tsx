import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Search as SearchIcon, X, Filter, ChevronDown, ChevronUp, RotateCcw, Dices, Star } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { dbService, type EntryCardSummary, type MediaEntry, type SearchFilterOptions, type SearchPageCursor } from "../lib/db";
import { awardsLogic } from "../lib/awards-logic";
import { MediaCard, type MediaAward } from "../components/MediaCard";
import { EntryForm } from "../components/EntryForm";
import { ExpansionsModal } from "../components/ExpansionsModal";
import { MultiSelectFilter } from "../components/MultiSelectFilter";
import { RandomPickView } from "../components/random-pick/RandomPickView";
import { useHoverTooltip } from "../components/HoverTooltip";
import { ScoreRangeSlider, formatScoreRange, type ScoreRange } from "../components/ScoreRangeSlider";
import { cn } from "../lib/utils_ui";
import { getVisibleEntryTypes, useAdultMediaEnabled } from "../lib/media-config";
import { VirtualizedCardGrid } from "../components/VirtualizedCardGrid";
import { castsCardLight } from "../lib/card-light";
import { reportMutationError } from "../components/MutationErrorToast";
import { beginPerformanceSpan } from "../lib/performance-diagnostics";
import { mediaQueryKeys, queryClient } from "../lib/query-client";
import { useMainScrollContainer } from "../lib/scroll-container";

const SEARCH_FILTERS_KEY = "search-filters";
const RECENT_SEARCHES_KEY = "media-logger-recent-searches";
const MAX_RECENT_SEARCHES = 8;

interface SearchFilters {
  entryTypes: string[];
  platforms: string[];
  actresses: string[];
  directors: string[];
  authors: string[];
  franchises: string[];
  series: string[];
  /** Inclusive score bounds (0–10); null means no rating filter. */
  scoreRange: ScoreRange | null;
}

const defaultFilters: SearchFilters = {
  entryTypes: [],
  platforms: [],
  actresses: [],
  directors: [],
  authors: [],
  franchises: [],
  series: [],
  scoreRange: null,
};

const emptyFilterOptions: SearchFilterOptions = {
  platforms: [],
  actresses: [],
  directors: [],
  authors: [],
  franchises: [],
  series: [],
};

const FILTER_LABELS: Record<Exclude<keyof SearchFilters, "scoreRange">, string> = {
  entryTypes: "Type",
  platforms: "Platform",
  actresses: "Actress",
  directors: "Director",
  authors: "Author",
  franchises: "Franchise",
  series: "Series",
};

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

const isScoreRange = (value: unknown): value is ScoreRange =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ScoreRange).min === "number" &&
  typeof (value as ScoreRange).max === "number" &&
  Number.isFinite((value as ScoreRange).min) &&
  Number.isFinite((value as ScoreRange).max) &&
  (value as ScoreRange).min >= 0 &&
  (value as ScoreRange).max <= 10 &&
  (value as ScoreRange).min <= (value as ScoreRange).max;

const loadPersistedFilters = (): SearchFilters => {
  try {
    const stored = localStorage.getItem(SEARCH_FILTERS_KEY);
    if (stored) {
      const parsed: Partial<SearchFilters> = JSON.parse(stored);
      return {
        ...defaultFilters,
        ...parsed,
        scoreRange: isScoreRange(parsed.scoreRange) ? parsed.scoreRange : null,
      };
    }
  } catch {
    // Fall back to defaults if local storage is unavailable or malformed.
  }

  return defaultFilters;
};

const loadRecentSearches = (): string[] => {
  try {
    const stored = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .slice(0, MAX_RECENT_SEARCHES);
      }
    }
  } catch {
    // Fall back to an empty list if local storage is unavailable or malformed.
  }

  return [];
};

export default function SearchPage() {
  const adultEnabled = useAdultMediaEnabled();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 220);
  const [results, setResults] = useState<EntryCardSummary[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [hasMoreResults, setHasMoreResults] = useState(false);
  const [nextPage, setNextPage] = useState(1);
  const [filters, setFilters] = useState<SearchFilters>(loadPersistedFilters);
  const [filterOptions, setFilterOptions] = useState<SearchFilterOptions>(emptyFilterOptions);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showRatingPanel, setShowRatingPanel] = useState(false);
  // The slider fires per pointer move; defer querying until the user pauses so
  // a drag never runs a search per event.
  const debouncedScoreRange = useDebouncedValue(filters.scoreRange, 200);
  // Everything that mirrors the results — the layout switch, chips, badges —
  // reads this settled view, so a rating drag behaves exactly like typing:
  // nothing shifts until the pause.
  const settledFilters = useMemo(
    () => ({ ...filters, scoreRange: debouncedScoreRange }),
    [filters, debouncedScoreRange],
  );
  const settledFilterCount = getActiveFilterCount(settledFilters);
  const [isLoadingResults, setIsLoadingResults] = useState(() => hasActiveFilters(loadPersistedFilters()));
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isLoadingFilters, setIsLoadingFilters] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);

  const [isModalOpen, setIsModalOpen] = useState(false);
  // Random Pick lives at /search?view=random so the sidebar Search link and
  // ⌘3 (plain /search) slide straight back to the search view.
  const [searchParams, setSearchParams] = useSearchParams();
  const isRandomView = searchParams.get("view") === "random";
  const { scrollToTop } = useMainScrollContainer();
  const { bindTooltip } = useHoverTooltip();
  const [editingEntry, setEditingEntry] = useState<MediaEntry | null>(null);
  const [awardsMap, setAwardsMap] = useState<Map<number, MediaAward[]>>(new Map());
  const searchGenerationRef = useRef(0);
  // Keyset position of the last served row. The service skips the COUNT on
  // cursor pages, so the page-0 total stays authoritative while loading more.
  const searchCursorRef = useRef<SearchPageCursor | null>(null);

  useEffect(() => {
    let isActive = true;
    setIsLoadingFilters(true);

    dbService.getSearchFilterOptions()
      .then((options) => {
        if (!isActive) return;
        setFilterOptions(options);
        // Prune any persisted filter selections that no longer match an
        // offered option or are now hidden by the adult-visibility toggle,
        // so chips always have a matching option to uncheck.
        const visibleEntryTypes = getVisibleEntryTypes();
        const prune = (selected: string[], available: string[]) => {
          const allowed = new Set(available);
          return selected.filter((value) => allowed.has(value));
        };
        setFilters((current) => ({
          entryTypes: prune(current.entryTypes, visibleEntryTypes),
          platforms: prune(current.platforms, options.platforms),
          actresses: prune(current.actresses, options.actresses),
          directors: prune(current.directors, options.directors),
          authors: prune(current.authors, options.authors),
          franchises: prune(current.franchises, options.franchises),
          series: prune(current.series, options.series),
          scoreRange: current.scoreRange,
        }));
      })
      .catch((error) => {
        console.error("Failed to load search filter options:", error);
        if (isActive) {
          setFilterOptions(emptyFilterOptions);
        }
      })
      .finally(() => {
        if (isActive) {
          setIsLoadingFilters(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [refreshToken, adultEnabled]);

  useEffect(() => {
    localStorage.setItem(SEARCH_FILTERS_KEY, JSON.stringify(filters));
  }, [filters]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recentSearches));
    } catch {
      // Ignore storage failures.
    }
  }, [recentSearches]);

  useEffect(() => {
    // The slider updates filters.scoreRange per drag frame. Until the debounce
    // settles the query is unchanged, so skip those frames entirely — re-running
    // here would flash the loading state on every pointer move.
    if (filters.scoreRange !== debouncedScoreRange) return;

    const generation = ++searchGenerationRef.current;
    const hasCriteria = debouncedQuery.trim().length > 0 || hasActiveFilters(filters);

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
    const searchFilters = {
      query: debouncedQuery,
      ...filters,
      scoreRange: debouncedScoreRange,
      scoreMin: debouncedScoreRange?.min,
      scoreMax: debouncedScoreRange?.max,
    };
    queryClient.fetchQuery({
      queryKey: mediaQueryKeys.search(searchFilters, 0),
      queryFn: () => dbService.searchEntriesPaged(searchFilters),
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
  }, [debouncedQuery, filters, debouncedScoreRange, refreshToken, adultEnabled]);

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

    const searchFilters = {
      query: debouncedQuery,
      ...filters,
      scoreRange: debouncedScoreRange,
      scoreMin: debouncedScoreRange?.min,
      scoreMax: debouncedScoreRange?.max,
    };
    void queryClient.fetchQuery({
      queryKey: mediaQueryKeys.search(searchFilters, pageNumber),
      queryFn: () => dbService.searchEntriesPaged(searchFilters, cursor),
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
  }, [debouncedQuery, filters, debouncedScoreRange, hasMoreResults, isLoadingMore, isLoadingResults, nextPage]);

  useEffect(() => {
    let isActive = true;
    const mediaIds = results
      .map((entry) => entry.id)
      .filter((id): id is number => typeof id === "number");

    if (mediaIds.length === 0) {
      setAwardsMap(new Map());
      return () => {
        isActive = false;
      };
    }

    awardsLogic.getAwardsForMediaBatch(mediaIds)
      .then((awards) => {
        if (isActive) {
          setAwardsMap(awards);
        }
      })
      .catch((error) => {
        console.error("Failed to load search awards:", error);
        if (isActive) {
          setAwardsMap(new Map());
        }
      });

    return () => {
      isActive = false;
    };
  }, [results]);

  // The header mirrors the settled (debounced) filters so a mid-drag range
  // never shifts the layout or flashes chips/badges; the raw range only
  // drives the slider and its panel preview.
  const activeFilterCount = settledFilterCount;

  const hasActiveSearch = query.trim().length > 0 || activeFilterCount > 0;

  // Drive the layout switch off the *debounced* query, not the raw one, so
  // the hero input stays mounted (and focused) while the user is mid-keystroke.
  // Switching on the raw query would unmount the input on the first character
  // with mode="wait", swallowing that keystroke. Once the debounce fires and a
  // search is in flight, the layout slides up to the results header.
  const hasActiveSearchDebounced = debouncedQuery.trim().length > 0 || activeFilterCount > 0;
  const showResultsLayout = hasActiveSearchDebounced || results.length > 0 || isLoadingResults;

  const activeFilterChips = useMemo(() => {
    const chips: { key: keyof SearchFilters; label: string; value: string }[] = [];
    (Object.keys(settledFilters) as (keyof SearchFilters)[]).forEach((key) => {
      if (key === "scoreRange") return;
      for (const value of settledFilters[key] as string[]) {
        chips.push({ key, label: FILTER_LABELS[key], value });
      }
    });
    if (settledFilters.scoreRange) {
      chips.push({ key: "scoreRange", label: "Rating", value: formatScoreRange(settledFilters.scoreRange) });
    }
    return chips;
  }, [settledFilters]);

  const pushRecentSearch = useCallback((term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecentSearches((current) =>
      [trimmed, ...current.filter((item) => item !== trimmed)].slice(0, MAX_RECENT_SEARCHES),
    );
  }, []);

  const removeRecentSearch = useCallback((term: string) => {
    setRecentSearches((current) => current.filter((item) => item !== term));
  }, []);

  const commitSearch = useCallback((termOverride?: string) => {
    const trimmed = (termOverride ?? query).trim();
    if (trimmed) pushRecentSearch(trimmed);
  }, [query, pushRecentSearch]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && query.trim()) {
      event.preventDefault();
      commitSearch();
    } else if (event.key === "Escape") {
      setQuery("");
    }
  };

  const handleEdit = (entry: MediaEntry) => {
    setEditingEntry(entry);
    setIsModalOpen(true);
  };

  const handleSave = async (data: Partial<MediaEntry>) => {
    if (!editingEntry) return;

    const updatedEntry = { ...editingEntry, ...data } as MediaEntry;
    await dbService.updateEntry(updatedEntry);
    setEditingEntry(updatedEntry);
    setRefreshToken((current) => current + 1);
  };

  const handleDelete = async (id: number) => {
    try {
      await dbService.deleteEntry(id);
      setRefreshToken((current) => current + 1);
    } catch (error) {
      console.error("Failed to delete entry:", error);
      reportMutationError("Could not delete this entry.", error);
    }
  };

  // Expansions modal for a parent game card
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

  const updateFilter = <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const removeFilterValue = (key: keyof SearchFilters, value: string) => {
    if (key === "scoreRange") {
      updateFilter("scoreRange", null);
      return;
    }
    updateFilter(key, (filters[key] as string[]).filter((item) => item !== value));
  };

  const clearAllFilters = () => {
    setFilters({ ...defaultFilters });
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

  const renderAdvancedFiltersPanel = () => (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15 }}
      className="relative z-30 space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-300 uppercase tracking-wide">Filter Options</h3>
        {activeFilterCount > 0 && (
          <button
            onClick={clearAllFilters}
            className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
          >
            <RotateCcw size={12} />
            Clear all
          </button>
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
        <MultiSelectFilter
          options={getVisibleEntryTypes()}
          selected={filters.entryTypes}
          onChange={(value) => updateFilter("entryTypes", value)}
          label="Type"
        />
        {filterOptions.platforms.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.platforms}
            selected={filters.platforms}
            onChange={(value) => updateFilter("platforms", value)}
            label="Platform"
          />
        )}
        {filterOptions.actresses.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.actresses}
            selected={filters.actresses}
            onChange={(value) => updateFilter("actresses", value)}
            label="Actress"
          />
        )}
        {filterOptions.directors.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.directors}
            selected={filters.directors}
            onChange={(value) => updateFilter("directors", value)}
            label="Director"
          />
        )}
        {filterOptions.authors.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.authors}
            selected={filters.authors}
            onChange={(value) => updateFilter("authors", value)}
            label="Author"
          />
        )}
        {filterOptions.franchises.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.franchises}
            selected={filters.franchises}
            onChange={(value) => updateFilter("franchises", value)}
            label="Franchise"
          />
        )}
        {filterOptions.series.length > 0 && (
          <MultiSelectFilter
            options={filterOptions.series}
            selected={filters.series}
            onChange={(value) => updateFilter("series", value)}
            label="Series"
          />
        )}
      </div>

      {isLoadingFilters && (
        <p className="text-xs text-gray-500">Refreshing filter options...</p>
      )}
    </motion.div>
  );

  const renderRatingPanel = () => (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15 }}
      className="relative z-30 rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-300 uppercase tracking-wide">Rating</h3>
        {filters.scoreRange && (
          <button
            onClick={() => updateFilter("scoreRange", null)}
            className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
          >
            <RotateCcw size={12} />
            Clear
          </button>
        )}
      </div>

      <ScoreRangeSlider
        value={filters.scoreRange ?? { min: 0, max: 10 }}
        onChange={(range) => updateFilter("scoreRange", range)}
        className="mt-4"
      />

      <p className="mt-1 text-xs text-gray-500">
        Shows only entries scored within this range; entries without a score are always excluded.
      </p>
    </motion.div>
  );

  const isInputFocusedRef = useRef(false);
  const selectionStartRef = useRef<number | null>(null);
  const selectionEndRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const renderSearchShell = (variant: "hero" | "header") => (
    <motion.div
      layoutId="search-shell"
      transition={shellTransition}
      className={variant === "hero" ? "w-full" : "min-w-0 flex-1 max-w-3xl"}
    >
      <div className="relative">
        {/* Hero only: each variant is its own mount, so the header's copy only
            ever sat at opacity 0 while keeping a 24px filter layer alive. */}
        {variant === "hero" && (
          <div
            className="pointer-events-none absolute inset-0 rounded-2xl opacity-50 blur-xl"
            style={{ background: `linear-gradient(to right, color-mix(in srgb, var(--color-primary) 20%, transparent), color-mix(in srgb, var(--color-secondary) 20%, transparent))` }}
          />
        )}
        <div className="relative bg-white/5 border border-white/10 rounded-2xl p-1 backdrop-blur-sm">
          <div className="relative flex items-center">
            <SearchIcon className="absolute left-4 text-gray-400" size={20} />
            <input
              ref={(el) => {
                inputRef.current = el;
                if (el && isInputFocusedRef.current) {
                  el.focus();
                  if (selectionStartRef.current !== null && selectionEndRef.current !== null) {
                    try {
                      el.setSelectionRange(selectionStartRef.current, selectionEndRef.current);
                    } catch {
                      // ignore in case selection range is unsupported
                    }
                  }
                }
              }}
              type="text"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                selectionStartRef.current = event.target.selectionStart;
                selectionEndRef.current = event.target.selectionEnd;
              }}
              onFocus={() => {
                isInputFocusedRef.current = true;
              }}
              onBlur={() => {
                isInputFocusedRef.current = false;
              }}
              onSelect={(event) => {
                selectionStartRef.current = event.currentTarget.selectionStart;
                selectionEndRef.current = event.currentTarget.selectionEnd;
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search by title, author, artist, genre, director, actress, platform..."
              className={cn(
                "w-full bg-transparent text-white placeholder:text-gray-500 focus:outline-none",
                variant === "hero" ? "py-5 pl-12 pr-12 text-xl" : "py-2.5 pl-12 pr-10 text-base",
              )}
              autoFocus
            />
            {query && (
              <button
                onClick={() => {
                  setQuery("");
                  selectionStartRef.current = 0;
                  selectionEndRef.current = 0;
                }}
                className="absolute right-4 p-1.5 hover:bg-white/10 rounded-full transition-colors"
                aria-label="Clear search"
              >
                <X size={16} className="text-gray-400" />
              </button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );

  return (
    // overflow-x-clip hides the slide without creating a scroll container, so
    // the results header stays sticky; -mx-6/px-6 keeps its full-bleed edge.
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
          <motion.div key="search" {...searchPanelMotion} transition={shellTransition} className="pb-20">
            {!showResultsLayout ? (
              <div
                key="hero"
                className="flex min-h-[calc(100vh-3rem)] flex-col items-center justify-center gap-6"
              >
                <div className="relative flex w-full justify-center">
                  <div className="w-full max-w-2xl">{renderSearchShell("hero")}</div>
                    {/* Pinned to the right edge of the page, level with the search box.
                        Random Pick is only reachable while nothing is typed. */}
                    <AnimatePresence>
                      {!query && (
                        <motion.button
                          key="random-pick-entry"
                          initial={{ opacity: 0, x: 8, y: "-50%" }}
                          animate={{ opacity: 1, x: 0, y: "-50%" }}
                          exit={{ opacity: 0, x: 8, y: "-50%" }}
                          transition={{ duration: 0.15 }}
                          onClick={openRandomPick}
                          aria-label="Random Pick"
                          {...bindTooltip(
                            <span className="text-xs font-medium text-text">Random Pick</span>,
                            { width: "content", className: "rounded-lg px-3 py-1.5 whitespace-nowrap" },
                          )}
                          className="group absolute right-0 top-1/2 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-gray-400 backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
                        >
                          <Dices size={24} className="transition-transform duration-300 group-hover:rotate-[20deg]" />
                        </motion.button>
                      )}
                    </AnimatePresence>
                </div>

                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.15 }}
                  className="w-full max-w-2xl space-y-4"
                >
                  {recentSearches.length > 0 ? (
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Recent searches</p>
                      <div className="flex flex-wrap gap-2">
                        {recentSearches.map((term) => (
                          <span
                            key={term}
                            className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 py-1 pl-3 pr-1.5 text-sm text-gray-300"
                          >
                            <button
                              onClick={() => {
                                setQuery(term);
                                commitSearch(term);
                              }}
                              className="hover:text-white"
                            >
                              {term}
                            </button>
                            <button
                              onClick={() => removeRecentSearch(term)}
                              className="rounded-full p-0.5 text-gray-500 hover:bg-white/10 hover:text-white"
                              aria-label={`Remove ${term}`}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">
                      Start typing to search your collection — or try a random pick.
                    </p>
                  )}

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setShowAdvancedFilters((current) => !current)}
                      className={cn(
                        "flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all",
                        showAdvancedFilters || activeFilterCount > 0
                          ? "bg-white/10 border-white/20 text-white"
                          : "bg-transparent border-white/10 text-gray-400 hover:border-white/30 hover:text-white",
                      )}
                    >
                      <Filter size={16} />
                      <span>Filters</span>
                      {activeFilterCount > 0 && (
                        <span className="px-2 py-0.5 bg-primary/20 text-primary rounded-full text-xs font-bold">
                          {activeFilterCount}
                        </span>
                      )}
                      {showAdvancedFilters ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    <button
                      onClick={() => setShowRatingPanel((current) => !current)}
                      className={cn(
                        "flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all",
                        showRatingPanel || filters.scoreRange
                          ? "bg-white/10 border-white/20 text-white"
                          : "bg-transparent border-white/10 text-gray-400 hover:border-white/30 hover:text-white",
                      )}
                    >
                      <Star size={16} />
                      <span>Rating</span>
                      {settledFilters.scoreRange && (
                        <span className="px-2 py-0.5 bg-primary/20 text-primary rounded-full text-xs font-bold">
                          {formatScoreRange(settledFilters.scoreRange)}
                        </span>
                      )}
                      {showRatingPanel ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>

                  {showAdvancedFilters && renderAdvancedFiltersPanel()}
                  {showRatingPanel && renderRatingPanel()}
                </motion.div>
              </div>
            ) : (
              <div key="results">
                <div
                  className="sticky top-0 z-50 -mx-6 border-b border-white/10 px-6 py-3"
                  style={{ backgroundColor: "var(--color-background)" }}
                >
                  <div className="mx-auto flex max-w-7xl items-center gap-3">
                    {renderSearchShell("header")}

                    <motion.div
                      initial={{ opacity: 0, x: 8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.2 }}
                      className="flex shrink-0 items-center gap-3"
                    >
                      <span className="whitespace-nowrap text-sm text-gray-400">
                        {isLoadingResults ? (
                          <span className="flex items-center gap-2">
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/20 border-t-primary" />
                            Updating…
                          </span>
                        ) : (
                          <>
                            {totalResults} result{totalResults !== 1 ? "s" : ""}
                          </>
                        )}
                      </span>
                      <button
                        onClick={() => setShowAdvancedFilters((current) => !current)}
                        className={cn(
                          "flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all",
                          showAdvancedFilters || activeFilterCount > 0
                            ? "bg-white/10 border-white/20 text-white"
                            : "bg-transparent border-white/10 text-gray-400 hover:border-white/30 hover:text-white",
                        )}
                      >
                        <Filter size={16} />
                        <span>Filters</span>
                        {activeFilterCount > 0 && (
                          <span className="px-2 py-0.5 bg-primary/20 text-primary rounded-full text-xs font-bold">
                            {activeFilterCount}
                          </span>
                        )}
                        {showAdvancedFilters ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                      <button
                        onClick={() => setShowRatingPanel((current) => !current)}
                        className={cn(
                          "flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border transition-all",
                          showRatingPanel || filters.scoreRange
                            ? "bg-white/10 border-white/20 text-white"
                            : "bg-transparent border-white/10 text-gray-400 hover:border-white/30 hover:text-white",
                        )}
                      >
                        <Star size={16} />
                        <span>Rating</span>
                        {settledFilters.scoreRange && (
                          <span className="px-2 py-0.5 bg-primary/20 text-primary rounded-full text-xs font-bold">
                            {formatScoreRange(settledFilters.scoreRange)}
                          </span>
                        )}
                        {showRatingPanel ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    </motion.div>
                    {!query && (
                      <button
                        onClick={openRandomPick}
                        aria-label="Random Pick"
                        {...bindTooltip(
                          <span className="text-xs font-medium text-text">Random Pick</span>,
                          { width: "content", className: "rounded-lg px-3 py-1.5 whitespace-nowrap" },
                        )}
                        className="group ml-auto flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border border-white/10 text-gray-400 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
                      >
                        <Dices size={20} className="transition-transform duration-300 group-hover:rotate-[20deg]" />
                      </button>
                    )}
                  </div>

                  {activeFilterCount > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.15 }}
                      className="mx-auto mt-2 flex max-w-7xl flex-wrap items-center gap-2"
                    >
                      {activeFilterChips.map((chip) => (
                        <span
                          key={`${chip.key}:${chip.value}`}
                          className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 py-1 pl-2.5 pr-1.5 text-xs text-gray-300"
                        >
                          <span className="text-gray-500">{chip.label}</span>
                          <span>{chip.value}</span>
                          <button
                            onClick={() => removeFilterValue(chip.key, chip.value)}
                            className="rounded-full p-0.5 text-gray-500 hover:bg-white/10 hover:text-white"
                            aria-label={`Remove ${chip.label} ${chip.value}`}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </motion.div>
                  )}
                </div>

                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.2 }}
                >
                  {showAdvancedFilters && (
                    <div className="mx-auto mt-6 max-w-7xl">
                      {renderAdvancedFiltersPanel()}
                    </div>
                  )}

                  {showRatingPanel && (
                    <div className="mx-auto mt-6 max-w-7xl">
                      {renderRatingPanel()}
                    </div>
                  )}

                  <div className="mx-auto mt-6 max-w-7xl space-y-6">
                    {results.length > 0 ? (
                      <>
                        <VirtualizedCardGrid
                          items={results}
                          getItemKey={(entry) => entry.id}
                          columns={{ base: 1, sm: 2, md: 3, lg: 4, xl: 5 }}
                          gap={24}
                          estimatedRowHeight={420}
                          onEndReached={loadMoreResults}
                          className={cn('transition-opacity duration-150', isLoadingResults && 'opacity-80')}
                          ariaLabel="Search results"
                          lightSource={castsCardLight}
                          renderItem={(entry) => (
                            <MediaCard
                              entry={entry}
                              imagePriority="auto"
                              onEdit={handleEdit}
                              onDelete={handleDelete}
                              onNavigateToParent={handleNavigateToParent}
                              awards={entry.id ? awardsMap.get(entry.id) : undefined}
                            />
                          )}
                        />
                        {isLoadingMore && (
                          <div className="flex items-center justify-center gap-2 py-6 text-sm text-gray-500">
                            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-primary" />
                            Loading more results…
                          </div>
                        )}
                      </>
                    ) : isLoadingResults ? (
                      <div className="flex flex-col items-center justify-center py-20 text-center">
                        <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mb-6 animate-pulse">
                          <SearchIcon style={{ color: 'var(--color-primary)', opacity: 0.6 }} size={32} />
                        </div>
                        <h3 className="text-xl font-semibold text-gray-300 mb-2">Searching your collection</h3>
                        <p className="text-gray-500 max-w-md">
                          Updating results for "{query}".
                        </p>
                      </div>
                    ) : hasActiveSearch ? (
                      <div className="flex flex-col items-center justify-center py-20 text-center">
                        <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mb-6">
                          <SearchIcon className="text-gray-600" size={32} />
                        </div>
                        <h3 className="text-xl font-semibold text-gray-300 mb-2">No results found</h3>
                        <p className="text-gray-500 max-w-md">
                          No entries match your search criteria. Try adjusting your search terms or filters.
                        </p>
                        <div className="mt-6 flex items-center gap-3">
                          <button
                            onClick={clearAllFilters}
                            className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-sm text-gray-300 transition-colors"
                          >
                            Clear search & filters
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </motion.div>
              </div>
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

      {/* Expansions modal for a parent game */}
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

function hasActiveFilters(filters: SearchFilters): boolean {
  return getActiveFilterCount(filters) > 0;
}

function getActiveFilterCount(filters: SearchFilters): number {
  const arrayCount = (Object.keys(filters) as (keyof SearchFilters)[]).reduce(
    (count, key) => (key === "scoreRange" ? count : count + (filters[key] as string[]).length),
    0,
  );
  return arrayCount + (filters.scoreRange ? 1 : 0);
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
