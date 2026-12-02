import { useState, useEffect, useMemo, useRef, forwardRef } from "react";
import { createPortal } from "react-dom";
import { GripVertical } from "lucide-react";
import { DndContext, DragOverlay, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { CoverImage } from "./CoverImage";
import { useHoverTooltip, TooltipTitle, TooltipDetail } from "./HoverTooltip";
import { IndexTabPanel } from "./IndexTabPanel";
import { cn } from "../lib/utils_ui";

// Generic item type - works with MediaEntry, AwardCategory, or any object with id and name.
// Covers and era fields are optional: items with an imageUrl show art in the row and the
// order rail; items without one fall back to the placeholder cover / neutral rail swatch.
export interface ReorderItem {
  id: number;
  name: string;
  subtitle?: string;
  imageUrl?: string | null;
  eraColor?: string | null;
  eraName?: string | null;
}

interface ReorderModalProps<T extends ReorderItem> {
  isOpen: boolean;
  onClose: () => void;
  items: T[];
  onSave: (newOrder: T[]) => void;
  /** The job, shown on the index tab. */
  tab?: string;
  /** What is being reordered (a collection's name), shown as the panel's title. */
  title?: string;
  /** Set false to hide the left order rail (e.g. very short lists). Defaults to true. */
  renderRail?: boolean;
}

// Neutral bar colour for items with no era (and for Awards' text-only entries).
const UNGROUPED_COLOR = "rgba(255,255,255,0.18)";

// How the position number changes as it renumbers live during a drag.
function PositionBadge({ index, moved }: { index: number; moved: boolean }) {
  return (
    <span
      className={cn(
        "w-7 shrink-0 text-right text-[12.5px] font-semibold tabular-nums transition-colors",
        moved ? "text-primary" : "text-white/35"
      )}
    >
      {index + 1}
    </span>
  );
}

// Sub-component for an individual sortable row in the right-hand list.
// Pure visual row — no dnd hooks. Rendered by both the live sortable row and the
// DragOverlay clone, so a drag never re-measures or re-renders the moving element.
function RowContent({ item, index, moved }: { item: ReorderItem; index: number; moved: boolean }) {
  return (
    <>
      <PositionBadge index={index} moved={moved} />

      <CoverImage
        path={item.imageUrl}
        variant="small"
        priority="low"
        containerClassName="h-[45px] w-[30px] shrink-0 overflow-hidden rounded-[7px] bg-white/5 shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
        imageClassName="h-full w-full object-cover"
      />

      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-white">{item.name}</p>
        {item.subtitle && <p className="truncate text-[12.5px] text-white/45">{item.subtitle}</p>}
      </div>

      {item.eraName && (
        <span
          className="hidden shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium sm:inline-flex"
          style={{
            color: item.eraColor ?? undefined,
            borderColor: `color-mix(in srgb, ${item.eraColor ?? "#888"} 40%, transparent)`,
            backgroundColor: `color-mix(in srgb, ${item.eraColor ?? "#888"} 12%, transparent)`,
          }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.eraColor ?? "#888" }} />
          {item.eraName}
        </span>
      )}
    </>
  );
}

// A floating clone that follows the cursor during a drag (rendered inside DragOverlay).
// Pointer-events disabled so it never becomes the drop target itself.
function RowOverlay({ item, index }: { item: ReorderItem; index: number }) {
  return (
    <div
      className="pointer-events-none flex w-full scale-[1.02] items-center gap-3 rounded-[14px] bg-[#26262a] py-2 pl-2 pr-3"
      style={{
        boxShadow:
          "inset 0 0 0 1.5px color-mix(in srgb, var(--color-primary) 60%, transparent), 0 24px 48px -18px rgba(0, 0, 0, 0.85)",
      }}
    >
      <RowContent item={item} index={index} moved />
      <GripVertical size={17} className="shrink-0 text-primary" />
    </div>
  );
}

