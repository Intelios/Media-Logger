import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, Search } from "lucide-react";
import { dbService, type EntryCardSummary } from "../../lib/db";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { IndexTabPanel } from "../IndexTabPanel";
import { MediaCard } from "../MediaCard";
import { POSTER_MAX_ITEM_WIDTH, VirtualizedCardGrid } from "../VirtualizedCardGrid";
import { castsCardLight } from "../../lib/card-light";

const getMediaEntryKey = (entry: EntryCardSummary) => entry.id;

interface CollectionItemPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitSelection: (mediaIds: number[]) => void | Promise<void>;
  excludedIds: number[];
  /** The collection the titles are added to, shown as the sheet's title. */
  collectionName?: string;
}

/** Selected covers shown in the footer before the rest collapse into "+N". */
const QUEUE_PREVIEW = 12;

// Collections keep the library-card picker independently of the Awards styling.
export function CollectionItemPicker({
  isOpen,
  onClose,
  onSubmitSelection,
  excludedIds,
  collectionName,
}: CollectionItemPickerProps) {
  const [query, setQuery] = useState("");
  const [allEntries, setAllEntries] = useState<EntryCardSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const resultsScrollRef = useRef<HTMLDivElement>(null);
  const excludedIdSet = useMemo(() => new Set(excludedIds), [excludedIds]);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setSelectedIds([]);
    setIsSubmitting(false);
    // Fetch summaries only when opened; changing exclusions must not reset the queue.
    dbService.getAllEntrySummaries().then(setAllEntries);
  }, [isOpen]);

  const filteredEntries = useMemo(
    () => allEntries.filter((entry) => !excludedIdSet.has(entry.id)),
    [allEntries, excludedIdSet]
  );

  const entryById = useMemo(() => new Map(allEntries.map((entry) => [entry.id, entry])), [allEntries]);

  const results = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return filteredEntries.slice(0, 8);
    return filteredEntries.filter((entry) => entry.name.toLowerCase().includes(trimmed));
  }, [filteredEntries, query]);

  const toggleSelection = (mediaId: number) => {
    setSelectedIds((current) =>
      current.includes(mediaId)
        ? current.filter((id) => id !== mediaId)
        : [...current, mediaId]
    );
  };

  const handleSubmitSelection = async () => {
    if (selectedIds.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSubmitSelection(selectedIds);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const count = selectedIds.length;

  return createPortal(
    <div className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <IndexTabPanel
        ref={modalRef}
        size="sheet"
        tab="Add Titles"
        title={collectionName}
        onClose={onClose}
        className="ix-enter-rise h-[85vh] w-full max-w-5xl"
      >
        <div className="px-6 pt-4">
          <label className="ix-search">
            <Search size={17} className="shrink-0" aria-hidden="true" />
            <input
              autoFocus
              aria-label="Search your library"
              placeholder="Search your library to add multiple items..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>

        <div ref={resultsScrollRef} className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <VirtualizedCardGrid
            items={results}
            getItemKey={getMediaEntryKey}
            columns={{ base: 2, md: 4, lg: 5 }}
            gap={18}
            maxItemWidth={POSTER_MAX_ITEM_WIDTH}
            estimatedRowHeight={340}
            scrollContainerRef={resultsScrollRef}
            ariaLabel="Media search results"
            lightSource={castsCardLight}
            renderItem={(entry) => {
              const selectionIndex = selectedIds.indexOf(entry.id);
              const isSelected = selectionIndex >= 0;

              return (
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={entry.name}
                  aria-pressed={isSelected}
                  onClick={() => toggleSelection(entry.id)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggleSelection(entry.id);
                    }
                  }}
                  className={cn("ix-pick", isSelected && "is-on")}
                >
                  {/* The selection marker joins the card's own top-left stack so
                      it never covers the platinum or award chips. Its number is
                      the order the titles will be added in. */}
                  <MediaCard
                    entry={entry}
                    imagePriority="auto"
                    topLeftActions={
                      <div className="ix-pick-mark">
                        {isSelected ? selectionIndex + 1 : <Plus size={15} strokeWidth={2.4} />}
                      </div>
                    }
                  />
                </div>
              );
            }}
          />
          {results.length === 0 && (
            <div className="py-20 text-center text-[13.5px] text-white/40">
              {filteredEntries.length === 0 && excludedIds.length > 0
                ? "All available items are already in this collection"
                : "No media found"}
            </div>
          )}
        </div>

        <div className="flex min-h-[72px] items-center justify-between gap-4 px-6 pb-5 pt-3">
          {/* The queue, in the order it will be added. Click a cover to drop it. */}
          <div className="flex min-w-0 items-center gap-1.5">
            {selectedIds.slice(0, QUEUE_PREVIEW).map((id) => {
              const entry = entryById.get(id);
              if (!entry) return null;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleSelection(id)}
                  aria-label={`Remove ${entry.name} from the selection`}
                  className="group relative h-[45px] w-[30px] shrink-0 overflow-hidden rounded-[6px] shadow-[0_0_0_1px_rgba(255,255,255,0.12)] transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <CoverImage
                    path={entry.image_url}
                    variant="small"
                    priority="low"
                    alt=""
                    containerClassName="absolute inset-0"
                    imageClassName="h-full w-full object-cover"
                  />
                </button>
              );
            })}
            {count > QUEUE_PREVIEW && (
              <span className="ml-1 text-[12.5px] font-semibold tabular-nums text-white/45">
                +{count - QUEUE_PREVIEW}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleSubmitSelection()}
            disabled={count === 0 || isSubmitting}
            className="bf-submit shrink-0"
          >
            {isSubmitting ? "Adding…" : count > 0 ? `Add ${count} ${count === 1 ? "title" : "titles"}` : "Add titles"}
          </button>
        </div>
      </IndexTabPanel>
    </div>,
    document.body
  );
}
