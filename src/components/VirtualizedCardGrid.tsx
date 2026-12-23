import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type Key,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { measureElement as measureVirtualElement, useVirtualizer } from "@tanstack/react-virtual";
import { useOptionalMainScrollContainer } from "../lib/scroll-container";
import { CardLightContext, incomingLight } from "../lib/card-light";
import { useAnimationsPaused } from "../lib/useAnimationPause";
import { useDebugVisualFlags } from "../lib/debug-store";
import { cn } from "../lib/utils_ui";

export const DEFAULT_GRID_VIRTUALIZATION_THRESHOLD = 80;
export const DEFAULT_GRID_OVERSCAN_ROWS = 2;
export const DEFAULT_GRID_END_THRESHOLD_ROWS = 2;
/** The widest a poster card grows before its grid adds a column. Just over a
 *  1080p window's card, so laptop and 1080p layouts keep their column counts
 *  while wider windows get more cards rather than bigger ones. */
export const POSTER_MAX_ITEM_WIDTH = 320;

export interface ResponsiveGridColumns {
  base: number;
  sm?: number;
  md?: number;
  lg?: number;
  xl?: number;
  "2xl"?: number;
}

export interface VirtualizedCardGridScrollOptions {
  align?: "auto" | "start" | "center" | "end";
  behavior?: "auto" | "smooth";
}

export interface VirtualizedCardGridHandle {
  scrollToIndex: (
    index: number,
    options?: VirtualizedCardGridScrollOptions,
  ) => void;
  scrollToKey: (
    key: Key,
    options?: VirtualizedCardGridScrollOptions,
  ) => void;
  scrollToEnd: (behavior?: "auto" | "smooth") => void;
  getScrollElement: () => HTMLElement | null;
}

export interface VirtualizedCardGridProps<T> {
  items: readonly T[];
  getItemKey: (item: T, index: number) => Key;
  renderItem: (item: T, index: number) => ReactNode;
  columns?: ResponsiveGridColumns;
  gap?: number;
  /** Space between columns when it differs from `gap`, which then only spaces
   *  rows. For grids that size their own items and spread the width left over. */
  columnGap?: number;
  estimatedRowHeight?: number;
  threshold?: number;
  overscanRows?: number;
  className?: string;
  itemClassName?: string;
  style?: CSSProperties;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  scrollToIndex?: number | null;
  scrollOptions?: VirtualizedCardGridScrollOptions;
  highlightedKey?: Key | null;
  highlightClassName?: string;
  scrollToHighlighted?: boolean;
  onEndReached?: () => void;
  endReachedThresholdRows?: number;
  ariaLabel?: string;
  /** Items that cast light on their neighbours (the 10/10 glow). Every item
   *  then gets the directions of its lit neighbours through CardLightContext.
   *  Pass a stable function: the sources are recomputed when it changes. */
  lightSource?: (item: T) => boolean;
  /** The widest an item may grow. Measured against the grid's own width, so a
   *  wide window gets more columns instead of bigger items; `columns` still
   *  sets the minimum count. Aspect-locked cards need this, since their height
   *  grows with their width. */
  maxItemWidth?: number;
}

interface GridRow {
  startIndex: number;
  endIndex: number;
  key: string;
}

const DEFAULT_COLUMNS: ResponsiveGridColumns = {
  base: 1,
  sm: 2,
  md: 3,
  lg: 4,
  xl: 5,
};

function positiveColumnCount(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

// Tailwind's sm/md/lg/xl/2xl breakpoints as min-width media queries, so the grid
// switches column count at exactly the widths the grid-cols-* classes do.
const BREAKPOINT_QUERIES = [640, 768, 1024, 1280, 1536].map(
  (width) => `(min-width: ${width}px)`,
);
let breakpointLists: MediaQueryList[] | null = null;

function getBreakpointLists(): MediaQueryList[] {
  if (!breakpointLists) {
    breakpointLists = BREAKPOINT_QUERIES.map((query) => window.matchMedia(query));
  }
  return breakpointLists;
}

function subscribeToBreakpoints(onChange: () => void): () => void {
  const lists = getBreakpointLists();
  for (const list of lists) list.addEventListener("change", onChange);
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange);
  };
}

