import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { MediaCard, type MediaAward } from "../MediaCard";
import { CoverImage } from "../CoverImage";
import { EraAssignMenu } from "../EraAssignMenu";
import { useHoverTooltip } from "../HoverTooltip";
import { CardLightContext, castsCardLight, incomingLight } from "../../lib/card-light";
import type { CollectionItemView, Era } from "../../lib/collections-logic";
import type { MediaEntry } from "../../lib/db";
import {
  REEL_GAP,
  REEL_PAD_END,
  REEL_PAD_START,
  buildReelRuns,
  collectionHasEras,
  type ReelRun,
} from "../../lib/collections/reel";
import { cn } from "../../lib/utils_ui";

export interface EraChange {
  entryId: number;
  eraId: number | null;
}

interface CollectionReelProps {
  items: CollectionItemView[];
  eras: Era[];
  awardsMap: Map<number, MediaAward[]>;
  coverWidth: number;
  onEdit: (entry: MediaEntry) => void;
  onDelete: (id: number) => void;
  onNavigateToParent: (parentEntryId: number) => void;
  onRemove: (entry: CollectionItemView) => void;
  onAssignEra: (entryId: number, eraId: number | null) => void;
  onChangeEras: (changes: EraChange[]) => void;
  onAddTitles: () => void;
}

const MINI_WIDTH = 34;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A collection as one horizontal filmstrip, in its own order. Scrolls
 * natively (the wheel is turned sideways), with a rail underneath naming its
 * eras — or, without eras, the months its titles were finished in — and a
 * minimap of the whole collection once it no longer fits on screen.
 */
