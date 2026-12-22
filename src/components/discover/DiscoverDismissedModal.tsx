import { useRef } from "react";
import { createPortal } from "react-dom";
import { RotateCcw } from "lucide-react";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { formatDateNoYear } from "../../lib/dates";
import type { DismissedItem, DismissReason } from "../../lib/discover";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { CoverImage } from "../CoverImage";
import { IndexTabCloseButton, IndexTabPanel } from "../IndexTabPanel";
import { DISMISS_REASON_LABELS } from "./DiscoverCard";

export function DiscoverDismissedModal({
  isOpen,
  items,
  onClose,
  onRestore,
}: {
  isOpen: boolean;
  items: DismissedItem[];
  onClose: () => void;
  onRestore: (item: DismissedItem) => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <IndexTabPanel
        ref={modalRef}
        tab="Dismissed"
        tone="amber"
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-2xl"
        panelClassName="flex max-h-[80vh] flex-col"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Dismissed recommendations ({items.length})
            </h2>
            <p className="mt-0.5 text-xs text-white/50">
              These stay hidden and inform your AI assistant. “Not now” titles come back on their own.
            </p>
          </div>
          <IndexTabCloseButton onClick={onClose} />
        </div>

        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {items.length === 0 ? (
            <p className="py-12 text-center text-sm text-white/45">
              Nothing dismissed yet. Use the clock or thumbs down on any card to hide it here.
            </p>
          ) : (
            <div className="space-y-2">
              {items.map((item) => {
                const TypeIcon = getEntryTypeIcon(item.entryType);
                const accent = getTypeAccentHex(item.entryType);
                const reasonKey = (
                  item.reason in DISMISS_REASON_LABELS ? item.reason : "not_interested"
                ) as DismissReason;
                return (
                  <div
                    key={`${item.provider}:${item.externalId}`}
                    className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5"
                  >
                    <CoverImage
                      path={item.posterUrl}
                      alt={item.title}
                      containerClassName="h-12 w-8 shrink-0 rounded-md bg-white/5"
                      imageClassName="h-full w-full object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">
                        {item.title}
                        {item.releaseYear != null && (
                          <span className="ml-1.5 text-xs font-normal text-white/45">
                            {item.releaseYear}
                          </span>
                        )}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-white/50">
                        <span className="inline-flex items-center gap-1" style={{ color: accent }}>
                          <TypeIcon size={11} />
                          {item.entryType}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/70">
                          {DISMISS_REASON_LABELS[reasonKey].label}
                        </span>
                        {item.returnsAt && <span>Back {formatDateNoYear(item.returnsAt)}</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="st-btn shrink-0"
                      onClick={() => onRestore(item)}
                    >
                      <RotateCcw size={13} />
                      Restore
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </IndexTabPanel>
    </div>,
    document.body,
  );
}
