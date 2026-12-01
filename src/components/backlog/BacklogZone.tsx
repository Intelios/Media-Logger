import type { ReactNode } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy } from "@dnd-kit/sortable";
import { cn } from "../../lib/utils_ui";
import type { BacklogItem } from "../../lib/db";

interface BacklogZoneProps {
  /** Droppable id for cross-section drags. */
  containerId: string;
  items: BacklogItem[];
  /** False for sections that reject cross-section drops (Coming). */
  dropTarget?: boolean;
  /** True while any item is being dragged. */
  isDragging: boolean;
  /** Page-tracked drag hover. It lights the zone even when the pointer is over
   *  one of its covers rather than the bare container. */
  overOverride?: boolean;
  className?: string;
  /** Lays out the covers. Receives `over` so an empty state can light up. */
  children: (over: boolean) => ReactNode;
}

// One Backlog section as a drop target and sortable list.
//
// During a drag the hovered zone gets a ring and every other zone, the source
// included, fades back, so it is always clear where a release would land.
export function BacklogZone({
  containerId,
  items,
  dropTarget = true,
  isDragging,
  overOverride = false,
  className,
  children,
}: BacklogZoneProps) {
  const { setNodeRef, isOver } = useDroppable({ id: containerId, disabled: !dropTarget });
  const over = (isOver || overOverride) && dropTarget;

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "backlog-zone",
        isDragging && dropTarget && "backlog-zone-valid",
        isDragging && !over && "backlog-zone-receded",
        over && "backlog-zone-over",
        className
      )}
    >
      <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
        {children(over)}
      </SortableContext>
    </div>
  );
}
