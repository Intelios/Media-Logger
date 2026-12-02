import { Fragment, useEffect, useState, useMemo, useCallback, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { BarChart3, ChevronLeft, Layers, Pencil, Plus } from "lucide-react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { collectionsLogic, type Collection, type Era, type CollectionItemView } from "../lib/collections-logic";
import { dbService, type MediaEntry } from "../lib/db";
import { awardsLogic } from "../lib/awards-logic";
import type { MediaAward } from "../components/MediaCard";
import { useHoverTooltip } from "../components/HoverTooltip";
import { CollectionModal } from "../components/CollectionModal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CollectionItemPicker } from "../components/collections/CollectionItemPicker";
import { ReorderModal } from "../components/ReorderModal";
import { EntryForm } from "../components/EntryForm";
import { ExpansionsModal } from "../components/ExpansionsModal";
import { reportMutationError } from "../components/MutationErrorToast";
import { ErasModal } from "../components/ErasModal";
import { sortCollections, type CollectionSortMode } from "../lib/collections/sorting";
import { reelCoverWidth } from "../lib/collections/reel";
import { CollectionSortMenu } from "../components/collections/CollectionSortMenu";
import { SortableCollectionCard } from "../components/collections/SortableCollectionCard";
import { CollectionStatsModal } from "../components/collections/CollectionStatsModal";
import { CollectionDeckRow } from "../components/collections/CollectionDeckRow";
import { CollectionMoreMenu } from "../components/collections/CollectionMoreMenu";
import { CollectionReel, type EraChange } from "../components/collections/CollectionReel";
import { ReelWall } from "../components/collections/ReelWall";
import { getCollectionsSortMode, setCollectionsSortMode } from "../lib/settings";

// The reel's covers are sized from the window height, so the page fills the
// window on any screen without a dead band or a vertical scroll.
const subscribeToResize = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
const readWindowHeight = () => window.innerHeight;

export default function CollectionsPage() {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [sortMode, setSortMode] = useState<CollectionSortMode>(() => getCollectionsSortMode());
  const [selectedCollection, setSelectedCollection] = useState<Collection | null>(null);
  const [items, setItems] = useState<CollectionItemView[]>([]);
  const [awardsMap, setAwardsMap] = useState<Map<number, MediaAward[]>>(new Map());
  const { bindTooltip } = useHoverTooltip();
  const windowHeight = useSyncExternalStore(subscribeToResize, readWindowHeight);
  const coverWidth = reelCoverWidth(windowHeight);

  // Eras
  const [eras, setEras] = useState<Era[]>([]);
  const [erasOpen, setErasOpen] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reorderOpen, setReorderOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MediaEntry | null>(null);
  const [editCollectionOpen, setEditCollectionOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [collectionToDelete, setCollectionToDelete] = useState<Collection | null>(null);
  const [itemToRemove, setItemToRemove] = useState<MediaEntry | null>(null);

  // The header wall's covers, in collection order.
  const wallPaths = useMemo(
    () => items.map((item) => item.image_url).filter((path): path is string => Boolean(path)),
    [items]
  );

  // The index's order. `collections` always holds the stored Custom order
  // as the query returned it; every other mode is derived here, so switching
  // sorts never costs a query and never disturbs the saved arrangement.
  const orderedCollections = useMemo(
    () => sortCollections(collections, sortMode),
    [collections, sortMode]
  );
  const canReorder = sortMode === "custom" && collections.length > 1;

  const collectionSensors = useSensors(
    // Rows are clickable, so a drag only begins once the pointer has actually
    // travelled — otherwise opening a collection would register as a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    loadCollections();
  }, []);

  const loadCollections = () => collectionsLogic.getAllCollections().then(setCollections);

  const handleSortModeChange = (mode: CollectionSortMode) => {
    setSortMode(mode);
    setCollectionsSortMode(mode);
  };

  const handleCollectionDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = orderedCollections.findIndex(col => col.id === active.id);
    const newIndex = orderedCollections.findIndex(col => col.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    // Renumber locally so the Custom comparator reproduces exactly this order,
    // then persist. A failed write refetches rather than leaving the list
    // showing an arrangement the database never accepted.
    const reordered = arrayMove(orderedCollections, oldIndex, newIndex)
      .map((col, index) => ({ ...col, sort_order: index }));
    setCollections(reordered);
    collectionsLogic
      .updateCollectionOrder(reordered.map(col => col.id))
      .catch(() => loadCollections());
  };

  const refreshSelectedCollection = async (collection: Collection) => {
    const collectionItems = await collectionsLogic.getCollectionItems(collection.id);
    setItems(collectionItems);
    setSelectedCollection(collection);
    setEras(await collectionsLogic.getEras(collection.id));

    const mediaIds = collectionItems.map(e => e.id).filter((id): id is number => id !== undefined);
    if (mediaIds.length > 0) {
      const awards = await awardsLogic.getAwardsForMediaBatch(mediaIds);
      setAwardsMap(awards);
    } else {
      setAwardsMap(new Map());
    }
  };

  const handleSelectCollection = useCallback(async (col: Collection) => {
    await refreshSelectedCollection(col);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (name: string, desc: string) => {
    await collectionsLogic.createCollection(name, desc);
    loadCollections();
  };

  const handleEditCollection = async (name: string, desc: string) => {
    if (selectedCollection) {
      await collectionsLogic.updateCollection(selectedCollection.id, name, desc);
      setSelectedCollection({ ...selectedCollection, name, description: desc || null });
      loadCollections();
    }
  };

  const handleDeleteCollection = useCallback((e: React.MouseEvent, col: Collection) => {
    e.stopPropagation();
    setCollectionToDelete(col);
    setDeleteConfirmOpen(true);
  }, []);

  const confirmDeleteCollection = async () => {
    if (collectionToDelete) {
      await collectionsLogic.deleteCollection(collectionToDelete.id);
      loadCollections();
      if (selectedCollection?.id === collectionToDelete.id) setSelectedCollection(null);
    }
    setDeleteConfirmOpen(false);
    setCollectionToDelete(null);
  };

  const handleAddItems = async (mediaIds: number[]) => {
    if (selectedCollection) {
      await collectionsLogic.addItems(selectedCollection.id, mediaIds);
      await refreshSelectedCollection(selectedCollection);
      await loadCollections();
    }
  };

  const confirmRemoveItem = async () => {
    if (selectedCollection && itemToRemove?.id) {
      await collectionsLogic.removeItem(selectedCollection.id, itemToRemove.id);
      await refreshSelectedCollection(selectedCollection);
      await loadCollections();
    }
    setItemToRemove(null);
  };

  const handleReorderSave = async (newOrder: MediaEntry[]) => {
    if (selectedCollection) {
      const ids = newOrder.map(i => i.id);
      await collectionsLogic.updateItemOrder(selectedCollection.id, ids);
      // Refetch instead of setItems(newOrder): the reorder objects carry the
      // ReorderModal `subtitle` decoration and must not become entry state.
      await refreshSelectedCollection(selectedCollection);
      setReorderOpen(false);
    }
  };

  // Handle editing from a card's menu
  const handleEditFromCard = useCallback((entry: MediaEntry) => {
    setEditingEntry(entry);
    setEditModalOpen(true);
  }, []);

  // Handle save from edit modal
  const handleEditSave = async (data: Partial<MediaEntry>) => {
    if (editingEntry) {
      await dbService.updateEntry({ ...editingEntry, ...data } as MediaEntry);
      if (selectedCollection) {
        await refreshSelectedCollection(selectedCollection);
      }
      setEditModalOpen(false);
      setEditingEntry(null);
    }
  };

  const handleErasSave = async (updatedEras: Era[]) => {
    if (!selectedCollection) return;
    await collectionsLogic.saveEras(selectedCollection.id, updatedEras);
    setEras(await collectionsLogic.getEras(selectedCollection.id));
    await refreshSelectedCollection(selectedCollection);
  };

  const handleAssignEra = useCallback(async (entryId: number, eraId: number | null) => {
    if (!selectedCollection) return;
    await collectionsLogic.setItemEra(selectedCollection.id, entryId, eraId);
    await refreshSelectedCollection(selectedCollection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCollection]);

  // A boundary dragged on the era rail re-assigns the titles it passed over.
  // The rail redraws from local state at once; the writes follow, and a failed
  // one refetches rather than leaving the rail showing what wasn't saved.
  const handleChangeEras = useCallback(async (changes: EraChange[]) => {
    if (!selectedCollection || changes.length === 0) return;
    const byEntry = new Map(changes.map((change) => [change.entryId, change.eraId]));
    setItems((current) => {
      // A boundary only ever hands titles to a neighbouring stretch, so the
      // era each change names is already on some title in the reel.
      const eraLook = new Map(current.map((item) => [item.era_id, { era_name: item.era_name, era_color: item.era_color }]));
      return current.map((item) => {
        if (!byEntry.has(item.id)) return item;
        const eraId = byEntry.get(item.id) ?? null;
        const look = eraLook.get(eraId) ?? { era_name: null, era_color: null };
        return { ...item, era_id: eraId, ...look };
      });
    });
    try {
      for (const change of changes) {
        await collectionsLogic.setItemEra(selectedCollection.id, change.entryId, change.eraId);
      }
    } catch (error) {
      reportMutationError("Could not move the era boundary.", error);
      await refreshSelectedCollection(selectedCollection);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCollection]);

  // Expansions modal for a parent game card
  const navigate = useNavigate();
  const [expansionsParent, setExpansionsParent] = useState<{ id: number; name: string } | null>(null);
  const handleNavigateToParent = useCallback(async (parentEntryId: number) => {
    const parent = await dbService.getEntryById(parentEntryId);
    if (!parent?.year_completed) return;
    navigate(`/year/${parent.year_completed}?highlight=${parentEntryId}&type=${encodeURIComponent(parent.entry_type || "")}`);
  }, [navigate]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ parentId: number; parentName: string }>).detail;
      setExpansionsParent({ id: detail.parentId, name: detail.parentName });
    };
    window.addEventListener('media:open-expansions', handler);
    return () => window.removeEventListener('media:open-expansions', handler);
  }, []);

  // Handle delete from a card's menu
  const handleDeleteFromCard = useCallback(async (id: number) => {
    try {
      await dbService.deleteEntry(id);
      if (selectedCollection) {
        await refreshSelectedCollection(selectedCollection);
        await loadCollections();
      }
    } catch (error) {
      console.error("Failed to delete entry:", error);
      reportMutationError("Could not delete this entry.", error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCollection]);

  const openPicker = useCallback(() => setPickerOpen(true), []);

  // Shared by both views: Delete Collection can be reached from the index
  // row and from inside a collection's ⋯ menu.
  const deleteConfirm = (
    <ConfirmDialog
      isOpen={deleteConfirmOpen && collectionToDelete !== null}
      title="Delete Collection"
      subject={collectionToDelete?.name}
      onConfirm={confirmDeleteCollection}
      onClose={() => {
        setDeleteConfirmOpen(false);
        setCollectionToDelete(null);
      }}
    >
      Items in this collection will not be deleted from your library.
    </ConfirmDialog>
  );

  // --- VIEW 1: A COLLECTION (the Reel) ---
  if (selectedCollection) {
    return (
      <div className="reel-page">
        <header className="reel-head">
          <ReelWall paths={wallPaths} />
          <div className="reel-head-inner">
            <button type="button" onClick={() => setSelectedCollection(null)} className="reel-back">
              <ChevronLeft size={15} strokeWidth={2.4} />
              Collections
            </button>
            <div className="reel-title-row">
              <div className="min-w-0 max-w-[700px]">
                <h1 className="reel-title">{selectedCollection.name}</h1>
                {selectedCollection.description && <p className="reel-desc">{selectedCollection.description}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStatsOpen(true)}
                  disabled={items.length === 0}
                  className="reel-round"
                  {...bindTooltip("Stats")}
                >
                  <BarChart3 size={17} />
                  <span className="sr-only">Stats</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditCollectionOpen(true)}
                  className="reel-round"
                  {...bindTooltip("Edit name and description")}
                >
                  <Pencil size={16} />
                  <span className="sr-only">Edit name and description</span>
                </button>
                <CollectionMoreMenu
                  canReorder={items.length > 1}
                  onReorder={() => setReorderOpen(true)}
                  onEras={() => setErasOpen(true)}
                  onDelete={() => {
                    setCollectionToDelete(selectedCollection);
                    setDeleteConfirmOpen(true);
                  }}
                />
                <button type="button" onClick={openPicker} className="reel-primary ml-1">
                  <Plus size={15} strokeWidth={2.6} />
                  Add titles
                </button>
              </div>
            </div>
          </div>
        </header>

        <CollectionReel
          items={items}
          eras={eras}
          awardsMap={awardsMap}
          coverWidth={coverWidth}
          onEdit={handleEditFromCard}
          onDelete={handleDeleteFromCard}
          onNavigateToParent={handleNavigateToParent}
          onRemove={setItemToRemove}
          onAssignEra={handleAssignEra}
          onChangeEras={handleChangeEras}
          onAddTitles={openPicker}
        />

        <CollectionItemPicker
          isOpen={pickerOpen}
          collectionName={selectedCollection.name}
          onClose={() => setPickerOpen(false)}
          excludedIds={items.map((entry) => entry.id)}
          onSubmitSelection={handleAddItems}
        />

        <ReorderModal
          isOpen={reorderOpen}
          onClose={() => setReorderOpen(false)}
          items={items.map(i => ({
            ...i,
            subtitle: i.entry_type ?? undefined,
            imageUrl: i.image_url ?? undefined,
            eraColor: i.era_color,
            eraName: i.era_name,
          }))}
          onSave={handleReorderSave}
          title={selectedCollection.name}
        />

        <ErasModal
          isOpen={erasOpen}
          collectionName={selectedCollection.name}
          onClose={() => setErasOpen(false)}
          eras={eras}
          onSave={handleErasSave}
        />

        <CollectionStatsModal
          isOpen={statsOpen}
          onClose={() => setStatsOpen(false)}
          collection={selectedCollection}
          items={items}
          eras={eras}
        />

        <CollectionModal
          isOpen={editCollectionOpen}
          onClose={() => setEditCollectionOpen(false)}
          onSubmit={handleEditCollection}
          initialName={selectedCollection.name}
          initialDesc={selectedCollection.description ?? ""}
          mode="edit"
        />

        <EntryForm
          isOpen={editModalOpen}
          onClose={() => { setEditModalOpen(false); setEditingEntry(null); }}
          onSave={handleEditSave}
          initialData={editingEntry}
        />

        {expansionsParent && (
          <ExpansionsModal
            isOpen
            parentId={expansionsParent.id}
            parentName={expansionsParent.name}
            onClose={() => setExpansionsParent(null)}
            onEntriesChange={() => {
              if (selectedCollection) {
                void refreshSelectedCollection(selectedCollection);
              }
            }}
            onNavigateToParent={handleNavigateToParent}
          />
        )}

        <ConfirmDialog
          isOpen={itemToRemove !== null}
          onClose={() => setItemToRemove(null)}
          onConfirm={confirmRemoveItem}
          title="Remove Collection Item"
          subject={itemToRemove?.name}
          confirmLabel="Remove"
        >
          It will be removed from <span className="font-semibold text-white">{selectedCollection.name}</span>. The entry stays in your library.
        </ConfirmDialog>

        {deleteConfirm}
      </div>
    );
  }

  // --- VIEW 2: ALL COLLECTIONS ---
  const rows = (
    <div className="flex flex-col">
      {orderedCollections.map((col, index) =>
        canReorder ? (
          <SortableCollectionCard key={col.id} id={col.id}>
            <CollectionDeckRow collection={col} index={index} onOpen={handleSelectCollection} onDelete={handleDeleteCollection} />
          </SortableCollectionCard>
        ) : (
          <Fragment key={col.id}>
            <CollectionDeckRow collection={col} index={index} onOpen={handleSelectCollection} onDelete={handleDeleteCollection} />
          </Fragment>
        )
      )}
    </div>
  );

  return (
    <div className="pb-10">
      {/* `relative z-30` keeps the sort menu above the rows: each row carries
          a `backwards`-filled entrance animation and is its own stacking
          context, so later rows would otherwise paint over the open panel. */}
      <header className="reel-index-head relative z-30 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[30px] font-extrabold leading-[38px] tracking-[-0.025em] text-white">Collections</h1>
        <div className="flex items-center gap-2.5">
          {collections.length > 0 && (
            <CollectionSortMenu mode={sortMode} onChange={handleSortModeChange} />
          )}
          <button type="button" onClick={() => setCreateOpen(true)} className="reel-primary">
            <Plus size={15} strokeWidth={2.6} />
            New collection
          </button>
        </div>
      </header>

      {collections.length === 0 ? (
        <div className="reel-index-head flex flex-col items-center justify-center py-24 text-center" style={{ animationDelay: "80ms" }}>
          <Layers size={36} className="mb-5 text-gray-600" />
          <h2 className="mb-2 text-xl font-bold text-white">No collections yet</h2>
          <p className="mb-6 max-w-sm text-sm text-gray-400">
            Group titles into a series, a year, a franchise — anything you want to keep in order.
          </p>
          <button type="button" onClick={() => setCreateOpen(true)} className="reel-primary">
            <Plus size={15} strokeWidth={2.6} />
            Create your first collection
          </button>
        </div>
      ) : (
        <div className="mt-5">
          {canReorder ? (
            <DndContext
              sensors={collectionSensors}
              collisionDetection={closestCenter}
              onDragEnd={handleCollectionDragEnd}
            >
              <SortableContext items={orderedCollections.map(col => col.id)} strategy={verticalListSortingStrategy}>
                {rows}
              </SortableContext>
            </DndContext>
          ) : (
            rows
          )}
        </div>
      )}

      <CollectionModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />

      {deleteConfirm}
    </div>
  );
}
