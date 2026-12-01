import { memo } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { ChevronRight, Trash2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import type { Collection, CollectionDeckCover } from "../../lib/collections-logic";
import { formatDate } from "../../lib/dates";

interface CollectionDeckRowProps {
  collection: Collection;
  index: number;
  onOpen: (collection: Collection) => void;
  onDelete: (event: MouseEvent, collection: Collection) => void;
}

/** Width of one deck cover; the overlap between covers flexes to fit. */
const DECK_COVER = 80;

interface Ribbon {
  start: number;
  end: number;
  name: string | null;
  color: string | null;
}

// Neighbouring covers sharing an era, in deck order.
function ribbonRuns(deck: readonly CollectionDeckCover[]): Ribbon[] {
  const runs: Ribbon[] = [];
  deck.forEach((cover, index) => {
    const last = runs[runs.length - 1];
    if (last && last.name === cover.era_name && last.color === cover.era_color) last.end = index;
    else runs.push({ start: index, end: index, name: cover.era_name, color: cover.era_color });
  });
  return runs;
}

/**
 * One collection on the index: its name and description beside a deck of its
 * covers in order, overlapping however much they need to fit the row, over a
 * ribbon in its era colours — or its date span when it has no eras.
 */
export const CollectionDeckRow = memo(function CollectionDeckRow({
  collection,
  index,
  onOpen,
  onDelete,
}: CollectionDeckRowProps) {
  const { bindTooltip } = useHoverTooltip();
  const deck = collection.deck ?? [];
  const count = collection.item_count ?? 0;
  const runs = ribbonRuns(deck);
  const hasEras = deck.some((cover) => cover.era_color);

  // Each era is named once, under the first stretch of it.
  const named = new Set<string>();
  const labels = hasEras
    ? runs.filter((run) => {
        if (!run.name || named.has(run.name)) return false;
        named.add(run.name);
        return true;
      })
    : [];

  // Cover i sits at i × --deck-step (index.css), which shrinks with the row so
  // the deck always fits: at most 60px apart, closer for a long collection.
  const deckStyle = { "--deck-n1": Math.max(1, deck.length - 1) } as CSSProperties;
  const at = (i: number) => `calc(${i} * var(--deck-step))`;

  const span =
    collection.first_date && collection.last_date
      ? collection.first_date === collection.last_date
        ? formatDate(collection.first_date)
        : `${formatDate(collection.first_date)} → ${formatDate(collection.last_date)}`
      : "";

  const open = () => onOpen(collection);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    }
  };
  const delay = Math.min(index, 8) * 70;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={onKeyDown}
      aria-label={`Open ${collection.name}`}
      className="reel-deck-row group"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="min-w-0">
        <h2 className="truncate text-lg font-bold leading-6 tracking-[-0.01em] text-white">{collection.name}</h2>
        {collection.description && (
          <p className="mt-1.5 line-clamp-2 text-[13px] leading-[19px] text-[#98989f]">{collection.description}</p>
        )}
        <p className="mt-2 text-xs text-[#8e8e93]">
          {count} {count === 1 ? "title" : "titles"}
        </p>
      </div>

      <div className="min-w-0">
        {deck.length === 0 ? (
          <div className="reel-deck-empty" style={{ height: DECK_COVER * 1.5 }} />
        ) : (
          <>
            <div className="reel-deck" style={deckStyle}>
              {deck.map((cover, i) => (
                <span
                  key={i}
                  className="reel-deck-cover"
                  style={{ left: at(i), zIndex: i + 1, animationDelay: `${delay + i * 16}ms` }}
                  {...bindTooltip(cover.name)}
                >
                  <CoverImage
                    path={cover.image_url}
                    alt=""
                    variant="small"
                    sizes="80px"
                    priority={index < 4 ? "auto" : "low"}
                    containerClassName="h-full w-full"
                    imageClassName="h-full w-full object-cover"
                  />
                </span>
              ))}
            </div>
            <div className="reel-deck-ribbon" style={deckStyle}>
              {runs.map((run, i) => (
                <span
                  key={i}
                  className="reel-deck-seg"
                  style={{
                    left: at(run.start),
                    width:
                      run.end === deck.length - 1
                        ? `calc(${run.end - run.start} * var(--deck-step) + ${DECK_COVER}px)`
                        : `calc(${run.end + 1 - run.start} * var(--deck-step) - 3px)`,
                    backgroundColor: run.color ?? undefined,
                  }}
                />
              ))}
            </div>
            <div className="reel-deck-labels" style={deckStyle}>
              {labels.map((run) => (
                <span
                  key={run.name}
                  className="absolute top-0 whitespace-nowrap"
                  style={{ left: at(run.start), color: run.color ?? undefined }}
                >
                  {run.name}
                </span>
              ))}
              {!hasEras && span && <span className="text-[#8e8e93]">{span}</span>}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={(event) => onDelete(event, collection)}
          className="flex h-8 w-8 items-center justify-center rounded-full text-gray-500 opacity-0 transition-all hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 group-hover:opacity-100"
          {...bindTooltip("Delete collection")}
        >
          <Trash2 size={15} />
          <span className="sr-only">Delete {collection.name}</span>
        </button>
        <ChevronRight aria-hidden size={18} strokeWidth={2.4} className="reel-deck-open" />
      </div>
    </div>
  );
});