export const CollectionReel = memo(function CollectionReel({
  items,
  eras,
  awardsMap,
  coverWidth,
  onEdit,
  onDelete,
  onNavigateToParent,
  onRemove,
  onAssignEra,
  onChangeEras,
  onAddTitles,
}: CollectionReelProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [viewWidth, setViewWidth] = useState(0);
  const { bindTooltip } = useHoverTooltip();

  const count = items.length;
  const step = coverWidth + REEL_GAP;
  const coverHeight = Math.round(coverWidth * 1.5);
  const runs = useMemo(() => buildReelRuns(items), [items]);
  const hasEras = useMemo(() => collectionHasEras(items), [items]);
  const lightSources = useMemo(() => items.map(castsCardLight), [items]);

  // Everything fits with room for the Add tile: nothing to scroll, so no
  // minimap, and the page centres the reel instead.
  const fits = viewWidth > 0 && REEL_PAD_START + (count + 1) * step <= viewWidth;
  const addTiles = count === 0 ? 3 : fits ? 1 : 0;
  const slots = count + addTiles;
  const contentWidth = REEL_PAD_START + slots * coverWidth + Math.max(0, slots - 1) * REEL_GAP + REEL_PAD_END;

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver(() => setViewWidth(scroller.clientWidth));
    observer.observe(scroller);
    setViewWidth(scroller.clientWidth);
    return () => observer.disconnect();
  }, []);

  // A mouse wheel scrolls the reel sideways. Trackpads already send
  // horizontal deltas and pass straight through.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent) => {
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, []);

  const scrollToIndex = useCallback(
    (index: number) => {
      scrollerRef.current?.scrollTo({
        left: Math.max(0, REEL_PAD_START + index * step - step),
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    },
    [step]
  );

  const scrollByPage = useCallback(
    (direction: 1 | -1) => {
      scrollerRef.current?.scrollBy({
        left: direction * Math.max(step, Math.floor(viewWidth / step - 1) * step),
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    },
    [step, viewWidth]
  );

  // A collection that fits sits centred in the room under the header; one
  // that scrolls starts just under it, with the minimap at the foot.
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", fits || count === 0 ? "justify-center" : "justify-start")}>
      <div ref={scrollerRef} className="reel-scroller" role="region" aria-label="Collection, in order" tabIndex={0}>
        <div style={{ width: contentWidth, marginInline: fits || count === 0 ? "auto" : undefined }}>
          <div className="reel-row" style={{ gap: REEL_GAP, paddingLeft: REEL_PAD_START, paddingRight: REEL_PAD_END }}>
            {items.map((entry, index) => (
              <div
                key={entry.id}
                className="reel-item"
                style={{
                  width: coverWidth,
                  animationDelay: `${120 + Math.min(index, 8) * 60}ms`,
                  containIntrinsicSize: `auto ${coverWidth}px auto ${coverHeight + 28}px`,
                }}
              >
                <div className="reel-num">{String(index + 1).padStart(2, "0")}</div>
                <CardLightContext.Provider value={incomingLight(lightSources, index, Math.max(1, count))}>
                  <MediaCard
                    entry={entry}
                    imagePriority={index < 6 ? "high" : "auto"}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onNavigateToParent={onNavigateToParent}
                    awards={awardsMap.get(entry.id)}
                    topLeftActions={
                      <>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onRemove(entry);
                          }}
                          {...bindTooltip("Remove from collection")}
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-black/50 text-white/80 opacity-0 shadow-sm transition-all hover:border-rose-400/40 hover:bg-rose-500/30 hover:text-rose-200 group-hover:opacity-100 group-hover:backdrop-blur-sm"
                        >
                          <Trash2 size={13} />
                          <span className="sr-only">Remove from collection</span>
                        </button>
                        {eras.length > 0 && (
                          <EraAssignMenu
                            eras={eras}
                            currentEraId={entry.era_id}
                            onAssign={(eraId) => onAssignEra(entry.id, eraId)}
                          />
                        )}
                      </>
                    }
                  />
                </CardLightContext.Provider>
              </div>
            ))}

            {Array.from({ length: addTiles }, (_, index) =>
              index === 0 ? (
                <button
                  key="add"
                  type="button"
                  onClick={onAddTitles}
                  className="reel-add"
                  style={{ width: coverWidth, height: coverHeight, animationDelay: `${120 + count * 60}ms` }}
                >
                  <span className="reel-add-plus">
                    <Plus size={22} strokeWidth={2.6} />
                  </span>
                  Add titles
                </button>
              ) : (
                <span
                  key={`frame-${index}`}
                  aria-hidden
                  className="reel-add is-frame"
                  style={{
                    width: coverWidth,
                    height: coverHeight,
                    // Read by the entrance keyframe too, so the frame lands
                    // at its dimmed opacity instead of snapping down to it.
                    ["--reel-fade" as string]: index === 1 ? 0.45 : 0.2,
                    animationDelay: `${120 + (count + index) * 60}ms`,
                  }}
                />
              )
            )}
          </div>

          {count > 0 && (
            <ReelRail
              runs={runs}
              hasEras={hasEras}
              items={items}
              step={step}
              coverWidth={coverWidth}
              width={contentWidth}
              onChangeEras={onChangeEras}
            />
          )}
        </div>
      </div>

      {count > 0 && !fits && viewWidth > 0 && (
        <ReelMinimap
          items={items}
          hasEras={hasEras}
          scrollerRef={scrollerRef}
          step={step}
          viewWidth={viewWidth}
          onJump={scrollToIndex}
          onPage={scrollByPage}
        />
      )}
    </div>
  );
});

// ── Rail ────────────────────────────────────────────────────────────────────

interface ReelRailProps {
  runs: ReelRun[];
  hasEras: boolean;
  items: CollectionItemView[];
  step: number;
  coverWidth: number;
  width: number;
  onChangeEras: (changes: EraChange[]) => void;
}

interface BoundaryDrag {
  /** Index into `runs` of the run to the right of the boundary. */
  run: number;
  /** Index of the first item on the right of the boundary, as dragged. */
  boundary: number;
}

