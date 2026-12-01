import { useState, useEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Bookmark, CalendarDays, CalendarClock, Play, Search, Upload, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { cn } from "../lib/utils_ui";
import {
  getEntryTypeIcon,
  getTypeAccentHex,
  getVisibleEntryTypeOptions,
  parseGenres,
} from "../lib/media-config";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useCoverPalette } from "../lib/cover-palette";
import { getDaysUntil } from "../lib/dates";
import type { BacklogItem } from "../lib/db";
import {
  cancelCoverImport,
  commitCoverImport,
  stageCoverImport,
  type StagedCoverImport,
} from "../lib/image-service";
import { CoverImage } from "./CoverImage";
import { CoverSearchModal } from "./CoverSearchModal";
import { reportMutationError } from "./MutationErrorToast";
import { getCoverSearchAvailability } from "../lib/cover-search";

interface BacklogFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: { name: string; entry_type: string; genre: string | null; image_url: string | null; release_date: string | null; is_unreleased: boolean }) => void | Promise<void>;
  initialData?: BacklogItem | null;
}

/** Glow behind a cover with no palette (a freshly picked file, or no palette yet). */
const FALLBACK_GLOW = "rgba(255, 255, 255, 0.28)";

/** Adds comma-separated genres to a list, skipping blanks and repeats. */
const mergeGenres = (current: string[], text: string): string[] => {
  const next = [...current];
  for (const genre of parseGenres(text)) {
    if (!next.some((existing) => existing.toLowerCase() === genre.toLowerCase())) next.push(genre);
  }
  return next;
};