const SortableRow = forwardRef<HTMLDivElement, { item: ReorderItem; index: number; moved: boolean }>(function SortableRow({ item, index, moved }, forwardedRef) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });

  // Both the modal's jump-to-item refs and dnd-kit's setNodeRef need the same node.
  const setRefs = (node: HTMLDivElement | null) => {
    setNodeRef(node);
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : 1,
    position: 'relative' as const,
  };

  // The whole row is the handle: it has nothing else to click.
  return (
    <div
      ref={setRefs}
      style={style}
      {...attributes}
      {...listeners}
      aria-label={`${index + 1}. ${item.name}`}
      className={cn(
        "ix-row group w-full cursor-grab touch-none py-2 pl-2 pr-3 active:cursor-grabbing",
        // While the overlay carries the visual, the live row becomes an inert
        // placeholder that only marks the landing slot — never scales or re-measures.
        isDragging && "is-draft opacity-60"
      )}
    >
      <RowContent item={item} index={index} moved={moved} />

      <GripVertical size={17} className="shrink-0 text-white/30 transition-colors group-hover:text-white/70" />
    </div>
  );
});

// The left "order rail" — a compact filmstrip of miniature covers, one per item,
// compressing as the list grows so the full order is visible at a glance with no
// scrolling. Each thumb carries an era-tinted edge. Click to jump the main list to
// that item; during a drag the hovered thumb glows to show the landing slot.
function OrderRail({
  items,
  overId,
  onJump,
}: {
  items: ReorderItem[];
  overId: number | null;
  onJump: (id: number) => void;
}) {
  const { bindTooltip } = useHoverTooltip();

  return (
    <div className="flex w-14 shrink-0 flex-col overflow-hidden py-1 pl-5 pr-1 md:w-16">
      <div className="flex min-h-0 flex-1 flex-col gap-1">
        {items.map((item, index) => {
          const isOver = overId === item.id;
          const era = item.eraColor;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onJump(item.id)}
              {...bindTooltip(
                <>
                  <TooltipTitle>{`${index + 1}. ${item.name}`}</TooltipTitle>
                  {item.eraName && <TooltipDetail>{item.eraName}</TooltipDetail>}
                </>,
                {
                  variant: "card",
                  width: "content",
                  side: "right",
                  tier: "inspect",
                  group: "reorder-rail",
                  className: "whitespace-nowrap",
                }
              )}
              className={cn(
                "relative min-h-[8px] w-full flex-1 overflow-hidden rounded-[5px] transition-[opacity,transform] duration-150",
                isOver ? "scale-[1.06] ring-2 ring-primary" : "opacity-55 hover:scale-[1.06] hover:opacity-100"
              )}
              style={{
                boxShadow: isOver
                  ? "0 0 10px color-mix(in srgb, var(--color-primary) 70%, transparent)"
                  : undefined,
              }}
              aria-label={`Go to ${item.name}`}
            >
              {item.imageUrl ? (
                <CoverImage
                  path={item.imageUrl}
                  variant="small"
                  priority="low"
                  containerClassName="absolute inset-0 h-full w-full"
                  imageClassName="h-full w-full object-cover"
                />
              ) : (
                <span
                  className="absolute inset-0"
                  style={{ backgroundColor: era ?? UNGROUPED_COLOR }}
                />
              )}
              {/* Era tint along the leading edge so bands still read on the filmstrip. */}
              {era && (
                <span
                  className="absolute inset-y-0 left-0 w-[3px]"
                  style={{ backgroundColor: era }}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReorderModal<T extends ReorderItem>({
  isOpen,
  onClose,
  items,
  onSave,
  tab = "Reorder",
  title,
  renderRail = true,
}: ReorderModalProps<T>) {
  const [orderedItems, setOrderedItems] = useState<T[]>([]);
  const [overId, setOverId] = useState<number | null>(null);
  // The item currently being dragged — rendered into the DragOverlay as a floating
  // clone so the live row can stay an inert placeholder (Backlog pattern).
  const [activeId, setActiveId] = useState<number | null>(null);
  // Snapshot of the order when the modal opened, so the footer can report how
  // many items moved and rows/rail can highlight what changed. Position is
  // derived (index + 1), never stored.
  const originalIndex = useMemo(() => new Map<number, number>(), []);
  const modalRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<number, HTMLDivElement>());
  const backdropPressRef = useRef(false);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (isOpen) {
      setOrderedItems(items);
      originalIndex.clear();
      items.forEach((item, index) => originalIndex.set(item.id, index));
      rowRefs.current.clear();
      setOverId(null);
      setActiveId(null);
    }
    // originalIndex is a stable ref-map; only re-seed when the open flag or items change.
  }, [isOpen, items, originalIndex]);

  const sensors = useSensors(
    // A small movement threshold before a drag starts keeps a plain click on the
    // grip from twitching the row.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const movedCount = useMemo(
    () => orderedItems.reduce((count, item, index) => count + (originalIndex.get(item.id) !== index ? 1 : 0), 0),
    [orderedItems, originalIndex]
  );

  const activeItem = useMemo(
    () => (activeId === null ? null : orderedItems.find(i => i.id === activeId) ?? null),
    [activeId, orderedItems]
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as number);
    setOverId(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const over = event.over;
    setOverId(over ? (over.id as number) : null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    setOverId(null);
    if (over && active.id !== over.id) {
      setOrderedItems((items) => {
        const oldIndex = items.findIndex(i => i.id === active.id);
        const newIndex = items.findIndex(i => i.id === over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setOverId(null);
  };

  const jumpTo = (id: number) => {
    rowRefs.current.get(id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  if (!isOpen) return null;

  const activeIndex = activeItem ? orderedItems.indexOf(activeItem) : 0;

  // Portalled to <body> so a parent's `space-y-*` margin can't offset the
  // fixed overlay — see the note in EntryForm.
  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onPointerDown={(e) => {
        backdropPressRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Only a click that also started on the backdrop closes: a drag
        // released outside the panel must not throw the new order away.
        if (e.target === e.currentTarget && backdropPressRef.current) onClose();
        backdropPressRef.current = false;
      }}
    >
      <IndexTabPanel
        ref={modalRef}
        tab={tab}
        title={title}
        onClose={onClose}
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-3xl"
        panelClassName="flex max-h-[86vh] flex-col"
      >
        {/* Body: order rail + sortable list */}
        <div className="mt-4 flex min-h-0 flex-1">
          {renderRail && orderedItems.length > 1 && (
            <OrderRail items={orderedItems} overId={overId} onJump={jumpTo} />
          )}

          <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-1">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={handleDragCancel}
            >
              <SortableContext items={orderedItems.map(i => i.id)} strategy={verticalListSortingStrategy}>
                <div className="flex flex-col gap-1.5">
                  {orderedItems.map((item, index) => (
                    <SortableRow
                      key={item.id}
                      ref={(el: HTMLDivElement | null) => { if (el) rowRefs.current.set(item.id, el); else rowRefs.current.delete(item.id); }}
                      item={item}
                      index={index}
                      moved={originalIndex.get(item.id) !== index}
                    />
                  ))}
                </div>
              </SortableContext>

              {/* Floating clone follows the cursor; the live rows stay measured & inert. */}
              <DragOverlay dropAnimation={null}>
                {activeItem ? <RowOverlay item={activeItem} index={activeIndex} /> : null}
              </DragOverlay>
            </DndContext>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 pb-5 pt-4">
          <span className="text-[12.5px] font-semibold tabular-nums text-primary">
            {movedCount > 0 ? `${movedCount} moved` : ""}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="bf-ghost">
              Cancel
            </button>
            <button type="button" onClick={() => onSave(orderedItems)} disabled={movedCount === 0} className="bf-submit">
              Save Order
            </button>
          </div>
        </div>
      </IndexTabPanel>
    </div>,
    document.body
  );
}
