import { memo, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { StatItem } from "../../../lib/stats-logic";
import { TooltipDetail, TooltipTitle, useHoverTooltip } from "../../HoverTooltip";
import { CATALOGUE_KINDS, KIND_LABELS, type CatalogueKind } from "./panels/CataloguePanel";
import { PanelEmptyState, PlateTile, TileHeading, useEntranceDelay, useFitCount } from "./plate-ui";

// Genres and catalogue are the occasional lists: neutral bars, so colour on
// the page stays with score, completions and multiple-log days.
const ROW_PX = 24;
const KIND_HEADING_PX = 26;

function RankedRow({
  item,
  widest,
  total,
  delay,
  onClick,
}: {
  item: StatItem;
  widest: number;
  total: number;
  /** Seconds before the bar grows, already counted against the tile's entrance. */
  delay: number;
  onClick?: () => void;
}) {
  const { bindTooltip } = useHoverTooltip();
  const prefersReducedMotion = useReducedMotion() ?? false;

  const tooltip: ReactNode = (
    <>
      <TooltipTitle>{item.name}</TooltipTitle>
      <TooltipDetail>
        {item.count} {item.count === 1 ? "entry" : "entries"}
        {total > 0 ? ` · ${Math.round((item.count / total) * 100)}% of selection` : ""}
        {item.avgScore !== undefined ? ` · avg ${item.avgScore.toFixed(1)}` : ""}
      </TooltipDetail>
    </>
  );

  const content = (
    <>
      <span className="truncate text-left text-[11.5px] text-gray-300 transition-colors group-hover:text-white">
        {item.name}
      </span>
      <span className="h-[5px] overflow-hidden rounded-full bg-white/[0.05]">
        <motion.span
          className="block h-full rounded-full bg-slate-200/45 transition-colors duration-150 group-hover:bg-slate-100/80"
          initial={prefersReducedMotion ? false : { width: "0%" }}
          animate={{ width: `${(item.count / Math.max(widest, 1)) * 100}%` }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 180, damping: 26, delay }
          }
        />
      </span>
      <span className="text-right text-[11.5px] font-bold tabular-nums text-gray-200">{item.count}</span>
    </>
  );

  const className =
    "group grid h-6 w-full shrink-0 grid-cols-[minmax(0,92px)_minmax(0,1fr)_26px] items-center gap-2 rounded-md";

  if (!onClick) {
    return (
      <div className={`${className} cursor-default`} {...bindTooltip(tooltip, { variant: "card", tier: "inspect", group: "stats-ranked" })}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={`${className} transition-colors hover:bg-white/[0.04]`}
      {...bindTooltip(tooltip, { variant: "card", tier: "inspect", group: "stats-ranked" })}
    >
      {content}
    </button>
  );
}

export const GenresTile = memo(function GenresTile({
  genres,
  genreCount,
  total,
  onGenreClick,
  onExpand,
}: {
  genres: StatItem[];
  /** True distinct count; `genres` is capped for display. */
  genreCount: number;
  total: number;
  onGenreClick: (genre: string) => void;
  onExpand: () => void;
}) {
  const [listRef, fit] = useFitCount<HTMLDivElement>(ROW_PX, 9);
  const entranceDelay = useEntranceDelay();
  const shown = genres.slice(0, fit);
  const detail = genreCount > shown.length ? `top ${shown.length} of ${genreCount}` : `${genreCount} in selection`;

  return (
    <PlateTile>
      <TileHeading title="Genres" detail={detail} onExpand={onExpand} expandLabel="Expand genres" />
      <div ref={listRef} className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
        {genres.length === 0 ? (
          <PanelEmptyState message="No genres in this selection." />
        ) : (
          shown.map((genre, index) => (
            <RankedRow
              key={genre.name}
              item={genre}
              widest={genres[0].count}
              total={total}
              delay={entranceDelay(Math.min(0.3 + index * 0.035, 0.7))}
              onClick={() => onGenreClick(genre.name)}
            />
          ))
        )}
      </div>
    </PlateTile>
  );
});

export const CatalogueTile = memo(function CatalogueTile({
  items,
  total,
  onExpand,
}: {
  items: Record<CatalogueKind, StatItem[]>;
  total: number;
  onExpand: () => void;
}) {
  const [listRef, fitPx] = useFitCount<HTMLDivElement>(1, 220);
  const entranceDelay = useEntranceDelay();
  const available = CATALOGUE_KINDS.filter((kind) => items[kind].length > 0);

  // Fill the tile kind by kind. No kind takes more than half the rows while
  // another is waiting, and a short list hands its leftover room to the next
  // kind instead of leaving the bottom of the tile empty.
  const totalRows = Math.floor(fitPx / ROW_PX);
  const sections: Array<{ kind: CatalogueKind; rows: number }> = [];
  let remainingPx = fitPx;
  available.forEach((kind, index) => {
    const roomRows = Math.floor((remainingPx - KIND_HEADING_PX) / ROW_PX);
    if (roomRows < 1) return;
    const cap = index < available.length - 1 ? Math.max(3, Math.floor(totalRows / 2)) : roomRows;
    const rows = Math.min(items[kind].length, roomRows, cap);
    sections.push({ kind, rows });
    remainingPx -= KIND_HEADING_PX + rows * ROW_PX;
  });

  return (
    <PlateTile>
      <TileHeading title="Catalogue" onExpand={onExpand} expandLabel="Expand catalogue" />
      <div ref={listRef} className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        {sections.length === 0 ? (
          <PanelEmptyState message="No platforms, franchises or credits in this selection." />
        ) : (
          sections.map(({ kind, rows }) => {
            const list = items[kind];
            return (
              <div key={kind} className="flex flex-col">
                <div className="flex items-end justify-between pb-1" style={{ height: KIND_HEADING_PX }}>
                  <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-gray-500">{KIND_LABELS[kind]}</span>
                  <span className="text-[10px] tabular-nums text-gray-600">{list.length}</span>
                </div>
                {list.slice(0, rows).map((item, index) => (
                  <RankedRow
                    key={item.name}
                    item={item}
                    widest={list[0].count}
                    total={total}
                    delay={entranceDelay(Math.min(0.3 + index * 0.035, 0.7))}
                  />
                ))}
              </div>
            );
          })
        )}
      </div>
    </PlateTile>
  );
});