/**
 * The stretch names under the reel. Each label sits sticky inside its own
 * segment, so it rides the reel's left edge while its stretch is on screen
 * and hands over to the next as that one arrives — no scroll listener.
 * On an era rail, the knobs between eras drag to move a boundary.
 */
function ReelRail({ runs, hasEras, items, step, coverWidth, width, onChangeEras }: ReelRailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<BoundaryDrag | null>(null);
  const dragRef = useRef<BoundaryDrag | null>(null);

  const xOf = (index: number) => REEL_PAD_START + index * step;

  const limits = (run: number) => ({
    min: runs[run - 1].start + 1,
    max: runs[run].end,
  });

  const commit = (run: number, boundary: number) => {
    const from = runs[run].start;
    if (boundary === from) return;
    const changes: EraChange[] = [];
    if (boundary < from) {
      // The right-hand stretch grows leftwards.
      for (let index = boundary; index < from; index += 1) {
        changes.push({ entryId: items[index].id, eraId: runs[run].eraId });
      }
    } else {
      // The left-hand stretch grows rightwards.
      for (let index = from; index < boundary; index += 1) {
        changes.push({ entryId: items[index].id, eraId: runs[run - 1].eraId });
      }
    }
    onChangeEras(changes);
  };

  const boundaryAt = (run: number, clientX: number) => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect) return runs[run].start;
    const { min, max } = limits(run);
    const raw = Math.round((clientX - rect.left - REEL_PAD_START + REEL_GAP / 2) / step);
    return Math.min(max, Math.max(min, raw));
  };

  const onPointerDown = (run: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const next = { run, boundary: runs[run].start };
    dragRef.current = next;
    setDrag(next);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = dragRef.current;
    if (!current) return;
    const boundary = boundaryAt(current.run, event.clientX);
    if (boundary !== current.boundary) {
      dragRef.current = { ...current, boundary };
      setDrag(dragRef.current);
    }
  };

  const onPointerUp = () => {
    const current = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (current) commit(current.run, current.boundary);
  };

  const onKeyDown = (run: number) => (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const { min, max } = limits(run);
    const target = runs[run].start + (event.key === "ArrowLeft" ? -1 : 1);
    if (target >= min && target <= max) commit(run, target);
  };

  return (
    <div ref={railRef} className={cn("reel-rail", hasEras && "has-eras")} style={{ width }}>
      {runs.map((run) => (
        <div
          key={`${run.key}:${run.start}`}
          className="reel-seg"
          style={{ left: xOf(run.start), width: (run.end - run.start) * step + coverWidth }}
        >
          <span
            className="reel-seg-bar"
            style={run.color ? { backgroundColor: run.color, boxShadow: `0 0 12px ${run.color}55` } : undefined}
          />
          {run.label && (
            <span className="reel-seg-label" style={run.color ? { color: run.color } : undefined}>
              {run.label}
              {hasEras && <span className="reel-seg-count">{run.end - run.start + 1}</span>}
            </span>
          )}
        </div>
      ))}

      {hasEras &&
        runs.slice(1).map((run, offset) => {
          const index = offset + 1;
          const left = runs[index - 1];
          const active = drag?.run === index;
          const x = xOf(active ? drag.boundary : run.start) - REEL_GAP / 2;
          return (
            <button
              key={`knob-${run.start}`}
              type="button"
              className={cn("reel-knob", active && "is-dragging")}
              style={{ left: x }}
              aria-label={`Move the boundary between ${left.label || "no era"} and ${run.label || "no era"}`}
              onPointerDown={onPointerDown(index)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onKeyDown={onKeyDown(index)}
            />
          );
        })}
    </div>
  );
}

// ── Minimap ─────────────────────────────────────────────────────────────────

interface ReelMinimapProps {
  items: CollectionItemView[];
  hasEras: boolean;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  step: number;
  viewWidth: number;
  onJump: (index: number) => void;
  onPage: (direction: 1 | -1) => void;
}

