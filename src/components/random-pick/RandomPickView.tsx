import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { useReducedMotion } from "framer-motion";
import { ArrowLeft, Dices, Link2, RotateCcw } from "lucide-react";
import { awardsLogic } from "../../lib/awards-logic";
import {
  dbService,
  type MediaEntry,
  type RandomPickFilterOptions,
  type RandomPickFilters,
  type RandomPickWallItem,
} from "../../lib/db";
import { useAdultMediaEnabled } from "../../lib/media-config";
import {
  applySearchFilters,
  DEFAULT_RANDOM_PICK_FILTERS,
  hasActiveRandomPickFilters,
  hasSearchFilters,
  loadRandomPickFilters,
  pruneToOptions,
  saveRandomPickFilters,
  searchFiltersApplied,
  type SearchFilterSnapshot,
} from "../../lib/random-pick/filters";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { EntryForm } from "../EntryForm";
import type { MediaAward } from "../MediaCard";
import { FilterBar } from "./FilterBar";
import { PickCard } from "./PickCard";
import { PickStage, wallCapacity, type PickStageMode } from "./PickStage";

const LazyMediaCardDialogs = lazy(() => import("../MediaCardDialogs"));

/** Hops the light makes before it lands; the gaps between them stretch out. */
const ROAM_HOPS = 15;
/** Pause on the pick before it lifts out. */
const LAND_MS = 450;

interface RandomPickViewProps {
  onBack: () => void;
  /** Search's active filters, offered through "Use search filters". */
  searchFilters: SearchFilterSnapshot | null;
  /** Called after an entry is edited from a pick so Search can refresh. */
  onEntryChanged: () => void;
}

/** Slots the light visits: never the same slot twice running, the pick only last. */
function roamSequence(count: number, pickSlot: number): number[] {
  const sequence: number[] = [];
  let last = -1;
  for (let hop = 0; hop < ROAM_HOPS; hop += 1) {
    let slot = Math.floor(Math.random() * count);
    for (let guard = 0; (slot === last || slot === pickSlot) && guard < 8; guard += 1) {
      slot = Math.floor(Math.random() * count);
    }
    if (slot === last || slot === pickSlot) continue;
    sequence.push(slot);
    last = slot;
  }
  sequence.push(pickSlot);
  return sequence;
}

/**
 * Random Pick as a wall: the whole filtered pool laid out as covers under one
 * bar of filters. Pick roams a light over the wall, slowing until it lands,
 * then lifts the pick out of its slot into a card. The pick is drawn evenly
 * from every match, not just the covers that fit on the wall.
 */