// Add or edit a backlog item. The cover leads: a poster-sized slot on the
// left shows the art (or the type and title until there is some), and the
// fields sit beside it. Where the item goes is chosen with the page's own
// section names, Up next or Coming, rather than a separate unreleased flag.
export function BacklogForm({ isOpen, onClose, onSave, initialData }: BacklogFormProps) {
  const [name, setName] = useState("");
  const [entryType, setEntryType] = useState("Movie");
  const [genres, setGenres] = useState<string[]>([]);
  const [genreDraft, setGenreDraft] = useState("");
  const [isUnreleased, setIsUnreleased] = useState(false);
  const [releaseDate, setReleaseDate] = useState("");
  const [previewImage, setPreviewImage] = useState("");
  const stagedCoverRef = useRef<StagedCoverImport | null>(null);
  const [existingImageUrl, setExistingImageUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCoverSearchOpen, setIsCoverSearchOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  // Only a saved cover has a palette. A newly picked one falls back to a
  // neutral glow until it is saved.
  const palette = useCoverPalette(previewImage ? null : existingImageUrl);

  useEffect(() => {
    if (isOpen) {
      stagedCoverRef.current = null;
      setGenreDraft("");
      if (initialData) {
        setName(initialData.name);
        setEntryType(initialData.entry_type);
        setGenres(parseGenres(initialData.genre));
        setIsUnreleased(initialData.status === 'unreleased');
        setReleaseDate(initialData.release_date || "");
        setExistingImageUrl(initialData.image_url);
        setPreviewImage("");
      } else {
        setName("");
        setEntryType("Movie");
        setGenres([]);
        setIsUnreleased(false);
        setReleaseDate("");
        setPreviewImage("");
        setExistingImageUrl(null);
      }
    }

    return () => {
      const staged = stagedCoverRef.current;
      stagedCoverRef.current = null;
      if (staged) {
        void cancelCoverImport(staged.token).catch((error) => {
          console.error('Failed to cancel staged backlog cover:', error);
        });
      }
    };
  }, [isOpen, initialData]);

  const handleImagePick = async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
      });
      if (file) {
        const path = file as string;
        if (path) {
          try {
            const nextStage = await stageCoverImport(path);
            const previous = stagedCoverRef.current;
            stagedCoverRef.current = nextStage;
            setPreviewImage(nextStage.previewUrl);
            if (previous) void cancelCoverImport(previous.token);
          } catch (err) {
            console.error("Failed to load preview for picked image:", err);
          }
        }
      }
    } catch (e) {
      console.error("Dialog failed:", e);
    }
  };

  // A cover picked in CoverSearchModal arrives pre-staged, exactly like a
  // manual file pick, so it flows through the same preview/commit path.
  const handleCoverStaged = (staged: StagedCoverImport) => {
    const previous = stagedCoverRef.current;
    stagedCoverRef.current = staged;
    setPreviewImage(staged.previewUrl);
    if (previous) void cancelCoverImport(previous.token);
  };

  // Genres are typed as chips: a comma or Enter turns the text into a chip,
  // and Backspace in an empty box takes the last one back off.
  const commitGenreDraft = () => {
    if (!genreDraft.trim()) return;
    setGenres((current) => mergeGenres(current, genreDraft));
    setGenreDraft("");
  };

  const handleGenreChange = (value: string) => {
    if (value.includes(",")) {
      const cut = value.lastIndexOf(",");
      setGenres((current) => mergeGenres(current, value.slice(0, cut)));
      setGenreDraft(value.slice(cut + 1).trimStart());
    } else {
      setGenreDraft(value);
    }
  };

  const handleGenreKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && genreDraft.trim()) {
      // Only swallow Enter when there is a chip to make; on an empty box it
      // submits the form as usual.
      event.preventDefault();
      commitGenreDraft();
    } else if (event.key === "Backspace" && genreDraft === "" && genres.length > 0) {
      event.preventDefault();
      setGenres((current) => current.slice(0, -1));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSaving(true);
    try {
      let finalImageUrl = existingImageUrl;

      if (stagedCoverRef.current) {
        const committed = await commitCoverImport(stagedCoverRef.current.token);
        stagedCoverRef.current = null;
        finalImageUrl = committed.imagePath;
      }

      // Text still in the genre box counts, even if it never became a chip.
      const finalGenres = mergeGenres(genres, genreDraft);

      await onSave({
        name: name.trim(),
        entry_type: entryType,
        genre: finalGenres.length > 0 ? finalGenres.join(", ") : null,
        image_url: finalImageUrl,
        release_date: isUnreleased ? (releaseDate || null) : null,
        is_unreleased: isUnreleased,
      });
    } catch (error) {
      // Same contract as EntryForm: report here (the host page's onSave
      // rejection lands in this catch) and keep the form open.
      console.error("Failed to save backlog item:", error);
      reportMutationError("Could not save this backlog item.", error);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const coverSearchAvailability = getCoverSearchAvailability(entryType);
  const canSearchCovers = coverSearchAvailability === "ready" || coverSearchAvailability === "needs-key";
  const hasCover = Boolean(previewImage || existingImageUrl);
  const TypeIcon = getEntryTypeIcon(entryType);
  const typeHex = getTypeAccentHex(entryType);
  const canSave = Boolean(name.trim()) && !isSaving;

  // Editing an in-progress item: the first option keeps it in progress
  // (handleAddSave only changes status when the unreleased choice changes).
  const inProgress = initialData?.status === "in_progress";
  const FirstIcon = inProgress ? Play : Bookmark;
  const firstLabel = inProgress ? "In progress" : "Up next";

  const daysUntilRelease = isUnreleased && releaseDate ? getDaysUntil(releaseDate) : null;
  const countdown =
    daysUntilRelease === null ? null : daysUntilRelease < 0 ? "Out" : daysUntilRelease === 0 ? "Today" : String(daysUntilRelease);

  // Portalled to <body> so a parent's `space-y-*` margin can't offset the
  // fixed overlay — see the note in EntryForm.
  return createPortal(
    <div className="bf-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md">
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={initialData ? `Edit ${initialData.name}` : "Add to Backlog"}
        className="bf-modal grid max-h-[calc(100vh-48px)] w-[780px] max-w-[calc(100vw-48px)] grid-cols-[236px_minmax(0,1fr)] gap-[30px] overflow-y-auto rounded-[26px] p-7"
      >
        {/* Cover */}
        <div>
          {hasCover ? (
            <div
              className="bf-cover"
              style={{ "--bf-glow": palette?.accent ?? FALLBACK_GLOW } as CSSProperties}
            >
              {previewImage ? (
                <img src={previewImage} alt="Cover" className="h-full w-full object-cover" />
              ) : (
                <CoverImage
                  path={existingImageUrl}
                  alt="Cover"
                  variant="card"
                  priority="high"
                  sizes="236px"
                  containerClassName="h-full w-full"
                  imageClassName="h-full w-full object-cover"
                />
              )}
              <div className="absolute inset-x-2.5 bottom-2.5 flex gap-1.5">
                {canSearchCovers && (
                  <button type="button" className="bf-cover-btn flex-1" onClick={() => setIsCoverSearchOpen(true)}>
                    <Search size={13} strokeWidth={2.4} />
                    Search
                  </button>
                )}
                <button type="button" className="bf-cover-btn flex-1" onClick={handleImagePick}>
                  <Upload size={13} strokeWidth={2.4} />
                  Replace
                </button>
              </div>
            </div>
          ) : (
            <div className="bf-slot" style={{ "--bf-type": typeHex } as CSSProperties}>
              <div className="flex flex-1 flex-col items-center justify-center gap-3">
                <TypeIcon size={44} strokeWidth={1.6} className="bf-slot-icon" />
                <span className="line-clamp-4 max-w-[180px] text-center text-[15px] font-bold leading-5 text-white/75">
                  {name.trim() || entryType}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {canSearchCovers && (
                  <button type="button" className="bf-slot-btn bf-slot-btn-primary" onClick={() => setIsCoverSearchOpen(true)}>
                    <Search size={13} strokeWidth={2.4} />
                    Search cover art
                  </button>
                )}
                <button type="button" className="bf-slot-btn" onClick={handleImagePick}>
                  <Upload size={13} strokeWidth={2.4} />
                  Choose a file
                </button>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col">
          <div className="flex items-center justify-between">
            <span className="bf-label">{initialData ? "Edit" : "Add to Backlog"}</span>
            <button type="button" onClick={onClose} aria-label="Close" className="bf-close">
              <X size={15} strokeWidth={2.4} />
            </button>
          </div>

          <label className="mt-2.5 block">
            <span className="sr-only">Title</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Title"
              className="bf-title"
              autoFocus
            />
          </label>

          <div className="mt-5">
            <div className="bf-label">Type</div>
            <div role="radiogroup" aria-label="Type" className="mt-2.5 grid grid-cols-4 gap-1.5">
              {getVisibleEntryTypeOptions().map((option) => {
                const Icon = getEntryTypeIcon(option.value);
                const selected = entryType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setEntryType(option.value)}
                    className={cn("bf-type", selected && "is-on")}
                    style={{ "--bf-type": getTypeAccentHex(option.value) } as CSSProperties}
                  >
                    <Icon size={16} className="shrink-0" />
                    <span className="truncate">{option.value}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5">
            <div className="bf-label" id="bf-genres-label">Genres</div>
            <div className="bf-genres mt-2.5" onClick={(event) => event.currentTarget.querySelector("input")?.focus()}>
              {genres.map((genre) => (
                <span key={genre} className="bf-chip">
                  {genre}
                  <button
                    type="button"
                    aria-label={`Remove ${genre}`}
                    onClick={() => setGenres((current) => current.filter((value) => value !== genre))}
                  >
                    <X size={11} strokeWidth={2.8} />
                  </button>
                </span>
              ))}
              <input
                type="text"
                aria-labelledby="bf-genres-label"
                value={genreDraft}
                onChange={(e) => handleGenreChange(e.target.value)}
                onKeyDown={handleGenreKeyDown}
                onBlur={commitGenreDraft}
                placeholder={genres.length > 0 ? "Add a genre" : "Add genres, separated by commas"}
                className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-[13px] text-white placeholder-gray-500 outline-none"
              />
            </div>
          </div>

          <div className="mt-5">
            <div className="bf-label">Goes in</div>
            <div role="radiogroup" aria-label="Section" className="mt-2.5 flex gap-2">
              <button
                type="button"
                role="radio"
                aria-checked={!isUnreleased}
                onClick={() => setIsUnreleased(false)}
                className={cn("bf-section", !isUnreleased && "is-on")}
              >
                <FirstIcon size={16} strokeWidth={2.2} fill={inProgress ? "currentColor" : "none"} />
                {firstLabel}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={isUnreleased}
                onClick={() => setIsUnreleased(true)}
                className={cn("bf-section bf-section-soon", isUnreleased && "is-on")}
              >
                <CalendarClock size={16} strokeWidth={2.2} />
                Coming
              </button>
            </div>
            {isUnreleased && (
              <div className="bf-release">
                <CalendarDays size={15} strokeWidth={2.2} className="shrink-0 text-sky-300" />
                <label className="flex-1">
                  <span className="sr-only">Release date (optional)</span>
                  <input
                    type="date"
                    value={releaseDate}
                    onChange={(e) => setReleaseDate(e.target.value)}
                    className="bf-date"
                  />
                </label>
                {countdown ? (
                  <span className="flex items-baseline gap-1 pr-2">
                    <span className="font-serif text-[26px] leading-none text-sky-100">{countdown}</span>
                    {daysUntilRelease !== null && daysUntilRelease > 0 && (
                      <span className="text-xs text-sky-300">{daysUntilRelease === 1 ? "day" : "days"}</span>
                    )}
                  </span>
                ) : (
                  <span className="pr-2 text-xs text-gray-500">No date yet</span>
                )}
              </div>
            )}
          </div>

          <div className="mt-auto flex justify-end gap-2 pt-6">
            <button type="button" onClick={onClose} className="bf-ghost">
              Cancel
            </button>
            <button type="submit" disabled={!canSave} className="bf-submit">
              {isSaving ? "Saving…" : initialData ? "Save" : "Add to Backlog"}
            </button>
          </div>
        </form>
      </div>

      {/* Remote cover-art picker (opt-in via Settings → Cover Art) */}
      <CoverSearchModal
        isOpen={isCoverSearchOpen}
        onClose={() => setIsCoverSearchOpen(false)}
        entryType={entryType}
        initialQuery={name}
        onStaged={handleCoverStaged}
      />
    </div>,
    document.body
  );
}
