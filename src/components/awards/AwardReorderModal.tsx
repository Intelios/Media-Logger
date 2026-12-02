import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical, ChevronUp, ChevronDown, Layers } from "lucide-react";
import { DndContext, DragOverlay, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { useHoverTooltip } from "../HoverTooltip";
import { CoverImage } from "../CoverImage";
import { IndexTabPanel } from "../IndexTabPanel";
import { ENTRY_TYPES, getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";

// Awards reorder is two-level: sections (media types) move as blocks via the
// header arrows, and award rows drag within their own section. The saved order
// flattens back to award_categories.sort_order, so the year view can derive
// group order from the flat order with no extra schema.
export interface AwardReorderItem {
  id: number;
  name: string;
  subtitle?: string;
  imageUrl?: string | null;
}

export interface AwardReorderGroup {
  /** Media-type key ("Movie", "General", a custom tag). */
  key: string;
  items: AwardReorderItem[];
}

interface AwardReorderModalProps {
  isOpen: boolean;
  onClose: () => void;
  groups: AwardReorderGroup[];
  onSave: (groups: AwardReorderGroup[]) => void;
  /** What is being reordered ("2025 Awards"), shown as the panel's title. */
  title?: string;
}

/** The Awards gold, for sections that aren't a media type ("General"). */
const AWARD_GOLD = "#d6ab5c";

type Sensors = ReturnType<typeof useSensors>;

// Pure visual row shared by the live sortable row and the DragOverlay clone.
function RowContent({ item, index }: { item: AwardReorderItem; index: number }) {
  return (
    <>
      <span className="w-6 shrink-0 text-right text-[12.5px] font-semibold tabular-nums text-white/35">
        {index + 1}
      </span>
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
    </>
  );
}

function SortableRow({ item, index }: { item: AwardReorderItem; index: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : 1,
    position: 'relative' as const,
  };

  // The whole row is the handle: it has nothing else to click.
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      aria-label={`${index + 1}. ${item.name}`}
      className={cn(
        "ix-row group w-full cursor-grab touch-none py-2 pl-2 pr-3 active:cursor-grabbing",
        // While the overlay carries the visual, the live row only marks the landing slot.
        isDragging && "is-draft opacity-60"
      )}
    >
      <RowContent item={item} index={index} />
      <GripVertical size={17} className="shrink-0 text-white/30 transition-colors group-hover:text-white/70" />
    </div>
  );
}

// One media-type section: header (icon + name + count + move buttons) over a
// self-contained sortable list. Each section gets its own DndContext so a drag
// physically cannot cross into another group.
function GroupSection({
  group,
  index,
  groupCount,
  sensors,
  onMoveGroup,
  onItemsChange,
}: {
  group: AwardReorderGroup;
  index: number;
  groupCount: number;
  sensors: Sensors;
  onMoveGroup: (direction: -1 | 1) => void;
  onItemsChange: (items: AwardReorderItem[]) => void;
}) {
  const [activeId, setActiveId] = useState<number | null>(null);
  const { bindTooltip } = useHoverTooltip();
  const isType = ENTRY_TYPES.includes(group.key);
  const SectionIcon = isType ? getEntryTypeIcon(group.key) : Layers;
  const sectionColor = isType ? getTypeAccentHex(group.key) : AWARD_GOLD;
  const activeItem = activeId === null ? null : group.items.find(i => i.id === activeId) ?? null;

  const handleDragStart = (event: DragStartEvent) => setActiveId(event.active.id as number);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (!over || active.id === over.id) return;
    const oldIndex = group.items.findIndex(i => i.id === active.id);
    const newIndex = group.items.findIndex(i => i.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onItemsChange(arrayMove(group.items, oldIndex, newIndex));
  };

  return (
    <section>
      {/* The section moves as a block, by its arrows. */}
      <header className="flex items-center gap-2 pb-2 pl-1">
        <SectionIcon size={15} strokeWidth={2.2} className="shrink-0" style={{ color: sectionColor }} />
        <span className="text-[13.5px] font-semibold" style={{ color: sectionColor }}>{group.key}</span>
        <div className="ml-auto flex items-center">
          <button
            type="button"
            onClick={() => onMoveGroup(-1)}
            disabled={index === 0}
            {...bindTooltip("Move section up")}
            aria-label={`Move ${group.key} up`}
            className="ix-icon"
          >
            <ChevronUp size={15} />
          </button>
          <button
            type="button"
            onClick={() => onMoveGroup(1)}
            disabled={index === groupCount - 1}
            {...bindTooltip("Move section down")}
            aria-label={`Move ${group.key} down`}
            className="ix-icon"
          >
            <ChevronDown size={15} />
          </button>
        </div>
      </header>

      <div className="flex flex-col gap-1.5">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveId(null)}
        >
          <SortableContext items={group.items.map(i => i.id)} strategy={verticalListSortingStrategy}>
            {group.items.map((item, itemIndex) => (
              <SortableRow key={item.id} item={item} index={itemIndex} />
            ))}
          </SortableContext>
          <DragOverlay dropAnimation={null}>
            {activeItem ? (
              <div
                className="pointer-events-none flex w-full scale-[1.02] items-center gap-3 rounded-[14px] bg-[#26262a] py-2 pl-2 pr-3"
                style={{
                  boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${AWARD_GOLD} 60%, transparent), 0 24px 48px -18px rgba(0, 0, 0, 0.85)`,
                }}
              >
                <RowContent item={activeItem} index={group.items.indexOf(activeItem)} />
                <GripVertical size={17} className="shrink-0 text-[#d6ab5c]" />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>
    </section>
  );
}

export function AwardReorderModal({
  isOpen,
  onClose,
  groups,
  onSave,
  title,
}: AwardReorderModalProps) {
  const [orderedGroups, setOrderedGroups] = useState<AwardReorderGroup[]>([]);
  // Flat-position snapshot from when the modal opened — a moved group shifts
  // every item inside it, so flat index deltas capture both levels of change.
  const originalIndex = useMemo(() => new Map<number, number>(), []);
  const modalRef = useRef<HTMLDivElement>(null);
  const backdropPressRef = useRef(false);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (isOpen) {
      setOrderedGroups(groups);
      originalIndex.clear();
      groups.flatMap(g => g.items).forEach((item, index) => originalIndex.set(item.id, index));
    }
    // originalIndex is a stable ref-map; only re-seed when the open flag or groups change.
  }, [isOpen, groups, originalIndex]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const flatIds = useMemo(() => orderedGroups.flatMap(g => g.items.map(i => i.id)), [orderedGroups]);
  const movedCount = useMemo(
    () => flatIds.reduce((count, id, index) => count + (originalIndex.get(id) !== index ? 1 : 0), 0),
    [flatIds, originalIndex]
  );

  const moveGroup = (index: number, direction: -1 | 1) => {
    setOrderedGroups(gs => arrayMove(gs, index, index + direction));
  };

  const setGroupItems = (index: number, items: AwardReorderItem[]) => {
    setOrderedGroups(gs => gs.map((g, i) => (i === index ? { ...g, items } : g)));
  };

  if (!isOpen) return null;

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
        tab="Reorder Awards"
        tone="gold"
        title={title}
        onClose={onClose}
        onClick={(e) => e.stopPropagation()}
        className="ix-gold ix-enter w-full max-w-2xl"
        panelClassName="flex max-h-[86vh] flex-col"
      >
        {/* Body: one sortable section per media type */}
        <div className="custom-scrollbar mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-1">
          {orderedGroups.map((group, index) => (
            <GroupSection
              key={group.key}
              group={group}
              index={index}
              groupCount={orderedGroups.length}
              sensors={sensors}
              onMoveGroup={(dir) => moveGroup(index, dir)}
              onItemsChange={(items) => setGroupItems(index, items)}
            />
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 pb-5 pt-4">
          <span className="text-[12.5px] font-semibold tabular-nums text-[#f0d391]">
            {movedCount > 0 ? `${movedCount} moved` : ""}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="bf-ghost">
              Cancel
            </button>
            <button type="button" onClick={() => onSave(orderedGroups)} disabled={movedCount === 0} className="bf-submit">
              Save Order
            </button>
          </div>
        </div>
      </IndexTabPanel>
    </div>,
    document.body
  );
}