export function RandomPickView({ onBack, searchFilters, onEntryChanged }: RandomPickViewProps) {
  const adultEnabled = useAdultMediaEnabled();
  const reducedMotion = useReducedMotion();
  const navigate = useNavigate();
  const [filters, setFilters] = useState<RandomPickFilters>(loadRandomPickFilters);
  const [filterOptions, setFilterOptions] = useState<RandomPickFilterOptions | null>(null);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [items, setItems] = useState<RandomPickWallItem[]>([]);
  const [capacity, setCapacity] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);
  const [mode, setMode] = useState<PickStageMode>("pool");
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [pick, setPick] = useState<MediaEntry | null>(null);
  const [awards, setAwards] = useState<MediaAward[]>([]);
  const [dialog, setDialog] = useState<"details" | "image" | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const runRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
  }, []);

  useEffect(() => () => {
    runRef.current += 1;
    clearTimers();
  }, [clearTimers]);

  const backToWall = useCallback(() => {
    runRef.current += 1;
    clearTimers();
    setHighlightId(null);
    setMode("pool");
  }, [clearTimers]);

  // Escape steps back one level: card → wall → Search. Open dialogs and the
  // filter editors sit above this on the escape stack, so they close first.
  useEscapeToClose(true, mode === "pool" ? onBack : backToWall);

  useEffect(() => {
    let isActive = true;
    dbService.getRandomPickFilterOptions()
      .then((options) => {
        if (!isActive) return;
        setFilterOptions(options);
        setFilters((current) => pruneToOptions(current, options));
      })
      .catch((error) => console.error("Failed to load random pick options:", error));
    return () => {
      isActive = false;
    };
  }, [adultEnabled]);

  useEffect(() => {
    saveRandomPickFilters(filters);
  }, [filters]);

  // The wall and its count follow the filters, a pause after the last change.
  useEffect(() => {
    if (capacity <= 0) return;
    let isActive = true;
    const timer = window.setTimeout(() => {
      Promise.all([
        dbService.getRandomPickCount(filters),
        dbService.getRandomPickWall(filters, capacity, itemsRef.current.map((item) => item.id)),
      ])
        .then(([count, wall]) => {
          if (!isActive) return;
          setMatchCount(count);
          // Never reshuffle the wall under a roaming light.
          if (modeRef.current !== "roam") setItems(wall);
        })
        .catch((error) => console.error("Failed to load the random pick wall:", error));
    }, 200);
    return () => {
      isActive = false;
      window.clearTimeout(timer);
    };
  }, [filters, capacity, adultEnabled, refreshToken]);

  const changeFilters = useCallback((update: (current: RandomPickFilters) => RandomPickFilters) => {
    if (modeRef.current !== "pool") backToWall();
    setFilters(update);
  }, [backToWall]);

  const handleStageSize = useCallback((width: number, height: number) => {
    setCapacity(wallCapacity(width, height));
    setStageHeight(height);
  }, []);

  const startPick = async () => {
    if (mode === "roam" || !matchCount) return;
    const run = ++runRef.current;
    clearTimers();
    // The card (if one is out) flies home and the wall dims while the pick is drawn.
    setHighlightId(null);
    setMode("roam");

    let winner: MediaEntry | null;
    try {
      winner = await dbService.getRandomPickEntry(filters);
    } catch (error) {
      console.error("Random pick failed:", error);
      if (runRef.current === run) setMode("pool");
      return;
    }
    if (runRef.current !== run) return;
    if (!winner) {
      setMode("pool");
      return;
    }

    // The pick is drawn from the whole pool; when its cover isn't on the wall
    // it takes a slot, swapped in while every tile is dimmed.
    let wall = itemsRef.current;
    let slot = wall.findIndex((item) => item.id === winner.id);
    if (slot < 0) {
      const tile: RandomPickWallItem = {
        id: winner.id,
        name: winner.name,
        image_url: winner.image_url,
        entry_type: winner.entry_type,
        completion_date: winner.completion_date,
      };
      slot = wall.length === 0 ? 0 : Math.floor(Math.random() * wall.length);
      wall = wall.length === 0 ? [tile] : wall.map((item, index) => (index === slot ? tile : item));
      setItems(wall);
    }

    const picked = winner;
    setPick(picked);
    setAwards([]);
    awardsLogic.getAwardsForMedia(picked.id)
      .then((result) => {
        if (runRef.current === run) setAwards(result);
      })
      .catch((error) => console.error("Failed to fetch awards for picked entry:", error));

    if (reducedMotion || wall.length < 2) {
      setMode("revealed");
      return;
    }

    const sequence = roamSequence(wall.length, slot);
    let elapsed = 0;
    sequence.forEach((hop, index) => {
      const id = wall[hop].id;
      timersRef.current.push(window.setTimeout(() => {
        if (runRef.current === run) setHighlightId(id);
      }, elapsed));
      const progress = sequence.length > 1 ? index / (sequence.length - 1) : 1;
      elapsed += 60 + 260 * progress * progress;
    });
    timersRef.current.push(window.setTimeout(() => {
      if (runRef.current !== run) return;
      setHighlightId(null);
      setMode("revealed");
    }, elapsed + LAND_MS));
  };

  const handleSave = async (data: Partial<MediaEntry>) => {
    if (!pick) return;
    const updated = { ...pick, ...data } as MediaEntry;
    await dbService.updateEntry(updated);
    setPick(updated);
    setRefreshToken((current) => current + 1);
    onEntryChanged();
  };

  const openYear = () => {
    if (!pick?.year_completed) return;
    navigate(`/year/${pick.year_completed}?highlight=${pick.id}&type=${encodeURIComponent(pick.entry_type || "")}`);
  };

  const canApplySearch = hasSearchFilters(searchFilters) && !searchFiltersApplied(filters, searchFilters);
  const canReset = hasActiveRandomPickFilters(filters);
  const canPick = matchCount !== null && matchCount > 0 && mode !== "roam";
  const matches = matchCount === 1 ? "match" : "matches";
  const countText = matchCount === null
    ? "Counting…"
    : matchCount === 0
      ? "No matches"
      : mode === "revealed"
        ? `Picked from ${matchCount} ${matches}`
        : `${matchCount} ${matches}`;
  const artHeight = Math.round(Math.max(180, Math.min(360, stageHeight - 250)));

  return (
    <div className="rp-page">
      <div aria-hidden="true" className="sr-glow" />
      <header className="rp-head">
        <button type="button" onClick={onBack} className="rp-back">
          <ArrowLeft size={15} strokeWidth={2.4} />
          Search
        </button>
        <h1 className="rp-title">Random Pick</h1>
        <span className="flex-1" />
        {canApplySearch && (
          <button
            type="button"
            onClick={() => changeFilters((current) => applySearchFilters(current, searchFilters))}
            className="rp-quiet"
          >
            <Link2 size={13} />
            Use search filters
          </button>
        )}
        {canReset && (
          <button type="button" onClick={() => changeFilters(() => DEFAULT_RANDOM_PICK_FILTERS)} className="rp-quiet">
            <RotateCcw size={12} />
            Reset
          </button>
        )}
        <span className="rp-count" aria-live="polite">
          {countText}
        </span>
        <button type="button" onClick={() => void startPick()} disabled={!canPick} className="rp-go">
          <Dices size={17} />
          {mode === "revealed" ? "Re-roll" : "Pick"}
        </button>
      </header>

      <FilterBar filters={filters} filterOptions={filterOptions} onChange={changeFilters} dimmed={mode === "revealed"} />

      <PickStage
        items={items}
        mode={mode}
        highlightId={highlightId}
        pickId={pick?.id ?? null}
        accent="var(--color-primary)"
        onSize={handleStageSize}
        empty={
          matchCount === 0 ? (
            <div className="rp-empty">
              <p>No entries match these filters.</p>
              {canReset && (
                <button type="button" onClick={() => changeFilters(() => DEFAULT_RANDOM_PICK_FILTERS)} className="rp-btn">
                  <RotateCcw size={13} />
                  Reset filters
                </button>
              )}
            </div>
          ) : null
        }
        card={
          pick ? (
            <PickCard
              entry={pick}
              awards={awards}
              artHeight={artHeight}
              onDetails={() => setDialog("details")}
              onEdit={() => setEditOpen(true)}
              onImage={() => setDialog("image")}
              onOpenYear={openYear}
              onBack={backToWall}
            />
          ) : null
        }
      />

      {dialog && pick && (
        <Suspense fallback={<DialogFallback />}>
          <LazyMediaCardDialogs dialog={dialog} entry={pick} onClose={() => setDialog(null)} onConfirmDelete={() => {}} />
        </Suspense>
      )}

      <EntryForm isOpen={editOpen} onClose={() => setEditOpen(false)} onSave={handleSave} initialData={pick} />
    </div>
  );
}

function DialogFallback() {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>,
    document.body,
  );
}
