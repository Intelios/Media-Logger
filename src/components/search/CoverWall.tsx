import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { measureElement as measureVirtualElement, useVirtualizer } from "@tanstack/react-virtual";
import { useReducedMotion } from "framer-motion";
import { useCoverPalette } from "../../lib/cover-palette";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { FALLBACK_SHADOW } from "../../lib/poster-scrims";
import { useOptionalMainScrollContainer } from "../../lib/scroll-container";
import {
  groupYears,
  justifyRows,
  WALL_GAP,
  type WallGroup,
  type WallRow,
  type WallTile as WallTileModel,
} from "../../lib/search/wall";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { ScoreRing } from "../ScoreRing";

/** Type line and title under each cover. */
const CAPTION_HEIGHT = 48;
/** Space between rows, and between a row and its open panel. */
const ROW_GAP = 16;
const PANEL_ESTIMATE = 380;
/** Load the next page this many items before the end. */
const END_THRESHOLD = 3;

type WallItem =
  | { kind: "row"; key: string; row: WallRow }
  | { kind: "panel"; key: string; group: WallGroup; notchX: number };

interface CoverWallProps {
  groups: readonly WallGroup[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  renderPanel: (group: WallGroup, notchX: number) => ReactNode;
  onEndReached?: () => void;
  /** Height of the sticky bar over the wall, so a panel scrolled to is never under it. */
  stickyOffset: number;
  className?: string;
}

/**
 * Search's results as a wall of covers at their own shapes, in justified rows.
 * Opening a cover slides its panel in under that cover's row, pushing the rows
 * below down. Rows are virtualized over the main scroll container the same way
 * VirtualizedCardGrid's are (scroll margin from a ResizeObserver, measured
 * items, an end-reached signal re-armed by the last item's key); the rows here
 * vary in height and the panel is an item of its own, which a fixed-column
 * grid can't express.
 */
export function CoverWall({
  groups,
  selectedKey,
  onSelect,
  renderPanel,
  onEndReached,
  stickyOffset,
  className,
}: CoverWallProps) {
  const mainScroll = useOptionalMainScrollContainer();
  const reducedMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrollMargin, setScrollMargin] = useState(0);
  const lastEndSignature = useRef<string | null>(null);

  const getScrollElement = useCallback(() => mainScroll?.scrollRef.current ?? null, [mainScroll]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const scrollElement = getScrollElement();
    const update = () => {
      const nextWidth = root.clientWidth;
      setWidth((current) => (Math.abs(current - nextWidth) < 0.5 ? current : nextWidth));
      if (!scrollElement) return;
      const margin =
        root.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop;
      setScrollMargin((current) => (Math.abs(current - margin) < 0.5 ? current : margin));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    if (scrollElement) observer.observe(scrollElement);
    if (root.parentElement) observer.observe(root.parentElement);
    return () => observer.disconnect();
  }, [getScrollElement]);

  const rows = useMemo(() => justifyRows(groups, width), [groups, width]);

