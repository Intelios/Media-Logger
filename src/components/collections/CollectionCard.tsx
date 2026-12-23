import { memo, useCallback, useMemo } from "react";
import { Trash2 } from "lucide-react";
import { EraAssignMenu } from "../EraAssignMenu";
import { useHoverTooltip } from "../HoverTooltip";
import { MediaCard, type MediaAward } from "../MediaCard";
import type { CollectionItemView, Era } from "../../lib/collections-logic";
import { cardTint } from "../../lib/collections/deck";
import type { MediaEntry } from "../../lib/db";

/** Callbacks shared by every card; stable, so picking one redraws only two. */
export interface CollectionCardActions {
  onPick: (id: number) => void;
  onEdit: (entry: MediaEntry) => void;
  onDelete: (id: number) => void;
  onDuplicate: (entry: MediaEntry) => void;
  onNavigateToParent: (parentEntryId: number) => void;
  onRemove: (entry: CollectionItemView) => void;
  onAssignEra: (entryId: number, eraId: number | null) => void;
}

interface CollectionCardProps extends CollectionCardActions {
  entry: CollectionItemView;
  color: string | null;
  horizontal: boolean;
  sizes: string;
  selected: boolean;
  eager: boolean;
  eras: Era[];
  awards?: MediaAward[];
  /** Names with a profile page, so the card can link them. */
  profileKeys: Set<string>;
}

/** One title in a collection: the same card the library shows, with all of its
 *  details, plus the collection's era colour and controls (remove, era). */
export const CollectionCard = memo(function CollectionCard({
  entry,
  color,
  horizontal,
  sizes,
  selected,
  eager,
  eras,
  awards,
  profileKeys,
  onPick,
  onEdit,
  onDelete,
  onDuplicate,
  onNavigateToParent,
  onRemove,
  onAssignEra,
}: CollectionCardProps) {
  const { bindTooltip } = useHoverTooltip();
  const tint = useMemo(() => (color ? cardTint(color) : null), [color]);
  const select = useCallback(() => onPick(entry.id), [entry.id, onPick]);

  return (
    <MediaCard
      entry={entry}
      awards={awards}
      imagePriority={eager ? "high" : "auto"}
      onEdit={onEdit}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      onNavigateToParent={onNavigateToParent}
      profileKeys={profileKeys}
      pick={{ selected, onSelect: select, tint, horizontal, sizes }}
      topLeftActions={
        <>
          <button
            type="button"
            onClick={() => onRemove(entry)}
            {...bindTooltip("Remove from collection")}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white/85 opacity-0 shadow-sm transition-all hover:border-rose-400/40 hover:bg-rose-500/40 hover:text-rose-100 focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Trash2 size={13} />
            <span className="sr-only">Remove from collection</span>
          </button>
          {eras.length > 0 && (
            <EraAssignMenu eras={eras} currentEraId={entry.era_id} onAssign={(eraId) => onAssignEra(entry.id, eraId)} />
          )}
        </>
      }
    />
  );
});