/**
 * Every cover in the collection at thumbnail size, with a window over the
 * stretch on screen. The window follows the reel's scroll directly through
 * refs (one write per frame) so scrolling never re-renders the page.
 */
function ReelMinimap({ items, hasEras, scrollerRef, step, viewWidth, onJump, onPage }: ReelMinimapProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLSpanElement>(null);
  const leftShadeRef = useRef<HTMLSpanElement>(null);
  const rightShadeRef = useRef<HTMLSpanElement>(null);
  const count = items.length;

  useEffect(() => {
    const scroller = scrollerRef.current;
    const track = trackRef.current;
    if (!scroller || !track) return;
    let frame = 0;
    let trackWidth = track.clientWidth;

    const paint = () => {
      frame = 0;
      const miniStep = count > 1 ? (trackWidth - MINI_WIDTH) / (count - 1) : 0;
      const first = Math.max(0, (scroller.scrollLeft - REEL_PAD_START) / step);
      const visible = viewWidth / step;
      const x = Math.max(-6, first * miniStep - 6);
      const w = Math.min(trackWidth + 12 - x, Math.max(0, visible - 1) * miniStep + MINI_WIDTH + 12);
      if (windowRef.current) {
        windowRef.current.style.transform = `translateX(${x}px)`;
        windowRef.current.style.width = `${w}px`;
      }
      if (leftShadeRef.current) leftShadeRef.current.style.width = `${Math.max(0, x + 6)}px`;
      if (rightShadeRef.current) rightShadeRef.current.style.width = `${Math.max(0, trackWidth - (x + w - 6))}px`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const observer = new ResizeObserver(() => {
      trackWidth = track.clientWidth;
      schedule();
    });
    observer.observe(track);
    scroller.addEventListener("scroll", schedule, { passive: true });
    paint();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener("scroll", schedule);
    };
  }, [count, scrollerRef, step, viewWidth]);

  const position = (index: number) =>
    count > 1 ? `calc(${index} * (100% - ${MINI_WIDTH}px) / ${count - 1})` : "0px";
  const joinWidth = count > 1 ? `calc((100% - ${MINI_WIDTH}px) / ${count - 1})` : `${MINI_WIDTH}px`;

  return (
    <div className="reel-minimap-row">
      <div ref={trackRef} className="reel-minimap">
        {items.map((entry, index) => {
          const joins = hasEras && entry.era_id !== null && items[index + 1]?.era_id === entry.era_id;
          return (
            <Fragment key={entry.id}>
              <button
                type="button"
                className="reel-mini"
                style={{ left: position(index) }}
                onClick={() => onJump(index)}
                aria-label={`Go to ${entry.name}`}
              >
                <CoverImage
                  path={entry.image_url}
                  alt=""
                  variant="small"
                  sizes="34px"
                  priority="low"
                  showSkeleton={false}
                  containerClassName="h-full w-full"
                  imageClassName="h-full w-full object-cover"
                />
              </button>
              {hasEras && entry.era_color && (
                <span
                  aria-hidden
                  className="reel-mini-bar"
                  style={{
                    left: position(index),
                    width: joins ? joinWidth : MINI_WIDTH,
                    backgroundColor: entry.era_color,
                  }}
                />
              )}
            </Fragment>
          );
        })}
        <span ref={leftShadeRef} aria-hidden className="reel-minimap-shade is-left" />
        <span ref={rightShadeRef} aria-hidden className="reel-minimap-shade is-right" />
        <span ref={windowRef} aria-hidden className="reel-minimap-window" />
      </div>
      <div className="flex gap-2">
        <button type="button" className="reel-round" aria-label="Back" onClick={() => onPage(-1)}>
          <ChevronLeft size={18} strokeWidth={2.4} />
        </button>
        <button type="button" className="reel-round" aria-label="Forward" onClick={() => onPage(1)}>
          <ChevronRight size={18} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
