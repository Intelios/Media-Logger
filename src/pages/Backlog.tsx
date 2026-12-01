import { useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from "react";
import { Bookmark, Plus, Play, Package, CalendarClock } from "lucide-react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { BacklogZone } from "../components/backlog/BacklogZone";
import { SortableShelfItem } from "../components/backlog/SortableShelfItem";
import { BacklogTile } from "../components/backlog/BacklogTile";
import { BacklogItemMenu, type MenuAnchor } from "../components/backlog/BacklogItemMenu";
import { BacklogAboutModal } from "../components/backlog/BacklogAboutModal";
import {
  IN_PROGRESS_WIDTH, QUEUE_WIDTH, coverHeight, getComingWidth,
} from "../components/backlog/backlog-visuals";
import { BacklogForm } from "../components/BacklogForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EntryForm } from "../components/EntryForm";
import { reportMutationError } from "../components/MutationErrorToast";
import { backlogLogic, type BacklogItemsByStatus } from "../lib/backlog-logic";
import { useCoverPalettes } from "../lib/cover-palette";
import { dbService, type BacklogItem, type MediaEntry } from "../lib/db";
import { getVisibleEntryTypes, useAdultMediaEnabled } from "../lib/media-config";
import { formatDate, formatDateNoYear, formatDurationLong, getDaysSince, getDaysUntil } from "../lib/dates";
import { cn } from "../lib/utils_ui";

type SectionKey = "inProgress" | "planning" | "unreleased";

const CONTAINER_IDS: Record<SectionKey, string> = {
  inProgress: "section:inProgress",
  planning: "section:planning",
  unreleased: "section:unreleased",
};

const SECTION_STATUS: Record<SectionKey, BacklogItem["status"]> = {
  inProgress: "in_progress",
  planning: "planning",
  unreleased: "unreleased",
};

/** Countdown numeral size for each Coming cover, nearest first. */
const COMING_NUMERAL_SIZES = [34, 30, 26, 23];

/**
 * "19th November" when the date is close enough that the year is obvious,
 * "19th November 2027" otherwise.
 */
const formatNearDate = (dateString: string | null | undefined): string => {
  if (!dateString) return "";
  const since = getDaysSince(dateString);
  return since !== null && Math.abs(since) < 300 ? formatDateNoYear(dateString) : formatDate(dateString);
};

function SectionLabel({ icon, label, className }: { icon: ReactNode; label: string; className: string }) {
  return (
    <h2 className={cn("backlog-label", className)}>
      {icon}
      {label}
    </h2>
  );
}

// Filters by type. Non-matching covers dim in place instead of disappearing,
// so the layout never shifts and reordering stays safe while a filter is on.
function TypeTabs({
  types,
  active,
  onChange,
}: {
  types: string[];
  active: string;
  onChange: (type: string) => void;
}) {
  return (
    <nav aria-label="Filter by type" className="flex flex-wrap gap-x-[22px]">
      {types.map((type) => (
        <button
          key={type}
          type="button"
          aria-pressed={active === type}
          onClick={() => onChange(type)}
          className={cn("backlog-tab", active === type && "is-active")}
        >
          {type}
          <span aria-hidden className="backlog-tab-bar" />
        </button>
      ))}
    </nav>
  );
}

function EmptyZone({ message, highlighted, height }: { message: string; highlighted: boolean; height: number }) {
  return (
    <div className={cn("backlog-empty", highlighted && "is-over")} style={{ minHeight: height }}>
      {message}
    </div>
  );
}

const inProgressCaption = (item: BacklogItem) => {
  // Age of the current In Progress stint, not time since the item was added.
  // NULL means the item predates tracking.
  const days = getDaysSince(item.in_progress_since ?? null);
  const status =
    days === null ? "Started before tracking" : days <= 0 ? "Just started" : `${formatDurationLong(days)} in`;
  return (
    <>
      <p className="line-clamp-2 text-[14.5px] font-semibold leading-[19px] text-white">{item.name}</p>
      <p className="mt-1 text-[12.5px] font-semibold text-amber-400">{status}</p>
      {days !== null && days > 0 && (
        <p className="text-[12.5px] text-gray-400">since {formatNearDate(item.in_progress_since)}</p>
      )}
    </>
  );
};

const comingCaption = (item: BacklogItem, index: number) => {
  const days = getDaysUntil(item.release_date);
  const numeral = days === null ? "TBA" : days < 0 ? "Out" : days === 0 ? "Today" : String(days);
  const size = COMING_NUMERAL_SIZES[Math.min(index, COMING_NUMERAL_SIZES.length - 1)];
  return (
    <>
      <p className="flex items-baseline gap-1 text-sky-100">
        <span className="font-serif leading-none" style={{ fontSize: size }}>{numeral}</span>
        {days !== null && days > 0 && <span className="text-[11.5px] text-sky-300">{days === 1 ? "day" : "days"}</span>}
      </p>
      <p className="mt-1 whitespace-nowrap text-[11.5px] text-gray-400">
        {item.release_date ? formatNearDate(item.release_date) : "No date yet"}
      </p>
    </>
  );
};

const queueCaption = (item: BacklogItem) => (
  <p className="truncate text-[13px] font-semibold text-gray-100">{item.name}</p>
);

export default function Backlog() {
  const adultEnabled = useAdultMediaEnabled();
  const [items, setItems] = useState<BacklogItemsByStatus>({ inProgress: [], planning: [], unreleased: [] });
  const [activeFilter, setActiveFilter] = useState("All");
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<BacklogItem | null>(null);
  const [completingItem, setCompletingItem] = useState<BacklogItem | null>(null);
  const [completionInitialData, setCompletionInitialData] = useState<Partial<MediaEntry> | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<number | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [aboutItem, setAboutItem] = useState<BacklogItem | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  // Section the dragged item is currently over. dnd-kit's per-droppable isOver
  // only lights the section container, but during a drag the pointer usually
  // sits over one of its covers, so the drop glow is driven from this instead.
  const [overSection, setOverSection] = useState<SectionKey | null>(null);
  // Items that arrived via a cross-section drop this session. The marker is
  // deliberately never cleared: un-marking a live element would swap its
  // settle class for the entrance class, replaying a fade from opacity 0 —
  // the "cover vanishes then animates back in" flash.
  const [landedIds, setLandedIds] = useState<ReadonlySet<number>>(() => new Set());
  const loadIdRef = useRef(0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const loadItems = useCallback(async () => {
    const id = ++loadIdRef.current;
    const result = await backlogLogic.getAllItems();
    if (id === loadIdRef.current) {
      setItems(result);
    }
  }, []);

  // The sidebar's bottom button relabels to "Add to Backlog" on this page and
  // publishes this window event — the page owns the form and its save path
  // (same convention as `media:open-expansions` on card grids).
  useEffect(() => {
    const handler = () => {
      setEditingItem(null);
      setShowForm(true);
    };
    window.addEventListener("media:open-backlog-form", handler);
    return () => window.removeEventListener("media:open-backlog-form", handler);
  }, []);

  // Load on mount, and re-fetch (now adult-filtered) with any stale adult
  // filter cleared when the Adult Media setting is toggled, so the backlog
  // updates without a restart.
  useEffect(() => {
    setActiveFilter("All");
    loadItems();
  }, [adultEnabled, loadItems]);

  const allItems = useMemo(
    () => [...items.inProgress, ...items.planning, ...items.unreleased],
    [items]
  );

  // Colours sampled from each cover, used for its hover glow. A missing
  // palette falls back to a neutral glow inside BacklogTile.
  const palettes = useCoverPalettes(useMemo(
    () => allItems.map((item) => item.image_url),
    [allItems]
  ));
  const paletteFor = useCallback(
    (item: BacklogItem) => (item.image_url ? palettes.get(item.image_url) ?? null : null),
    [palettes]
  );

  const availableTypes = useMemo(() => {
    const present = new Set(allItems.map((item) => item.entry_type));
    return ["All", ...getVisibleEntryTypes().filter((type) => present.has(type))];
  }, [allItems]);

  // A type filter dims non-matching covers in place rather than removing them,
  // so reordering stays safe while a filter is on: no item is ever hidden from
  // the list being reordered.
  const isFiltering = activeFilter !== "All";
  const matches = useCallback(
    (item: BacklogItem) => !isFiltering || item.entry_type === activeFilter,
    [isFiltering, activeFilter]
  );
  const totalCount = allItems.length;
  const isEmpty = totalCount === 0;
  const isDragging = activeId !== null;

  // Resolve a dnd id to its section: a section droppable id (string) or, for an
  // item id (number), whichever list currently holds it.
  const findContainer = (id: string | number): SectionKey | null => {
    const asSection = (Object.keys(CONTAINER_IDS) as SectionKey[]).find((key) => CONTAINER_IDS[key] === id);
    if (asSection) return asSection;
    const numId = typeof id === "number" ? id : Number(id);
    if (items.inProgress.some((item) => item.id === numId)) return "inProgress";
    if (items.planning.some((item) => item.id === numId)) return "planning";
    if (items.unreleased.some((item) => item.id === numId)) return "unreleased";
    return null;
  };

  // The item under the cursor, rendered into the DragOverlay so a drag has a
  // visible subject. Without it the source just dims in place and a
  // cross-section move gives no feedback at all.
  const dragged = useMemo(() => {
    if (activeId === null) return null;
    const inProgress = items.inProgress.find((item) => item.id === activeId);
    if (inProgress) return { item: inProgress, width: IN_PROGRESS_WIDTH };
    const queued = items.planning.find((item) => item.id === activeId);
    if (queued) return { item: queued, width: QUEUE_WIDTH };
    return null;
  }, [activeId, items]);

  const handleAddSave = async (data: { name: string; entry_type: string; genre: string | null; image_url: string | null; release_date: string | null; is_unreleased: boolean }) => {
    const { is_unreleased, ...fields } = data;
    if (editingItem) {
      await backlogLogic.updateItem(editingItem.id, fields);
      // Only touch status when the unreleased toggle actually changed, so
      // editing an in-progress item leaves it in progress.
      if (is_unreleased && editingItem.status !== "unreleased") {
        await backlogLogic.moveToUnreleased(editingItem.id);
      } else if (!is_unreleased && editingItem.status === "unreleased") {
        await backlogLogic.moveToPlanning(editingItem.id);
      }
    } else {
      await backlogLogic.addItem(
        fields.name,
        fields.entry_type,
        fields.genre,
        fields.image_url,
        is_unreleased ? "unreleased" : "planning",
        fields.release_date
      );
    }
    setShowForm(false);
    setEditingItem(null);
    await loadItems();
  };

  const handleStart = useCallback(async (id: number) => {
    try {
      await backlogLogic.moveToInProgress(id);
      await loadItems();
    } catch (error) {
      console.error("Failed to move backlog item to In Progress:", error);
      reportMutationError("Could not move this item to In Progress.", error);
    }
  }, [loadItems]);

  // Stable so the memoised tiles don't re-render on every page render.
  const startItem = useCallback((item: BacklogItem) => {
    void handleStart(item.id);
  }, [handleStart]);

  const handlePause = async (id: number) => {
    try {
      await backlogLogic.moveToPlanning(id);
      await loadItems();
    } catch (error) {
      console.error("Failed to move backlog item back to Planning:", error);
      reportMutationError("Could not move this item back to Planning.", error);
    }
  };

  const handleComplete = useCallback((item: BacklogItem) => {
    const prefilled = backlogLogic.prepareForCompletion(item);
    setCompletingItem(item);
    setCompletionInitialData(prefilled);
  }, []);

  const handleCompletionSave = async (entryData: Partial<MediaEntry>) => {
    if (!completingItem) return;

    try {
      // EntryForm has already committed any newly picked image via the native image service
      // before onSave fires, so image_url is final here.
      let yearCompleted = entryData.year_completed;
      if (entryData.completion_date) {
        const year = parseInt(entryData.completion_date.split("-")[0], 10);
        if (!isNaN(year)) yearCompleted = year;
      }

      await dbService.addEntry({
        ...entryData,
        image_url: entryData.image_url ?? null,
        year_completed: yearCompleted ?? null,
      } as Omit<MediaEntry, "id">);

      await backlogLogic.removeItem(completingItem.id);

      setCompletingItem(null);
      setCompletionInitialData(null);

      window.dispatchEvent(new CustomEvent("entry-added", { detail: { year: yearCompleted } }));
      await loadItems();
    } catch (error) {
      console.error("Failed to complete backlog item:", error);
      // Rethrow so EntryForm keeps the completion form open and shows the
      // shared mutation-error toast (same contract as Layout.handleEntryCreated).
      throw error;
    }
  };

  const handleEdit = (item: BacklogItem) => {
    setEditingItem(item);
    setShowForm(true);
  };

  const confirmRemove = async () => {
    if (showDeleteConfirm !== null) {
      try {
        await backlogLogic.removeItem(showDeleteConfirm);
        setShowDeleteConfirm(null);
        await loadItems();
      } catch (error) {
        console.error("Failed to remove backlog item:", error);
        setShowDeleteConfirm(null);
        reportMutationError("Could not remove this backlog item.", error);
      }
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setMenuAnchor(null);
    setActiveId(Number(event.active.id));
    setOverSection(null);
  };

  // Tracks the section under the dragged item — container or item, whichever
  // dnd-kit reports — so section highlights always match where a drop would land.
  const handleDragOver = (event: DragOverEvent) => {
    setOverSection(event.over ? findContainer(event.over.id) : null);
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setOverSection(null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    setOverSection(null);
    const { active, over } = event;
    if (!over) return;

    const from = findContainer(active.id);
    const to = findContainer(over.id);
    if (!from || !to) return;

    const activeItemId = Number(active.id);

    if (from === to) {
      // Unreleased is auto-sorted by release date, so reordering within it is a
      // no-op — it would just snap back to the release-date order on next load.
      if (from === "unreleased" || active.id === over.id) return;
      const list = items[from];
      const oldIndex = list.findIndex((item) => item.id === activeItemId);
      const newIndex = list.findIndex((item) => item.id === Number(over.id));
      if (oldIndex === -1 || newIndex === -1) return;
      const newOrder = arrayMove(list, oldIndex, newIndex);
      setItems((current) => ({ ...current, [from]: newOrder })); // optimistic
      backlogLogic
        .updateItemOrder(SECTION_STATUS[from], newOrder.map((item) => item.id))
        .catch(() => loadItems());
      return;
    }

    // Cross-section: change the item's status. Dropping into Unreleased isn't
    // supported (an unreleased item is defined by a release date, set in the
    // form), so ignore those drops.
    if (to === "unreleased") return;

    // Optimistically move the item and mark it as landed in the SAME commit,
    // so the instant the drag overlay disappears the item is already standing
    // in its new section — no flash back to the source section, and the settle
    // plays exactly once on the fresh mount. The marker stays applied for the
    // element's lifetime so the entrance class never takes over mid-flight.
    const moving = items[from].find((item) => item.id === activeItemId);
    if (moving) {
      setItems((current) => ({
        ...current,
        [from]: current[from].filter((item) => item.id !== activeItemId),
        [to]: [...current[to], moving],
      }));
      setLandedIds((prev) => {
        const next = new Set(prev);
        next.add(activeItemId);
        return next;
      });
    }
    try {
      if (to === "inProgress") await backlogLogic.moveToInProgress(activeItemId);
      else await backlogLogic.moveToPlanning(activeItemId);
    } catch (error) {
      console.error("Failed to move backlog item between sections:", error);
    }
    await loadItems();
  };

  // Built once per load rather than per render, so a drag (which re-renders
  // the page on every hover change) leaves the memoised tiles alone.
  const captions = useMemo(() => {
    const map = new Map<number, ReactNode>();
    items.inProgress.forEach((item) => map.set(item.id, inProgressCaption(item)));
    items.unreleased.forEach((item, index) => map.set(item.id, comingCaption(item, index)));
    items.planning.forEach((item) => map.set(item.id, queueCaption(item)));
    return map;
  }, [items]);

  return (
    <div className="pb-10">
      <header className="backlog-header-enter flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[30px] font-extrabold leading-[38px] tracking-[-0.025em] text-white">Backlog</h1>
        {!isEmpty && availableTypes.length > 1 && (
          <TypeTabs types={availableTypes} active={activeFilter} onChange={setActiveFilter} />
        )}
      </header>

      {isEmpty && (
        <div
          className="backlog-header-enter flex flex-col items-center justify-center py-24 text-center"
          style={{ animationDelay: "80ms" }}
        >
          <Package size={36} className="mb-5 text-gray-600" />
          <h2 className="mb-2 text-xl font-bold text-white">Nothing in your backlog yet</h2>
          <p className="mb-6 max-w-sm text-sm text-gray-400">
            Add movies, games, shows, books, and more that you've been meaning to get to.
          </p>
          <button
            onClick={() => { setEditingItem(null); setShowForm(true); }}
            className="flex items-center gap-2 rounded-full bg-amber-400 px-5 py-2.5 text-sm font-bold text-amber-950 transition-transform hover:-translate-y-0.5 active:translate-y-0"
          >
            <Plus size={16} strokeWidth={2.6} />
            <span>Add Your First Item</span>
          </button>
        </div>
      )}

      {/* One DndContext for every section, so a cover can be dragged within
          its own section (reorder) or onto another one (change status). */}
      {!isEmpty && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="mt-8 flex flex-wrap items-start justify-between gap-x-16 gap-y-10">
            <section aria-label="In progress" className="min-w-0">
              <SectionLabel
                icon={<Play size={11} fill="currentColor" aria-hidden />}
                label="In progress"
                className="text-amber-400"
              />
              <BacklogZone
                containerId={CONTAINER_IDS.inProgress}
                items={items.inProgress}
                isDragging={isDragging}
                overOverride={overSection === "inProgress"}
                className="mt-4"
              >
                {(over) =>
                  items.inProgress.length === 0 ? (
                    <EmptyZone
                      highlighted={over}
                      height={coverHeight(IN_PROGRESS_WIDTH)}
                      message="Nothing in progress. Start something from Up next, or drag it here."
                    />
                  ) : (
                    <div className="flex flex-wrap gap-5">
                      {items.inProgress.map((item, index) => (
                        <SortableShelfItem key={item.id} id={item.id}>
                          <BacklogTile
                            item={item}
                            width={IN_PROGRESS_WIDTH}
                            order={index}
                            dimmed={!matches(item)}
                            palette={paletteFor(item)}
                            primary="complete"
                            onPrimary={handleComplete}
                            caption={captions.get(item.id)}
                            suppressTooltip={isDragging}
                            land={landedIds.has(item.id)}
                            onOpenMenu={setMenuAnchor}
                          />
                        </SortableShelfItem>
                      ))}
                    </div>
                  )
                }
              </BacklogZone>
            </section>

            {items.unreleased.length > 0 && (
              <section aria-label="Coming" className="min-w-0">
                <SectionLabel
                  icon={<CalendarClock size={13} strokeWidth={2.4} aria-hidden />}
                  label="Coming"
                  className="text-sky-300"
                />
                {/* Sorted by release date, so it takes no drops and can't be
                    reordered. Covers shrink with distance: the nearest is
                    the largest. */}
                <BacklogZone
                  containerId={CONTAINER_IDS.unreleased}
                  items={items.unreleased}
                  dropTarget={false}
                  isDragging={isDragging}
                  className="mt-4"
                >
                  {() => (
                    <div className="flex flex-wrap items-end gap-4">
                      {items.unreleased.map((item, index) => (
                        <SortableShelfItem key={item.id} id={item.id} disabled>
                          <BacklogTile
                            item={item}
                            width={getComingWidth(index)}
                            order={2 + index}
                            dimmed={!matches(item)}
                            palette={paletteFor(item)}
                            caption={captions.get(item.id)}
                            suppressTooltip={isDragging}
                            onOpenMenu={setMenuAnchor}
                          />
                        </SortableShelfItem>
                      ))}
                    </div>
                  )}
                </BacklogZone>
              </section>
            )}
          </div>

          <section aria-label="Up next" className="mt-12">
            <SectionLabel
              icon={<Bookmark size={13} strokeWidth={2.4} aria-hidden />}
              label="Up next"
              className="text-gray-300"
            />
            {/* Every queued cover is the same size: the queue keeps an order
                (drag to change it) but never favours one title over another. */}
            <BacklogZone
              containerId={CONTAINER_IDS.planning}
              items={items.planning}
              isDragging={isDragging}
              overOverride={overSection === "planning"}
              className="mt-4"
            >
              {(over) =>
                items.planning.length === 0 ? (
                  <EmptyZone highlighted={over} height={coverHeight(QUEUE_WIDTH)} message="Nothing queued yet." />
                ) : (
                  <div
                    className="grid gap-x-3.5 gap-y-[26px]"
                    style={{ gridTemplateColumns: `repeat(auto-fill, ${QUEUE_WIDTH}px)`, justifyContent: "space-between" }}
                  >
                    {items.planning.map((item, index) => (
                      <SortableShelfItem key={item.id} id={item.id}>
                        <BacklogTile
                          item={item}
                          width={QUEUE_WIDTH}
                          order={4 + index}
                          dimmed={!matches(item)}
                          palette={paletteFor(item)}
                          primary="start"
                          onPrimary={startItem}
                          caption={captions.get(item.id)}
                          suppressTooltip={isDragging}
                          land={landedIds.has(item.id)}
                          onOpenMenu={setMenuAnchor}
                        />
                      </SortableShelfItem>
                    ))}
                  </div>
                )
              }
            </BacklogZone>
          </section>

          {/* No drop animation: it flies the copy toward a pre-move rect and
              fights the optimistic remount and settle. */}
          <DragOverlay dropAnimation={null}>
            {dragged && (
              <BacklogTile
                item={dragged.item}
                width={dragged.width}
                order={0}
                dimmed={false}
                palette={paletteFor(dragged.item)}
                suppressTooltip
                preview
                onOpenMenu={() => {}}
              />
            )}
          </DragOverlay>
        </DndContext>
      )}

      {menuAnchor && (
        <BacklogItemMenu
          anchor={menuAnchor}
          onClose={() => setMenuAnchor(null)}
          onStart={handleStart}
          onPause={handlePause}
          onComplete={handleComplete}
          onAbout={setAboutItem}
          onEdit={handleEdit}
          onRemove={(id) => setShowDeleteConfirm(id)}
        />
      )}

      <BacklogAboutModal item={aboutItem} onClose={() => setAboutItem(null)} />

      {/* Backlog Add/Edit Form */}
      <BacklogForm
        isOpen={showForm}
        onClose={() => { setShowForm(false); setEditingItem(null); }}
        onSave={handleAddSave}
        initialData={editingItem}
      />

      {/* Completion EntryForm */}
      {completionInitialData && (
        <EntryForm
          isOpen={!!completingItem}
          onClose={() => { setCompletingItem(null); setCompletionInitialData(null); }}
          onSave={handleCompletionSave}
          initialData={completionInitialData as MediaEntry}
        />
      )}

      <ConfirmDialog
        isOpen={showDeleteConfirm !== null}
        title="Remove from Backlog"
        subject={allItems.find((item) => item.id === showDeleteConfirm)?.name}
        confirmLabel="Remove"
        onConfirm={confirmRemove}
        onClose={() => setShowDeleteConfirm(null)}
      >
        This item will be removed from your backlog.
      </ConfirmDialog>
    </div>
  );
}
