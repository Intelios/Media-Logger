import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Search, Star, X } from "lucide-react";
import { dbService, type EntryCardSummary } from "../../lib/db";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { CoverImage } from "../CoverImage";
import { IndexTabCloseButton, IndexTabPanel } from "../IndexTabPanel";
import { cn } from "../../lib/utils_ui";

export interface SelectedSeed {
  id: number;
  name: string;
  entryType: string;
  score: number | null;
}

const MAX_SEEDS = 3;
const DISCOVERABLE_TYPES = ["Movie", "Show", "K-Drama", "Anime", "Game"];

export function DiscoverSeedPickerModal({
  isOpen,
  initialSelected,
  onClose,
  onApply,
}: {
  isOpen: boolean;
  initialSelected: SelectedSeed[];
  onClose: () => void;
  onApply: (seeds: SelectedSeed[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<EntryCardSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<SelectedSeed[]>(initialSelected);
  const modalRef = useRef<HTMLDivElement>(null);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (isOpen) {
      setSelected(initialSelected);
      setQuery("");
    }
  }, [isOpen, initialSelected]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void dbService
        .searchEntriesPaged({
          query: query.trim() || undefined,
          entryTypes: DISCOVERABLE_TYPES,
          platforms: [],
          actresses: [],
          directors: [],
          authors: [],
          franchises: [],
          series: [],
        })
        .then((page) => {
          if (cancelled) return;
          setResults(page.items.slice(0, 40));
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query.trim() ? 160 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, query]);

  if (!isOpen) return null;

  const toggleSeed = (entry: EntryCardSummary) => {
    const exists = selected.some((s) => s.id === entry.id);
    if (exists) {
      setSelected((prev) => prev.filter((s) => s.id !== entry.id));
      return;
    }
    if (selected.length >= MAX_SEEDS) return;
    setSelected((prev) => [
      ...prev,
      {
        id: entry.id,
        name: entry.name,
        entryType: entry.entry_type ?? "Movie",
        score: entry.review_score,
      },
    ]);
  };

  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <IndexTabPanel
        ref={modalRef}
        tab="Pick Seeds"
        tone="sky"
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-2xl"
        panelClassName="flex max-h-[82vh] flex-col"
      >
        <div className="flex items-center gap-3 px-5 pt-5">
          <label className="ix-search flex-1">
            <Search size={16} className="shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your library to pick 1–3 seed titles…"
              aria-label="Search library for seed titles"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <IndexTabCloseButton onClick={onClose} />
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 pt-3">
          <span className="text-xs text-white/45">
            Selected ({selected.length}/{MAX_SEEDS}):
          </span>
          {selected.length === 0 ? (
            <span className="text-xs text-white/35">Pick up to 3 favorites to triangulate.</span>
          ) : (
            selected.map((seed) => (
              <button
                key={seed.id}
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/15"
                onClick={() => setSelected((prev) => prev.filter((s) => s.id !== seed.id))}
              >
                <span className="max-w-[180px] truncate">{seed.name}</span>
                <X size={12} />
              </button>
            ))
          )}
        </div>

        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-white/45">
              <Loader2 size={18} className="animate-spin" />
            </div>
          ) : results.length === 0 ? (
            <p className="py-10 text-center text-sm text-white/45">
              No matching movies, shows, anime, or games found.
            </p>
          ) : (
            <div className="space-y-1.5">
              {results.map((entry) => {
                const isSelected = selected.some((s) => s.id === entry.id);
                const disabled = !isSelected && selected.length >= MAX_SEEDS;
                const TypeIcon = getEntryTypeIcon(entry.entry_type);
                const accent = getTypeAccentHex(entry.entry_type);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleSeed(entry)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition",
                      isSelected
                        ? "border-white/25 bg-white/[0.1]"
                        : "border-white/[0.06] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.05]",
                      disabled && "cursor-not-allowed opacity-40",
                    )}
                  >
                    <CoverImage
                      path={entry.image_url}
                      variant="small"
                      alt={entry.name}
                      containerClassName="h-11 w-8 shrink-0 rounded-md bg-white/5"
                      imageClassName="h-full w-full object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{entry.name}</p>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-white/50">
                        <span className="inline-flex items-center gap-1" style={{ color: accent }}>
                          <TypeIcon size={11} />
                          {entry.entry_type}
                        </span>
                        {entry.year_completed && <span>· {entry.year_completed}</span>}
                        {entry.review_score != null && (
                          <span className="inline-flex items-center gap-0.5 text-amber-300/90">
                            · <Star size={10} className="fill-amber-400 text-amber-400" />
                            {entry.review_score}
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                        isSelected
                          ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-300"
                          : "border-white/15 text-transparent",
                      )}
                    >
                      <Check size={12} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] px-5 py-3.5">
          <button type="button" className="st-btn is-quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="bf-submit"
            disabled={selected.length === 0}
            onClick={() => {
              onApply(selected);
              onClose();
            }}
          >
            Use {selected.length || ""} {selected.length === 1 ? "seed" : "seeds"}
          </button>
        </div>
      </IndexTabPanel>
    </div>,
    document.body,
  );
}
