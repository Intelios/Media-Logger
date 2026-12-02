import { useState, useEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Plus, Trash2, ChevronUp, ChevronDown } from "lucide-react";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useHoverTooltip } from "./HoverTooltip";
import { IndexTabPanel } from "./IndexTabPanel";
import type { Era } from "../lib/collections-logic";

interface ErasModalProps {
  isOpen: boolean;
  /** The collection the eras belong to, shown as the panel's title. */
  collectionName?: string;
  eras: Era[];
  onClose: () => void;
  onSave: (eras: Era[]) => Promise<void>;
}

// Pleasant defaults for newly-added eras. Cycles through these so adjacent eras
// rarely collide before the user picks their own hex.
const ERA_PALETTE = ["#0EA5E9", "#F59E0B", "#10B981", "#EC4899", "#8B5CF6", "#EF4444"];

const rowTransition = { type: "spring", stiffness: 420, damping: 36 } as const;

let tempIdCounter = -1;
const nextTempId = () => --tempIdCounter;

/** A row washed in its era's colour from the swatch side. */
function eraRowStyle(color: string): CSSProperties {
  return {
    background: `linear-gradient(90deg, color-mix(in srgb, ${color} 14%, transparent), rgba(255, 255, 255, 0.03) 62%)`,
  };
}

export function ErasModal({ isOpen, collectionName, eras, onClose, onSave }: ErasModalProps) {
  const [localEras, setLocalEras] = useState<Era[]>([]);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(ERA_PALETTE[0]);
  const [saving, setSaving] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const { bindTooltip } = useHoverTooltip();
  const reducedMotion = useReducedMotion();

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (isOpen) {
      setLocalEras(eras.map(e => ({ ...e })));
      setNewName("");
      setNewColor(ERA_PALETTE[eras.length % ERA_PALETTE.length]);
    }
  }, [isOpen, eras]);

  if (!isOpen) return null;

  const updateEra = (id: number, patch: Partial<Era>) => {
    setLocalEras(prev => prev.map(e => (e.id === id ? { ...e, ...patch } : e)));
  };

  const moveEra = (index: number, delta: number) => {
    setLocalEras(prev => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const addEra = () => {
    const name = newName.trim();
    if (!name) return;
    setLocalEras(prev => [
      ...prev,
      {
        id: nextTempId(),
        collection_id: prev[0]?.collection_id ?? 0,
        name,
        color: newColor,
        sort_order: prev.length,
        created_date: new Date().toISOString(),
      },
    ]);
    setNewName("");
    setNewColor(ERA_PALETTE[(localEras.length + 1) % ERA_PALETTE.length]);
  };

  const removeEra = (id: number) => {
    setLocalEras(prev => prev.filter(e => e.id !== id));
  };

  const handleSave = async () => {
    const cleaned = localEras.filter(e => e.name.trim() !== "");
    if (cleaned.length === 0) return;
    setSaving(true);
    try {
      await onSave(cleaned);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const layoutTransition = reducedMotion ? { duration: 0 } : rowTransition;

  return createPortal(
    <div className="bf-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <IndexTabPanel
        ref={modalRef}
        tab="Eras"
        title={collectionName}
        onClose={onClose}
        className="ix-enter w-full max-w-lg"
        panelClassName="flex max-h-[85vh] flex-col"
      >
        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-1 pt-4">
          <ul className="flex flex-col gap-2">
            <AnimatePresence initial={false} mode="popLayout">
              {localEras.map((era, index) => (
                <motion.li
                  key={era.id}
                  layout={reducedMotion ? false : "position"}
                  initial={reducedMotion ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.97 }}
                  transition={layoutTransition}
                  className="ix-row py-2 pl-3 pr-2"
                  style={eraRowStyle(era.color)}
                >
                  <label
                    className="ix-swatch"
                    style={{ background: era.color, "--ix-swatch": era.color } as CSSProperties}
                    {...bindTooltip("Choose color")}
                  >
                    <input
                      type="color"
                      value={era.color}
                      onChange={(e) => updateEra(era.id, { color: e.target.value })}
                      aria-label={`Color for ${era.name || "era"}`}
                    />
                  </label>

                  <input
                    value={era.name}
                    onChange={(e) => updateEra(era.id, { name: e.target.value })}
                    aria-label="Era name"
                    className="min-w-0 flex-1 bg-transparent text-[14.5px] font-semibold text-white outline-none placeholder:text-white/30"
                    placeholder="Era name"
                  />

                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => moveEra(index, -1)}
                      disabled={index === 0}
                      aria-label="Move up"
                      className="ix-icon"
                      {...bindTooltip("Move up")}
                    >
                      <ChevronUp size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveEra(index, 1)}
                      disabled={index === localEras.length - 1}
                      aria-label="Move down"
                      className="ix-icon"
                      {...bindTooltip("Move down")}
                    >
                      <ChevronDown size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeEra(era.id)}
                      aria-label="Delete era"
                      className="ix-icon is-danger"
                      {...bindTooltip("Delete era")}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>

          {/* The next era, waiting to be named. */}
          <motion.div
            layout={reducedMotion ? false : "position"}
            transition={layoutTransition}
            className="ix-row is-draft mt-2 py-2 pl-3 pr-2"
          >
            <label
              className="ix-swatch"
              style={{ background: newColor, "--ix-swatch": newColor } as CSSProperties}
              {...bindTooltip("Choose color")}
            >
              <input
                type="color"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                aria-label="Color for the new era"
              />
            </label>
            <input
              autoFocus={localEras.length === 0}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addEra();
              }}
              aria-label="New era name"
              className="min-w-0 flex-1 bg-transparent text-[14.5px] font-semibold text-white outline-none placeholder:font-medium placeholder:text-white/35"
              placeholder="New era name"
            />
            <button type="button" onClick={addEra} disabled={!newName.trim()} className="ix-pill is-accent">
              <Plus size={15} strokeWidth={2.4} />
              Add
            </button>
          </motion.div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 pb-5 pt-4">
          <button type="button" onClick={onClose} className="bf-ghost">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || localEras.length === 0}
            className="bf-submit"
          >
            {saving ? "Saving…" : "Save Eras"}
          </button>
        </div>
      </IndexTabPanel>
    </div>,
    document.body
  );
}
