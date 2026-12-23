import { memo, useMemo } from "react";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { fanHand, type HandLayout } from "../../lib/collections/deck";
import type { CollectionItemView } from "../../lib/collections-logic";
import { coverFramingStyle, parseCoverFraming } from "../../lib/cover-framing";
import { cn } from "../../lib/utils_ui";

interface CollectionHandProps {
  items: readonly CollectionItemView[];
  /** Position of the picked title in `items`, or null at rest. */
  picked: number | null;
  layout: HandLayout;
  roomy: boolean;
  onPick: (id: number) => void;
}

/** Frames held in place of cards while a collection is still empty. */
const EMPTY_FRAMES = 5;

/**
 * The collection held as a hand of cards, tucked into the header's foot. A
 * picked title is pulled up out of the fan and the rest dim behind it. Every
 * card is also in the grid below, so the hand stays out of the tab order and
 * the accessibility tree.
 */
export const CollectionHand = memo(function CollectionHand({ items, picked, layout, roomy, onPick }: CollectionHandProps) {
  const { bindTooltip } = useHoverTooltip();
  const empty = items.length === 0;
  const cards = useMemo(
    () => fanHand(empty ? EMPTY_FRAMES : items.length, picked, layout, roomy),
    [empty, items.length, picked, layout, roomy],
  );
  // Too narrow to fan: the name and controls matter more.
  if (layout.width < layout.cardWidth * 1.6) return null;

  const size = { width: layout.cardWidth, height: layout.cardHeight };
  return (
    <div aria-hidden className="deck-hand" style={{ left: layout.left, width: layout.width }}>
      {cards.map((card, slot) => {
        const placed = {
          ...size,
          transform: `translate(${card.x}px, ${card.y}px) rotate(${card.rotate}deg)`,
          zIndex: card.picked ? cards.length + 1 : slot,
          animationDelay: `${slot * 22}ms`,
        };
        if (empty) return <span key={`frame-${slot}`} className="deck-hand-card is-frame" style={placed} />;
        const entry = items[card.index];
        return (
          <button
            key={entry.id}
            type="button"
            tabIndex={-1}
            onClick={() => onPick(entry.id)}
            className={cn("deck-hand-card", card.picked && "is-picked", picked !== null && !card.picked && "is-dimmed")}
            style={placed}
            {...bindTooltip(entry.name)}
          >
            <CoverImage
              path={entry.image_url}
              alt=""
              sizes={`${layout.cardWidth}px`}
              containerClassName="h-full w-full"
              imageClassName="h-full w-full object-cover"
              imageStyle={coverFramingStyle(parseCoverFraming(entry.cover_framing))}
            />
          </button>
        );
      })}
    </div>
  );
});
