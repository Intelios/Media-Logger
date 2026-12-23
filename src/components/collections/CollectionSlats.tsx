import { memo, type CSSProperties, type MouseEvent } from "react";
import { ChevronRight, Trash2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { displayEmWidth, readableInk } from "../../lib/collections/deck";
import type { Collection, CollectionDeckCover } from "../../lib/collections-logic";
import { formatCardRating } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";

interface CollectionSlatsProps {
  collection: Collection;
  index: number;
  /** Opens the collection, on one of its titles when a cover was clicked. */
  onOpen: (collection: Collection, mediaId: number | null) => void;
  onDelete: (event: MouseEvent, collection: Collection) => void;
}

/** The cover shown open at rest: the best-rated, and of those the latest. */
function featuredIndex(deck: readonly CollectionDeckCover[]): number {
  let best = 0;
  deck.forEach((cover, index) => {
    if ((cover.review_score ?? -1) >= (deck[best].review_score ?? -1)) best = index;
  });
  return best;
}

/**
 * One collection on the index: its covers stood side by side like a shelf of
 * cards, each opening to its full width under the pointer, with a small
 * divider card in front of each era.
 */
export const CollectionSlats = memo(function CollectionSlats({ collection, index, onOpen, onDelete }: CollectionSlatsProps) {
  const { bindTooltip } = useHoverTooltip();
  const deck = collection.deck ?? [];
  const count = collection.item_count ?? 0;
  const featured = featuredIndex(deck);
  const beyond = count - deck.length;
  const eraCounts = new Map<string, number>();
  for (const { era_name: era } of deck) if (era) eraCounts.set(era, (eraCounts.get(era) ?? 0) + 1);
  const placed = new Set<string>();

  return (
    <section className="deck-row group/row" style={{ animationDelay: `${Math.min(index, 8) * 70}ms` }}>
      <div className="deck-row-info">
        <h2 className="deck-row-name">{collection.name}</h2>
        <p className="text-[14.5px] font-semibold text-white">
          {count} {count === 1 ? "title" : "titles"}
          {typeof collection.average_score === "number" && `, ${collection.average_score.toFixed(1)} average`}
        </p>
        {collection.description && (
          <p className="line-clamp-4 text-[13.5px] leading-5 text-[#a5a5ae]">{collection.description}</p>
        )}
        <div className="mt-auto flex items-center gap-1.5 pt-1">
          <button type="button" onClick={() => onOpen(collection, null)} className="deck-pill pr-2.5">
            Open
            <span className="sr-only">{collection.name}</span>
            <ChevronRight aria-hidden size={15} strokeWidth={2.4} />
          </button>
          <button
            type="button"
            onClick={(event) => onDelete(event, collection)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-gray-500 opacity-0 transition-all hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 group-hover/row:opacity-100"
            {...bindTooltip("Delete collection")}
          >
            <Trash2 size={15} />
            <span className="sr-only">Delete {collection.name}</span>
          </button>
        </div>
      </div>

      {deck.length === 0 ? (
        <button type="button" onClick={() => onOpen(collection, null)} className="deck-slats-empty">
          {count === 0 ? "No titles yet" : "No covers yet"}
        </button>
      ) : (
        <div className="deck-slats" style={{ "--slat-open": Math.max(4, deck.length * 0.6).toFixed(1) } as CSSProperties}>
          {deck.map((cover, i) => {
            const era = cover.era_name;
            const divides = era !== null && cover.era_color !== null && !placed.has(era);
            if (era !== null) placed.add(era);
            const color = cover.era_color ?? "#888888";
            return [
              divides && (
                <span
                  key={`era-${era}`}
                  className="deck-spine"
                  style={{ "--group": color, "--group-ink": readableInk(color) } as CSSProperties}
                >
                  {/* A short name ("2.0") stands upright; a longer one runs down the card. */}
                  <span className={cn("deck-spine-name", displayEmWidth(era) > 1.8 && "is-turned")}>{era}</span>
                  <span className="deck-spine-count">{eraCounts.get(era)}</span>
                </span>
              ),
              <button
                key={cover.media_id}
                type="button"
                onClick={() => onOpen(collection, cover.media_id)}
                aria-label={`Open ${collection.name} on ${cover.name}`}
                className={cn("deck-slat", i === featured && "is-open")}
              >
                <CoverImage
                  path={cover.image_url}
                  alt=""
                  sizes="700px"
                  priority={index < 3 ? "auto" : "low"}
                  containerClassName="h-full w-full"
                  imageClassName="h-full w-full object-cover"
                />
                <span aria-hidden className="deck-slat-caption">
                  <span className="truncate">{cover.name}</span>
                  {typeof cover.review_score === "number" && <span>{formatCardRating(cover.review_score)}</span>}
                </span>
              </button>,
            ];
          })}
          {beyond > 0 && (
            <span className="deck-spine is-more" {...bindTooltip(`${beyond} more ${beyond === 1 ? "title" : "titles"}`)}>
              +{beyond}
            </span>
          )}
        </div>
      )}
    </section>
  );
});