// How many breakpoints the viewport has reached: 0 below sm, 5 at 2xl and up.
function getBreakpointTier(): number {
  let tier = 0;
  for (const list of getBreakpointLists()) if (list.matches) tier += 1;
  return tier;
}

function resolveColumnCount(tier: number, columns: ResponsiveGridColumns): number {
  const steps = [columns.sm, columns.md, columns.lg, columns.xl, columns["2xl"]];
  let count = positiveColumnCount(columns.base, 1);
  for (let index = 0; index < tier; index += 1) {
    count = positiveColumnCount(steps[index], count);
  }
  return count;
}

// The column count this grid would render at the current viewport width. Exported
// so callers that decorate the grid (Collections' era bands) derive rows and
// columns from the same breakpoints the grid itself uses. Media-query listeners
// fire only when a breakpoint is crossed, so dragging the window edge doesn't
// re-render the caller on every pixel.
export function useResponsiveColumnCount(columns: ResponsiveGridColumns): number {
  const tier = useSyncExternalStore(subscribeToBreakpoints, getBreakpointTier);
  return resolveColumnCount(tier, columns);
}

// The fewest columns that keep every item at or under maxItemWidth.
function cappedColumnCount(width: number, gap: number, maxItemWidth: number): number {
  if (!(width > 0)) return 1;
  return Math.max(1, Math.ceil((width + gap) / (maxItemWidth + gap)));
}

// The last capped count each width cap resolved to. Virtualized rows are keyed
// by column count, so a wrong first guess would remount the first rows of cards
// on every page load; moving between pages of the same grid guesses right.
const lastCappedColumnCount = new Map<string, number>();

// Columns the width cap requires, from the grid's own width rather than the
// viewport's. 0 when there is no cap. State changes only when the count does,
// so resizing (or the sidebar's collapse animation) re-renders the grid when a
// column boundary is crossed, not on every pixel.
function useCappedColumnCount(
  rootRef: RefObject<HTMLDivElement | null>,
  maxItemWidth: number | undefined,
  gap: number,
  remeasureKey: unknown,
): number {
  const cap = maxItemWidth !== undefined && Number.isFinite(maxItemWidth) && maxItemWidth > 0
    ? maxItemWidth
    : null;
  const cacheKey = cap === null ? null : `${cap}:${gap}`;
  const [count, setCount] = useState(() =>
    cacheKey === null ? 0 : lastCappedColumnCount.get(cacheKey) ?? 0,
  );
  const countRef = useRef(count);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (cap === null || cacheKey === null || !root) return;

    const apply = (width: number) => {
      if (!(width > 0)) return; // hidden: keep the last count
      const next = cappedColumnCount(width, gap, cap);
      lastCappedColumnCount.set(cacheKey, next);
      if (next === countRef.current) return;
      countRef.current = next;
      setCount(next);
    };

    // Read now so the first paint already has the right count.
    const style = window.getComputedStyle(root);
    apply(
      root.clientWidth
        - (Number.parseFloat(style.paddingLeft) || 0)
        - (Number.parseFloat(style.paddingRight) || 0),
    );

    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) apply(entry.contentRect.width);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [cacheKey, cap, gap, remeasureKey, rootRef]);

  return cap === null ? 0 : count;
}

function keyToken(key: Key): string {
  return `${typeof key}:${String(key)}`;
}

