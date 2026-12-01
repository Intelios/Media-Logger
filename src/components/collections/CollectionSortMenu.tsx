import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Check, ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils_ui";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import {
  COLLECTION_SORT_OPTIONS,
  getCollectionSortLabel,
  type CollectionSortMode,
} from "../../lib/collections/sorting";

interface CollectionSortMenuProps {
  mode: CollectionSortMode;
  onChange: (mode: CollectionSortMode) => void;
}

/**
 * Sort picker for the Collections index. Follows the MultiSelectFilter dropdown
 * idiom (anchored panel, close on outside mousedown) rather than a native
 * <select>, which can't be themed to match the rest of the header.
 */
export function CollectionSortMenu({ mode, onChange }: CollectionSortMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEscapeToClose(isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(open => !open)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={cn("reel-sort", isOpen && "is-open")}
      >
        <ArrowUpDown size={14} className="text-[#8e8e93]" />
        {getCollectionSortLabel(mode)}
        <ChevronDown size={14} className={cn("text-[#8e8e93] transition-transform duration-300", isOpen && "rotate-180")} />
      </button>

      {isOpen && (
        <div
          role="menu"
          className="reel-menu w-64 space-y-0.5"
        >
          {COLLECTION_SORT_OPTIONS.map(option => {
            const isActive = option.mode === mode;
            return (
              <button
                key={option.mode}
                role="menuitemradio"
                aria-checked={isActive}
                onClick={() => {
                  onChange(option.mode);
                  setIsOpen(false);
                }}
                className={cn(
                  "w-full flex items-start justify-between gap-2 px-3 py-2 rounded-[9px] text-[13.5px] transition-colors text-left",
                  isActive ? "bg-white/[0.06] text-white font-semibold" : "text-[#e5e5ea] hover:bg-white/[0.08]"
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate">{option.label}</span>
                  <span
                    className={cn(
                      "block text-xs mt-0.5",
                      isActive ? "text-[#98989f]" : "text-[#8e8e93]"
                    )}
                  >
                    {option.hint}
                  </span>
                </span>
                {isActive && <Check size={14} className="mt-0.5 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
