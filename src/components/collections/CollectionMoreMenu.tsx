import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Layers, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useHoverTooltip } from "../HoverTooltip";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { cn } from "../../lib/utils_ui";

interface CollectionMoreMenuProps {
  canReorder: boolean;
  onEdit: () => void;
  onReorder: () => void;
  onEras: () => void;
  onDelete: () => void;
}

/** The collection header's ⋯: the less frequent actions, kept off the header. */
export function CollectionMoreMenu({ canReorder, onEdit, onReorder, onEras, onDelete }: CollectionMoreMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { bindTooltip } = useHoverTooltip();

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

  const run = (action: () => void) => () => {
    setIsOpen(false);
    action();
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={cn("reel-round", isOpen && "is-open")}
        {...bindTooltip("More")}
      >
        <MoreHorizontal size={18} strokeWidth={2.4} />
        <span className="sr-only">More</span>
      </button>

      {isOpen && (
        <div role="menu" className="reel-menu">
          <button role="menuitem" type="button" onClick={run(onEdit)} className="reel-menu-item">
            <Pencil size={15} />
            Edit collection
          </button>
          <button role="menuitem" type="button" disabled={!canReorder} onClick={run(onReorder)} className="reel-menu-item">
            <ArrowUpDown size={15} />
            Reorder
          </button>
          <button role="menuitem" type="button" onClick={run(onEras)} className="reel-menu-item">
            <Layers size={15} />
            Eras
          </button>
          <div className="mx-2 my-1 h-px bg-white/10" />
          <button role="menuitem" type="button" onClick={run(onDelete)} className="reel-menu-item is-danger">
            <Trash2 size={15} />
            Delete collection
          </button>
        </div>
      )}
    </div>
  );
}