function GridDebugOverlayBadge({
  shouldVirtualize,
  mountedRowCount,
  totalRowCount,
  mountedCardCount,
  totalCardCount,
  columnCount,
  measuredRowHeight,
  scrollMargin,
}: {
  shouldVirtualize: boolean;
  mountedRowCount: number;
  totalRowCount: number;
  mountedCardCount: number;
  totalCardCount: number;
  columnCount: number;
  measuredRowHeight: number | null;
  scrollMargin: number;
}) {
  const animationsPaused = useAnimationsPaused();
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute right-2 top-2 z-[35]"
    >
      <span className="inline-block rounded-lg border border-emerald-400/40 bg-black/85 px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-200 shadow-lg">
        {shouldVirtualize ? "virt:ON" : "virt:OFF"}
        {" · "}
        rows {mountedRowCount}/{totalRowCount}
        {" · "}
        cards {mountedCardCount}/{totalCardCount}
        {" · "}
        {columnCount}col
        {measuredRowHeight ? ` · h=${Math.round(measuredRowHeight)}px` : ""}
        {shouldVirtualize ? ` · m=${Math.round(scrollMargin)}px` : ""}
        {animationsPaused ? " · anim:PAUSED" : ""}
      </span>
    </div>
  );
}

function VirtualizedCardGridInner<T>(
  {
    items,
    getItemKey,
    renderItem,
    columns = DEFAULT_COLUMNS,
    gap = 24,
    columnGap,
    estimatedRowHeight = 420,
    threshold = DEFAULT_GRID_VIRTUALIZATION_THRESHOLD,
    overscanRows = DEFAULT_GRID_OVERSCAN_ROWS,
    className,
    itemClassName,
    style,
    scrollContainerRef,
    scrollToIndex: requestedScrollIndex,
    scrollOptions,
    highlightedKey,
    highlightClassName,
    scrollToHighlighted = true,
    onEndReached,
    endReachedThresholdRows = DEFAULT_GRID_END_THRESHOLD_ROWS,
    ariaLabel,
    lightSource,
    maxItemWidth,
  }: VirtualizedCardGridProps<T>,
  forwardedRef: Ref<VirtualizedCardGridHandle>,
) {
  const mainScrollContainer = useOptionalMainScrollContainer();
  const debugVisualFlags = useDebugVisualFlags();
  const breakpointColumnCount = useResponsiveColumnCount(columns);
  const normalizedGap = Number.isFinite(gap) ? Math.max(0, gap) : 24;
  const normalizedColumnGap = columnGap !== undefined && Number.isFinite(columnGap)
    ? Math.max(0, columnGap)
    : normalizedGap;
  const normalizedEstimatedRowHeight = Number.isFinite(estimatedRowHeight)
    ? Math.max(1, estimatedRowHeight)
    : 520;
  const virtualizeAt = Number.isFinite(threshold)
    ? Math.max(1, Math.floor(threshold))
    : DEFAULT_GRID_VIRTUALIZATION_THRESHOLD;
  const normalizedOverscan = Number.isFinite(overscanRows)
    ? Math.max(0, Math.floor(overscanRows))
    : DEFAULT_GRID_OVERSCAN_ROWS;
  const hasScrollContainer = Boolean(scrollContainerRef || mainScrollContainer);
  const shouldVirtualize = hasScrollContainer && items.length >= virtualizeAt;
  const rootRef = useRef<HTMLDivElement>(null);
  // The two branches below render different root elements, so the width is
  // re-read when the grid switches between them.
  const cappedColumns = useCappedColumnCount(rootRef, maxItemWidth, normalizedColumnGap, shouldVirtualize);
  const columnCount = Math.max(breakpointColumnCount, cappedColumns);
  const normalItemRefs = useRef(new Map<number, HTMLDivElement>());
  const lastEndReachedSignature = useRef<string | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  // Cards are aspect-locked, so rows share a height that depends on the window
  // width; the estimatedRowHeight prop only seeds the first rows. After that each
  // unmeasured row is estimated at the last measured height, so it measures what
  // was estimated and the virtualizer doesn't re-render, nudge scrollTop, or
  // resize the list (waking the scroll-margin observer) as each row scrolls in.
  const measuredRowHeight = useRef<number | null>(null);

  const getScrollElement = useCallback(
    () => scrollContainerRef?.current ?? mainScrollContainer?.scrollRef.current ?? null,
    [mainScrollContainer, scrollContainerRef],
  );

  const rows = useMemo<GridRow[]>(() => {
    const nextRows: GridRow[] = [];
    for (let startIndex = 0; startIndex < items.length; startIndex += columnCount) {
      const endIndex = Math.min(startIndex + columnCount, items.length);
      const itemKeys: string[] = [];
      for (let index = startIndex; index < endIndex; index += 1) {
        itemKeys.push(keyToken(getItemKey(items[index], index)));
      }
      nextRows.push({
        startIndex,
        endIndex,
        key: `${columnCount}:${itemKeys.join("|")}`,
      });
    }
    return nextRows;
  }, [columnCount, getItemKey, items]);

  const lightSources = useMemo(
    () => (lightSource ? items.map(lightSource) : null),
    [items, lightSource],
  );

  const getRowKey = useCallback(
    (rowIndex: number) => rows[rowIndex]?.key ?? `row:${columnCount}:${rowIndex}`,
    [columnCount, rows],
  );

  const rowVirtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: shouldVirtualize ? rows.length : 0,
    getScrollElement,
    estimateSize: () => measuredRowHeight.current ?? normalizedEstimatedRowHeight,
    measureElement: (element, entry, instance) => {
      const height = measureVirtualElement(element, entry, instance);
      // A hidden grid measures 0; estimating rows at 0 would render them all.
      if (height > 0) measuredRowHeight.current = height;
      return height;
    },
    getItemKey: getRowKey,
    gap: normalizedGap,
    overscan: normalizedOverscan,
    scrollMargin,
    enabled: shouldVirtualize,
  });

  useLayoutEffect(() => {
    if (!shouldVirtualize) return;

    const root = rootRef.current;
    const scrollElement = getScrollElement();
    if (!root || !scrollElement) return;

    const updateScrollMargin = () => {
      const rootRect = root.getBoundingClientRect();
      const scrollRect = scrollElement.getBoundingClientRect();
      const nextMargin = rootRect.top - scrollRect.top + scrollElement.scrollTop;
      setScrollMargin((current) =>
        Math.abs(current - nextMargin) < 0.5 ? current : nextMargin,
      );
    };

    updateScrollMargin();
    // Observing the list itself also covers item and column changes, and the
    // scroll element resizes with the window, so neither needs its own trigger.
    const observer = new ResizeObserver(updateScrollMargin);
    observer.observe(root);
    observer.observe(scrollElement);
    if (root.parentElement) observer.observe(root.parentElement);

    return () => observer.disconnect();
  }, [getScrollElement, shouldVirtualize]);

  useLayoutEffect(() => {
    if (shouldVirtualize) rowVirtualizer.measure();
  }, [columnCount, rowVirtualizer, shouldVirtualize]);

  const findIndexByKey = useCallback(
    (key: Key): number => {
      for (let index = 0; index < items.length; index += 1) {
        if (Object.is(getItemKey(items[index], index), key)) return index;
      }
      return -1;
    },
    [getItemKey, items],
  );

  const scrollToItemIndex = useCallback(
    (
      rawIndex: number,
      options: VirtualizedCardGridScrollOptions = {},
    ) => {
      if (items.length === 0 || !Number.isFinite(rawIndex)) return;
      const itemIndex = Math.min(items.length - 1, Math.max(0, Math.floor(rawIndex)));
      const align = options.align ?? "center";
      const behavior = options.behavior ?? "auto";

      if (shouldVirtualize) {
        rowVirtualizer.scrollToIndex(Math.floor(itemIndex / columnCount), {
          align,
          behavior,
        });
        return;
      }

      normalItemRefs.current.get(itemIndex)?.scrollIntoView({
        behavior,
        block: align === "auto" ? "nearest" : align,
      });
    },
    [columnCount, items.length, rowVirtualizer, shouldVirtualize],
  );

  const scrollToItemKey = useCallback(
    (key: Key, options?: VirtualizedCardGridScrollOptions) => {
      const index = findIndexByKey(key);
      if (index >= 0) scrollToItemIndex(index, options);
    },
    [findIndexByKey, scrollToItemIndex],
  );

  const scrollToEnd = useCallback(
    (behavior: "auto" | "smooth" = "auto") => {
      if (items.length === 0) return;
      if (shouldVirtualize) {
        // The container's scrollHeight changes as virtual rows are measured.
        // The virtualizer keeps the final row aligned while that happens.
        rowVirtualizer.scrollToEnd({ behavior });
        return;
      }

      const element = getScrollElement();
      element?.scrollTo({ top: element.scrollHeight, behavior });
    },
    [getScrollElement, items.length, rowVirtualizer, shouldVirtualize],
  );

  useImperativeHandle(
    forwardedRef,
    () => ({
      scrollToIndex: scrollToItemIndex,
      scrollToKey: scrollToItemKey,
      scrollToEnd,
      getScrollElement,
    }),
    [getScrollElement, scrollToEnd, scrollToItemIndex, scrollToItemKey],
  );

  const highlightedIndex = useMemo(() => {
    if (highlightedKey === null || highlightedKey === undefined) return -1;
    return findIndexByKey(highlightedKey);
  }, [findIndexByKey, highlightedKey]);

  const endReachedSignature = useMemo(() => {
    if (items.length === 0) return "empty";
    const lastIndex = items.length - 1;
    return `${items.length}:${keyToken(getItemKey(items[lastIndex], lastIndex))}`;
  }, [getItemKey, items]);

  const notifyEndReached = useCallback(() => {
    if (!onEndReached || items.length === 0) return;
    if (lastEndReachedSignature.current === endReachedSignature) return;
    lastEndReachedSignature.current = endReachedSignature;
    onEndReached();
  }, [endReachedSignature, items.length, onEndReached]);

  const rearmEndReached = useCallback(() => {
    if (lastEndReachedSignature.current === endReachedSignature) {
      lastEndReachedSignature.current = null;
    }
  }, [endReachedSignature]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const lastVirtualRowIndex = virtualRows.length > 0
    ? virtualRows[virtualRows.length - 1].index
    : -1;
  const normalizedEndThreshold = Number.isFinite(endReachedThresholdRows)
    ? Math.max(0, Math.floor(endReachedThresholdRows))
    : DEFAULT_GRID_END_THRESHOLD_ROWS;

  useEffect(() => {
    if (!shouldVirtualize || lastVirtualRowIndex < 0) return;
    if (lastVirtualRowIndex >= rows.length - 1 - normalizedEndThreshold) {
      notifyEndReached();
    } else {
      rearmEndReached();
    }
  }, [
    lastVirtualRowIndex,
    normalizedEndThreshold,
    notifyEndReached,
    rearmEndReached,
    rows.length,
    shouldVirtualize,
  ]);

  useEffect(() => {
    if (shouldVirtualize || !onEndReached || items.length === 0) return;

    const targetRowIndex = Math.max(0, rows.length - 1 - normalizedEndThreshold);
    const targetItemIndex = rows[targetRowIndex]?.startIndex;
    if (targetItemIndex === undefined) return;
    const target = normalItemRefs.current.get(targetItemIndex);
    const scrollElement = getScrollElement();
    if (!target || !scrollElement) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) notifyEndReached();
        else rearmEndReached();
      },
      { root: scrollElement },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [
    getScrollElement,
    items.length,
    normalizedEndThreshold,
    notifyEndReached,
    onEndReached,
    rearmEndReached,
    rows,
    shouldVirtualize,
  ]);

  useEffect(() => {
    const targetIndex = requestedScrollIndex
      ?? (scrollToHighlighted && highlightedIndex >= 0 ? highlightedIndex : null);
    if (targetIndex === null || targetIndex === undefined) return;

    const frame = window.requestAnimationFrame(() => {
      scrollToItemIndex(targetIndex, {
        align: scrollOptions?.align,
        behavior: scrollOptions?.behavior,
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    highlightedIndex,
    requestedScrollIndex,
    scrollOptions?.align,
    scrollOptions?.behavior,
    scrollToHighlighted,
    scrollToItemIndex,
  ]);

  const renderGridItem = (
    item: T,
    index: number,
    trackNormalItemRef: boolean,
  ): ReactElement => {
    const key = getItemKey(item, index);
    const isHighlighted = highlightedKey !== null
      && highlightedKey !== undefined
      && Object.is(key, highlightedKey);

    return (
      <div
        key={key}
        ref={trackNormalItemRef
          ? (node) => {
              if (node) normalItemRefs.current.set(index, node);
              else normalItemRefs.current.delete(index);
            }
          : undefined}
        role="listitem"
        data-card-index={index}
        data-card-key={String(key)}
        data-highlighted={isHighlighted || undefined}
        className={cn(
          "min-w-0",
          itemClassName,
          isHighlighted
            && (highlightClassName ?? "rounded-2xl ring-2 ring-primary ring-offset-2 ring-offset-transparent"),
        )}
      >
        {lightSources ? (
          <CardLightContext.Provider value={incomingLight(lightSources, index, columnCount)}>
            {renderItem(item, index)}
          </CardLightContext.Provider>
        ) : renderItem(item, index)}
      </div>
    );
  };

  const gridStyle: CSSProperties = {
    ...style,
    display: "grid",
    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
    rowGap: normalizedGap,
    columnGap: normalizedColumnGap,
  };

  const showGridDebugBadge =
    import.meta.env.MODE !== "production" && debugVisualFlags.gridOverlays;
  const mountedCardCount = showGridDebugBadge
    ? shouldVirtualize
      ? virtualRows.reduce((acc, vr) => {
          const row = rows[vr.index];
          return acc + (row ? row.endIndex - row.startIndex : 0);
        }, 0)
      : items.length
    : 0;

  const gridDebugBadge = showGridDebugBadge ? (
    <GridDebugOverlayBadge
      shouldVirtualize={shouldVirtualize}
      mountedRowCount={shouldVirtualize ? virtualRows.length : rows.length}
      totalRowCount={rows.length}
      mountedCardCount={mountedCardCount}
      totalCardCount={items.length}
      columnCount={columnCount}
      measuredRowHeight={measuredRowHeight.current}
      scrollMargin={scrollMargin}
    />
  ) : null;

  if (!shouldVirtualize) {
    return (
      <div
        ref={rootRef}
        role="list"
        aria-label={ariaLabel}
        data-virtualized="false"
        className={cn("relative", className)}
        style={gridStyle}
      >
        {gridDebugBadge}
        {items.map((item, index) => renderGridItem(item, index, true))}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      role="list"
      aria-label={ariaLabel}
      data-virtualized="true"
      className={cn("relative w-full", className)}
      style={style}
    >
      {gridDebugBadge}
      <div
        className="relative w-full"
        style={{ height: rowVirtualizer.getTotalSize() }}
      >
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;

          const rowItems: ReactElement[] = [];
          for (let index = row.startIndex; index < row.endIndex; index += 1) {
            rowItems.push(renderGridItem(items[index], index, false));
          }

          return (
            <div
              key={row.key}
              ref={rowVirtualizer.measureElement}
              role="presentation"
              data-index={virtualRow.index}
              className="absolute left-0 top-0 w-full"
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                columnGap: normalizedColumnGap,
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              }}
            >
              {rowItems}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const VirtualizedCardGrid = forwardRef(VirtualizedCardGridInner) as <T>(
  props: VirtualizedCardGridProps<T> & { ref?: Ref<VirtualizedCardGridHandle> },
) => ReactElement;
