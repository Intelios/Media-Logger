import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "../../lib/utils_ui";
import type { CSSProperties, ReactNode } from "react";

interface SortableCollectionCardProps {
  id: number;
  children: ReactNode;
}

// Drag wrapper for a collection row under the Custom sort.
//
// As with SortableShelfItem, the dnd-kit transform MUST live on this wrapper
// and never on the row itself: the row's entrance (`deck-row-in`) animates
// transform, and while it runs an animation outranks an inline style, so it
// would swallow the drag transform outright.
export function SortableCollectionCard({ id, children }: SortableCollectionCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    position: "relative",
    zIndex: isDragging ? 30 : undefined,
  };

  // Naming the wrapper as the activator keeps keyboard drags to the row itself:
  // Enter on a button inside it presses that button instead of lifting the row.
  const attach = (node: HTMLDivElement | null) => {
    setNodeRef(node);
    setActivatorNodeRef(node);
  };

  return (
    <div
      ref={attach}
      style={style}
      {...attributes}
      {...listeners}
      className={cn(
        "deck-row-slot touch-none cursor-grab active:cursor-grabbing",
        // The row follows the pointer rather than sitting in a DragOverlay, so
        // it stays legible — just softened enough to read as "in hand".
        isDragging && "opacity-90"
      )}
    >
      {children}
    </div>
  );
}
