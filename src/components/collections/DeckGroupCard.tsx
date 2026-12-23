import { memo, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { displayEmWidth, readableInk, type DeckGroup } from "../../lib/collections/deck";
import { cn } from "../../lib/utils_ui";

interface DeckGroupCardProps {
  group: DeckGroup;
  folded: boolean;
  horizontal: boolean;
  /** Eras and years show their average; a score group already is one. */
  showAverage: boolean;
  sizes: string;
  onToggle: (key: string) => void;
}

/** Past this many titles the bars would be slivers, so they are left off. */
const MAX_BARS = 48;

/**
 * The divider in front of a group of cards: its name set large, how many
 * titles it holds and how they scored, over its best cover printed in the
 * group's colour. Clicking it folds the group's cards away behind it.
 */
export const DeckGroupCard = memo(function DeckGroupCard({
  group,
  folded,
  horizontal,
  showAverage,
  sizes,
  onToggle,
}: DeckGroupCardProps) {
  const count = group.items.length;
  // One line as large as it fits; a long era name wraps at a set size instead.
  const lineFit = 70 / Math.max(0.5, displayEmWidth(group.label));
  const wraps = lineFit < 11;
  const largest = horizontal ? 20 : 36;
  const style = {
    "--group": group.color ?? "var(--color-primary)",
    "--group-ink": group.color ? readableInk(group.color) : "color-mix(in srgb, var(--color-primary) 40%, #ffffff)",
    "--group-name": `${wraps ? (horizontal ? 8 : 11) : Math.min(largest, lineFit).toFixed(2)}cqw`,
  } as CSSProperties;

  return (
    <button
      type="button"
      aria-expanded={!folded}
      aria-label={`${group.label || "Unnamed era"}, ${count} ${count === 1 ? "title" : "titles"}`}
      onClick={() => onToggle(group.key)}
      className={cn("deck-group", folded && "is-folded")}
      style={style}
    >
      {group.cover && (
        <CoverImage
          path={group.cover}
          alt=""
          sizes={sizes}
          showSkeleton={false}
          containerClassName="deck-group-art"
          imageClassName="h-full w-full object-cover"
        />
      )}
      <span aria-hidden className="deck-group-shade" />
      <span className="deck-group-head">
        <span className={cn("deck-group-name", wraps && "is-long")}>{group.label}</span>
        <ChevronDown aria-hidden size={18} strokeWidth={2.4} className="deck-group-chevron" />
      </span>
      <span className="deck-group-facts">
        <strong>
          {count} {count === 1 ? "title" : "titles"}
          {showAverage && group.average !== null && `, ${group.average.toFixed(1)} avg`}
        </strong>
        {group.dates && <span>{group.dates}</span>}
      </span>
      {showAverage && count <= MAX_BARS && (
        <span aria-hidden className="deck-group-bars" style={{ gap: count > 16 ? 2 : 4 }}>
          {group.items.map((item) => (
            <span
              key={item.id}
              className={item.review_score === null ? "is-unscored" : undefined}
              style={item.review_score === null ? undefined : { height: `${item.review_score * 10}%` }}
            />
          ))}
        </span>
      )}
    </button>
  );
});
