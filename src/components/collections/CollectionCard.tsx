import { memo, useCallback } from "react";
import { Trash2 } from "lucide-react";
import { EraAssignMenu } from "../EraAssignMenu";
import { useHoverTooltip } from "../HoverTooltip";
import { MediaCard, type MediaAward } from "../MediaCard";
import type { CollectionItemView, Era } from "../../lib/collections-logic";
import type { MediaEntry } from "../../lib/db";

/** Callbacks shared by every card; stable, so picking one redraws only two. */
export interface CollectionCardActions {
  onPick: (id: number) => void;
  onEdit: (entry: MediaEntry) => void;
  onDelete: (id: number) => void;
  onRemove: (entry: CollectionItemView) => void;
  onAssignEra: (entryId: number, eraId: number | null) => void;
}

interface CollectionCardProps extends CollectionCardActions {
  entry: CollectionItemView;
  /** Shortened name for the plate; undefined keeps the full one. */
  title?: string;
  color: string | null;
  horizontal: boolean;
  sizes: string;
  selected: boolean;
  eager: boolean;
  eras: Era[];
  awards?: MediaAward[];
}

/** One title in a collection: the media card's nameplate face, plus the
 *  collection's own controls (remove, era). */
export const CollectionCard = memo(function CollectionCard({
  entry,
  title,
  color,
  horizontal,
  sizes,
  selected,
  eager,
  eras,
  awards,
  onPick,
  onEdit,
  onDelete,
  onRemove,
  onAssignEra,
}: CollectionCardProps) {
  const { bindTooltip } = useHoverTooltip();
  const pick = useCallback(() => onPick(entry.id), [entry.id, onPick]);

  return (
    <MediaCard
      entry={entry}
      awards={awards}
      imagePriority={eager ? "high" : "auto"}
      onEdit={onEdit}
      onDelete={onDelete}
      plate={{ title, color, horizontal, sizes, selected, onSelect: pick }}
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
