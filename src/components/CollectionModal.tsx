import { useState, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { IndexTabCloseButton, IndexTabPanel } from "./IndexTabPanel";

interface CollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (name: string, desc: string) => void;
  initialName?: string;
  initialDesc?: string;
  mode?: "create" | "edit";
}

// Create or edit a collection. The name is typed straight into the title row,
// so the subject leads the panel the way it does in every index-tab dialog.
export function CollectionModal({ isOpen, onClose, onSubmit, initialName, initialDesc, mode = "create" }: CollectionModalProps) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const modalRef = useRef<HTMLDivElement>(null);
  const descId = useId();

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  useEffect(() => {
    if (isOpen) {
      setName(initialName ?? "");
      setDesc(initialDesc ?? "");
    }
  }, [isOpen, initialName, initialDesc]);

  if (!isOpen) return null;

  const isEdit = mode === "edit";

  // Portalled to <body> so a parent's `space-y-*` margin can't offset the
  // fixed overlay — see the note in EntryForm.
  return createPortal(
    <div className="bf-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <IndexTabPanel
        ref={modalRef}
        tab={isEdit ? "Edit Collection" : "New Collection"}
        className="ix-enter w-full max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(name, desc);
            onClose();
          }}
        >
          <div className="flex items-start gap-4 px-6 pt-6">
            <input
              autoFocus
              required
              aria-label="Collection name"
              className="ix-name"
              placeholder="e.g. Top 10 Movies of 2024"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <IndexTabCloseButton onClick={onClose} className="mt-1" />
          </div>

          <div className="px-6 pt-6">
            <label htmlFor={descId} className="bf-label">
              Description
            </label>
            <textarea
              id={descId}
              className="ix-field mt-2.5 h-28"
              placeholder="What makes this collection special?"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-end gap-2 px-6 pb-6 pt-6">
            <button type="button" onClick={onClose} className="bf-ghost">
              Cancel
            </button>
            <button type="submit" disabled={!name.trim()} className="bf-submit">
              {isEdit ? "Save Changes" : "Create Collection"}
            </button>
          </div>
        </form>
      </IndexTabPanel>
    </div>,
    document.body
  );
}