  const items = useMemo<WallItem[]>(() => {
    const list: WallItem[] = [];
    for (const row of rows) {
      list.push({ kind: "row", key: `row:${row.key}`, row });
      const index = row.tiles.findIndex((tile) => tile.group.key === selectedKey);
      if (index >= 0) {
        let x = 0;
        for (let i = 0; i < index; i += 1) x += row.tiles[i].width + WALL_GAP;
        const tile = row.tiles[index];
        list.push({ kind: "panel", key: `panel:${tile.group.key}`, group: tile.group, notchX: x + tile.width / 2 });
      }
    }
    return list;
  }, [rows, selectedKey]);

  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: items.length,
    getScrollElement,
    estimateSize: (index) => {
      const item = items[index];
      return item?.kind === "row" ? item.row.height + CAPTION_HEIGHT : PANEL_ESTIMATE;
    },
    measureElement: (element, entry, instance) => measureVirtualElement(element, entry, instance),
    getItemKey: (index) => items[index]?.key ?? index,
    gap: ROW_GAP,
    overscan: 3,
    scrollMargin,
    enabled: width > 0,
  });

  // Bring a newly opened panel (and the row above it) into view, nudging as
  // little as possible: nothing moves when both are already on screen.
  useEffect(() => {
    if (!selectedKey) return;
    const frame = window.requestAnimationFrame(() => {
      const scrollElement = getScrollElement();
      const panelIndex = items.findIndex((item) => item.kind === "panel");
      if (!scrollElement || panelIndex < 1) return;
      const rowItem = virtualizer.measurementsCache[panelIndex - 1];
      const panelItem = virtualizer.measurementsCache[panelIndex];
      if (!rowItem || !panelItem) return;
      const viewTop = scrollElement.scrollTop + stickyOffset;
      const viewBottom = scrollElement.scrollTop + scrollElement.clientHeight;
      if (rowItem.start >= viewTop && panelItem.end <= viewBottom) return;
      const fits = panelItem.end - rowItem.start <= viewBottom - viewTop;
      const top = fits && rowItem.start >= viewTop
        ? panelItem.end - scrollElement.clientHeight + 24
        : rowItem.start - stickyOffset;
      scrollElement.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? "auto" : "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
    // Only a change of selection scrolls; re-measuring rows must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const virtualItems = virtualizer.getVirtualItems();
  const lastIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;
  const endSignature = groups.length > 0 ? `${groups.length}:${groups[groups.length - 1].key}` : "empty";

  useEffect(() => {
    if (!onEndReached || lastIndex < 0 || groups.length === 0) return;
    if (lastIndex >= items.length - 1 - END_THRESHOLD) {
      if (lastEndSignature.current === endSignature) return;
      lastEndSignature.current = endSignature;
      onEndReached();
    } else if (lastEndSignature.current === endSignature) {
      lastEndSignature.current = null;
    }
  }, [endSignature, groups.length, items.length, lastIndex, onEndReached]);

  return (
    <div
      ref={rootRef}
      role="list"
      aria-label="Search results"
      className={cn("relative w-full", className)}
      style={{ height: width > 0 ? virtualizer.getTotalSize() : undefined }}
    >
      {virtualItems.map((virtualItem) => {
        const item = items[virtualItem.index];
        if (!item) return null;
        return (
          <div
            key={virtualItem.key}
            ref={virtualizer.measureElement}
            data-index={virtualItem.index}
            className="absolute left-0 top-0 w-full"
            style={{ transform: `translateY(${virtualItem.start - scrollMargin}px)` }}
          >
            {item.kind === "row" ? (
              <div className="sr-row">
                {item.row.tiles.map((tile) => (
                  <WallTile
                    key={tile.group.key}
                    tile={tile}
                    height={item.row.height}
                    selected={tile.group.key === selectedKey}
                    onSelect={onSelect}
                  />
                ))}
              </div>
            ) : (
              renderPanel(item.group, item.notchX)
            )}
          </div>
        );
      })}
    </div>
  );
}

interface WallTileProps {
  tile: WallTileModel;
  height: number;
  selected: boolean;
  onSelect: (key: string | null) => void;
}

const WallTile = memo(function WallTile({ tile, height, selected, onSelect }: WallTileProps) {
  const { group, width } = tile;
  const lead = group.lead;
  const palette = useCoverPalette(lead.image_url);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const single = group.logs.length === 1 ? group.logs[0] : null;
  const score = single?.review_score ?? null;
  const perfect = score === 10;
  const TypeIcon = getEntryTypeIcon(lead.entry_type);
  const typeHex = getTypeAccentHex(lead.entry_type);
  const years = groupYears(group);
  const meta = [lead.entry_type, years.join(", ")].filter(Boolean).join(" · ");

  return (
    <div role="listitem" className="sr-tile-slot" style={{ width }}>
      <button
        type="button"
        aria-expanded={selected}
        aria-label={lead.name}
        onClick={() => onSelect(selected ? null : group.key)}
        className={cn("sr-tile", selected && "is-selected", perfect && "is-perfect")}
      >
        <span className="sr-tile-art" style={{ height, backgroundColor: shadow }}>
          {lead.image_url ? (
            <CoverImage
              path={lead.image_url}
              variant="card"
              sizes={`${Math.ceil(width)}px`}
              alt=""
              containerClassName="absolute inset-0"
              imageClassName="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center" style={{ color: typeHex }}>
              <TypeIcon size={Math.min(40, height * 0.24)} strokeWidth={1.75} />
            </span>
          )}
          {score != null && (
            <ScoreRing score={score} shadow={shadow} className="absolute right-2.5 top-2.5 h-[34px] w-[34px]" textClassName="text-[12.5px]" />
          )}
          {group.logs.length > 1 && <span className="sr-tile-logs">{group.logs.length} logs</span>}
        </span>
        <span className="sr-tile-meta">
          <TypeIcon size={12} strokeWidth={2.3} style={{ color: typeHex }} aria-hidden="true" />
          <span className="truncate">{meta}</span>
        </span>
        <span className="sr-tile-title">{lead.name}</span>
      </button>
    </div>
  );
});
