import { useState, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Calendar, Captions, Check, CircleCheck, Clock, Crop, Puzzle, RotateCcw, Search, Trophy, Upload, X, type LucideIcon } from "lucide-react";
import { open } from '@tauri-apps/plugin-dialog';
import type { MediaEntry, AutocompleteOptions } from "../lib/db";
import { dbService } from "../lib/db";
import { cn } from "../lib/utils_ui";
import {
  getEntryTypeIcon,
  getReplayTerm,
  getTypeAccentHex,
  getVisibleEntryTypeOptions,
  mergeGenres,
  parseGenres,
} from "../lib/media-config";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useCoverPalette } from "../lib/cover-palette";
import { AutocompleteInput } from "./AutocompleteInput";
import { WinnerPicker } from "./WinnerPicker";
import { reportMutationError } from "./MutationErrorToast";
import { useHoverTooltip } from "./HoverTooltip";
import { RatingDial } from "./RatingDial";
import {
  cancelCoverImport,
  commitCoverImport,
  stageCoverImport,
  type StagedCoverImport,
} from "../lib/image-service";
import { CoverImage } from "./CoverImage";
import { CoverSearchModal } from "./CoverSearchModal";
import { CoverFramingDialog } from "./CoverFramingDialog";
import { coverFramingStyle, framedCoverSizing, parseCoverFraming, serializeCoverFraming } from "../lib/cover-framing";
import { getCoverSearchAvailability, type CoverCandidate } from "../lib/cover-search";
import { recordDiscoverEntryLink } from "../lib/discover";
import { formatDate, getLocalDateDaysAgo, getLocalTodayDate } from "../lib/dates";

interface EntryFormProps {
  initialData?: MediaEntry | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Partial<MediaEntry>) => void | number | Promise<void | number>;
}

type FlagKey = "is_rewatch" | "own_local_copy" | "has_subtitles" | "is_platinum" | "is_early_access" | "is_expansion" | "is_completed";
type TextFieldKey = "platform" | "franchise" | "series" | "author" | "artist" | "director" | "actress" | "update_version";

interface FlagSpec {
  key: FlagKey;
  label: string;
  Icon: LucideIcon;
  /** The flag's colour when on; the same colours as the poster card's glyphs. */
  color: string;
  platinum?: boolean;
}

interface TextFieldSpec {
  key: TextFieldKey;
  label: string;
  placeholder: string;
  suggestions?: string[];
  multiValue?: boolean;
}

/** Glow behind a cover with no palette (a freshly picked file, or no palette yet). */
const FALLBACK_GLOW = "rgba(255, 255, 255, 0.28)";

/** Sizes a textarea to its text, so it never scrolls inside itself. */
const fitToContent = (textarea: HTMLTextAreaElement) => {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
};

// Add or edit an entry, laid out as two pages. The left page is what the
// entry is: its type (one bar across the top), the cover, the title, the
// type's own fields, every flag in one group, and genres. The right page is
// the log of it: the completion date, the rating dial, and the description
// and notes side by side.
export function EntryForm({ initialData, isOpen, onClose, onSave }: EntryFormProps) {
  const [formData, setFormData] = useState<Partial<MediaEntry>>({});
  const [previewImage, setPreviewImage] = useState<string>("");
  const [, setStagedCover] = useState<StagedCoverImport | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isParentPickerOpen, setIsParentPickerOpen] = useState(false);
  const [isCoverSearchOpen, setIsCoverSearchOpen] = useState(false);
  const [isFramingOpen, setIsFramingOpen] = useState(false);
  const [parentImage, setParentImage] = useState<string | null>(null);
  const [genreDraft, setGenreDraft] = useState("");
  const [typeMarker, setTypeMarker] = useState<{ left: number; width: number } | null>(null);
  const [markerReady, setMarkerReady] = useState(false);
  const stagedCoverRef = useRef<StagedCoverImport | null>(null);
  const [suggestions, setSuggestions] = useState<AutocompleteOptions>({
    platforms: [],
    franchises: [],
    series: [],
    authors: [],
    artists: [],
    directors: [],
    actresses: [],
    genres: [],
  });
  const modalRef = useRef<HTMLDivElement>(null);
  const typeBarRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const { bindTooltip } = useHoverTooltip();

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  // Only a saved cover has a palette. A newly picked one falls back to a
  // neutral glow until it is saved.
  const palette = useCoverPalette(previewImage ? null : formData.image_url);

  // Load lightweight autocomplete suggestions from the DB instead of fetching
  // the entire entries table.
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;

    dbService.getAutocompleteOptions()
      .then((options) => {
        if (!cancelled) {
          setSuggestions(options);
        }
      })
      .catch((error) => {
        console.error("Failed to load autocomplete options:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      stagedCoverRef.current = null;
      setStagedCover(null);
      setIsFramingOpen(false);
      setGenreDraft("");
      setParentImage(null);

      if (initialData) {
        setFormData({
          ...initialData,
          is_rewatch: initialData.is_rewatch ?? 0,
          own_local_copy: initialData.own_local_copy ?? 0,
          has_subtitles: initialData.has_subtitles ?? 0,
          is_platinum: initialData.is_platinum ?? 0,
          is_completed: initialData.is_completed ?? 0,
          is_early_access: initialData.is_early_access ?? 0,
          early_access_version: initialData.early_access_version ?? null,
          is_expansion: initialData.is_expansion ?? 0,
          parent_entry_id: initialData.parent_entry_id ?? null,
        });
        setPreviewImage("");
      } else {
        setFormData({
          entry_type: "Movie",
          review_score: null,
          is_rewatch: 0,
          own_local_copy: 0,
          has_subtitles: 0,
          is_platinum: 0,
          is_completed: 0,
          is_early_access: 0,
          early_access_version: null,
          is_expansion: 0,
          parent_entry_id: null,
          completion_date: getLocalTodayDate()
        });
        setPreviewImage("");
      }
    } else {
      setMarkerReady(false);
      setTypeMarker(null);
    }

    return () => {
      const staged = stagedCoverRef.current;
      stagedCoverRef.current = null;
      if (staged) {
        void cancelCoverImport(staged.token).catch((error) => {
          console.error('Failed to cancel staged cover:', error);
        });
      }
    };
  }, [isOpen, initialData]);

  const handleImagePick = async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
      });

      if (file) {
        const path = file as string;
        if (path) {
          try {
            const nextStage = await stageCoverImport(path);
            const previous = stagedCoverRef.current;
            stagedCoverRef.current = nextStage;
            setStagedCover(nextStage);
            setPreviewImage(nextStage.previewUrl);
            // The old framing was chosen for the old art.
            setFormData(prev => ({ ...prev, cover_framing: null }));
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
  const pickedCoverCandidateRef = useRef<CoverCandidate | null>(null);
  const handleCoverStaged = (staged: StagedCoverImport, candidate?: CoverCandidate) => {
    const previous = stagedCoverRef.current;
    stagedCoverRef.current = staged;
    pickedCoverCandidateRef.current = candidate ?? null;
    setStagedCover(staged);
    setPreviewImage(staged.previewUrl);
    setFormData(prev => ({ ...prev, cover_framing: null }));
    if (previous) void cancelCoverImport(previous.token);
  };

  // Resolve the linked base game when an existing expansion is opened for
  // editing, so the Base game row shows its name and cover, not a bare id.
  useEffect(() => {
    let cancelled = false;
    if (isOpen && initialData?.parent_entry_id) {
      dbService.getEntryById(initialData.parent_entry_id)
        .then((parent) => {
          if (!cancelled && parent) {
            setParentImage(parent.image_url ?? null);
            setFormData(prev => (prev.parent_name ? prev : { ...prev, parent_name: parent.name }));
          }
        })
        .catch(() => { /* non-fatal: the row just shows no name until reopened */ });
    }
    return () => { cancelled = true; };
  }, [isOpen, initialData]);

  // The type bar's highlight is measured from the chosen button, because each
  // type is as wide as its name needs; it follows the bar if the window resizes.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const bar = typeBarRef.current;
    if (!bar) return;

    const measure = () => {
      const selected = bar.querySelector<HTMLElement>('[aria-checked="true"]');
      setTypeMarker(selected ? { left: selected.offsetLeft, width: selected.offsetWidth } : null);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [isOpen, formData.entry_type]);

  // The highlight jumps into place when the form opens and only slides after that.
  useEffect(() => {
    if (!isOpen || !typeMarker || markerReady) return;
    const frame = requestAnimationFrame(() => setMarkerReady(true));
    return () => cancelAnimationFrame(frame);
  }, [isOpen, typeMarker, markerReady]);

  // The title grows with its text, so a long name shows in full. It re-fits
  // when it is retyped, when its width changes, and once the font has loaded.
  useLayoutEffect(() => {
    if (titleRef.current) fitToContent(titleRef.current);
  }, [isOpen, formData.name]);

  useEffect(() => {
    const title = titleRef.current;
    if (!isOpen || !title) return;
    const observer = new ResizeObserver(() => fitToContent(title));
    observer.observe(title);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) fitToContent(title);
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [isOpen]);

  // Adding starts in the title. Editing focuses the sheet itself; otherwise the
  // focus trap would land on the first type and ring it beside the real one.
  const isEditing = Boolean(initialData?.id);
  useEffect(() => {
    if (isOpen && isEditing) modalRef.current?.focus({ preventScroll: true });
  }, [isOpen, isEditing]);

  const genres = useMemo(() => parseGenres(formData.genre ?? null), [formData.genre]);

  const setGenres = (next: string[]) => {
    setFormData(prev => ({ ...prev, genre: next.length > 0 ? next.join(", ") : null }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name?.trim() || isSaving) return;
    setIsSaving(true);

    if (formData.is_expansion === 1 && formData.parent_entry_id != null) {
      if (formData.parent_entry_id === initialData?.id) {
        reportMutationError("An expansion cannot be its own parent game.");
        setIsSaving(false);
        return;
      }
    }

    try {
      let finalImageUrl = formData.image_url;

      if (stagedCoverRef.current) {
        const committed = await commitCoverImport(stagedCoverRef.current.token);
        stagedCoverRef.current = null;
        setStagedCover(null);
        finalImageUrl = committed.imagePath;
      }

      let yearCompleted = formData.year_completed;
      if (formData.completion_date) {
        yearCompleted = parseInt(formData.completion_date.split('-')[0]);
      }

      // Text still in the genre box counts, even if it never became a chip.
      const finalGenres = mergeGenres(genres, genreDraft);

      const savedId = await onSave({
        ...formData,
        genre: finalGenres.length > 0 ? finalGenres.join(", ") : null,
        image_url: finalImageUrl,
        year_completed: yearCompleted
      });
      const resolvedEntryId = typeof savedId === "number" ? savedId : initialData?.id;
      const picked = pickedCoverCandidateRef.current;
      pickedCoverCandidateRef.current = null;
      if (resolvedEntryId != null && picked && formData.entry_type) {
        const parsedYear = picked.subtitle && /^\d{4}$/.test(picked.subtitle.trim())
          ? Number.parseInt(picked.subtitle.trim(), 10)
          : null;
        void recordDiscoverEntryLink({
          entryId: resolvedEntryId,
          entryType: formData.entry_type,
          externalId: picked.id,
          title: picked.title,
          releaseYear: parsedYear,
        });
      }
      onClose();
    } catch (err) {
      // EntryForm is the single user-facing reporter for entry save failures:
      // every host page's onSave rejection lands here, so the page handlers
      // must not swallow (see Layout.handleEntryCreated). onClose() is skipped
      // so the form stays open and the user's input is preserved.
      console.error("Error in submit:", err);
      reportMutationError("Could not save this entry.", err);
    } finally {
      setIsSaving(false);
    }
  };

  const updateField = (key: keyof MediaEntry, value: unknown) => {
    setFormData(prev => {
      const next = { ...prev, [key]: value } as Partial<MediaEntry>;

      // Platform, Franchise, Platinum, Early Access, and Expansion apply only to games.
      if (key === "entry_type" && value !== "Game") {
        next.platform = null;
        next.franchise = null;
        next.is_platinum = 0;
        next.is_early_access = 0;
        next.early_access_version = null;
        next.is_expansion = 0;
        next.parent_entry_id = null;
      }

      // Completed and Update Version apply only to Adult Visual Novels.
      if (key === "entry_type" && value !== "Adult Visual Novel") {
        next.is_completed = 0;
        next.update_version = null;
      }

      // Series applies only to Show, K-Drama, and Anime.
      if (key === "entry_type" && !["Show", "K-Drama", "Anime"].includes(value as string)) {
        next.series = null;
      }

      // Author applies only to books.
      if (key === "entry_type" && value !== "Book") {
        next.author = null;
      }

      // Artist applies only to albums.
      if (key === "entry_type" && value !== "Album") {
        next.artist = null;
      }

      // Studio (director) and Actress apply only to JAV.
      if (key === "entry_type" && value !== "JAV") {
        next.director = null;
        next.actress = null;
      }

      return next;
    });
  };

  // Genres are typed as chips: a comma or Enter turns the text into a chip,
  // picking a suggestion adds it straight away, and Backspace in an empty box
  // takes the last one back off.
  const commitGenreDraft = () => {
    if (!genreDraft.trim()) return;
    setGenres(mergeGenres(genres, genreDraft));
    setGenreDraft("");
  };

  const handleGenreChange = (value: string) => {
    if (value.includes(",")) {
      const cut = value.lastIndexOf(",");
      setGenres(mergeGenres(genres, value.slice(0, cut)));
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
      setGenres(genres.slice(0, -1));
    }
  };

  const coverFraming = useMemo(() => parseCoverFraming(formData.cover_framing), [formData.cover_framing]);
  const previewSizing = framedCoverSizing(coverFraming, "300px");

  if (!isOpen) return null;

  const entryType = formData.entry_type ?? "Movie";
  const typeOptions = getVisibleEntryTypeOptions();
  const typeHex = getTypeAccentHex(entryType);
  const TypeIcon = getEntryTypeIcon(entryType);
  const coverSearchAvailability = getCoverSearchAvailability(formData.entry_type);
  const canSearchCovers = coverSearchAvailability === "ready" || coverSearchAvailability === "needs-key";
  const hasCover = Boolean(previewImage || formData.image_url);
  const isGame = entryType === "Game";
  const isAdultVisualNovel = entryType === "Adult Visual Novel";
  const canSave = Boolean(formData.name?.trim()) && !isSaving;
  const today = getLocalTodayDate();
  const yesterday = getLocalDateDaysAgo(1);

  const textFields: TextFieldSpec[] = [];
  if (isGame) {
    textFields.push(
      { key: "platform", label: "Platform", placeholder: "PC, PS5, Switch…", suggestions: suggestions.platforms },
      { key: "franchise", label: "Franchise", placeholder: "Zelda, Mario, Final Fantasy…", suggestions: suggestions.franchises },
    );
  } else if (entryType === "Book") {
    textFields.push({ key: "author", label: "Author", placeholder: "Author name…", suggestions: suggestions.authors });
  } else if (entryType === "Album") {
    textFields.push({ key: "artist", label: "Artist", placeholder: "Artist name…", suggestions: suggestions.artists });
  } else if (["Show", "K-Drama", "Anime"].includes(entryType)) {
    textFields.push({ key: "series", label: "Series", placeholder: "Breaking Bad, Stranger Things, One Piece…", suggestions: suggestions.series });
  } else if (entryType === "JAV") {
    textFields.push(
      { key: "director", label: "Studio", placeholder: "Studio name…", suggestions: suggestions.directors },
      { key: "actress", label: "Actress", placeholder: "Actress name…", suggestions: suggestions.actresses, multiValue: true },
    );
  } else if (isAdultVisualNovel) {
    textFields.push({ key: "update_version", label: "Version / Update", placeholder: "v1.0, Update 5…" });
  }

  const flags: FlagSpec[] = [
    { key: "is_rewatch", label: getReplayTerm(entryType).label, Icon: RotateCcw, color: "#fbbf24" },
    { key: "own_local_copy", label: "Local copy", Icon: Check, color: "#34d399" },
    { key: "has_subtitles", label: "Subtitles", Icon: Captions, color: "#fb923c" },
  ];
  if (isGame) {
    flags.push(
      { key: "is_platinum", label: "Platinum", Icon: Trophy, color: "#67e8f9", platinum: true },
      { key: "is_early_access", label: "Early Access", Icon: Clock, color: "#a78bfa" },
      { key: "is_expansion", label: "Expansion / DLC", Icon: Puzzle, color: "#38bdf8" },
    );
  }
  if (isAdultVisualNovel) {
    flags.push({ key: "is_completed", label: "Completed", Icon: CircleCheck, color: "#34d399" });
  }

  const genreSuggestions = suggestions.genres.filter(
    (genre) => !genres.some((chosen) => chosen.toLowerCase() === genre.toLowerCase()),
  );

  return createPortal(
    <div className="bf-overlay fixed inset-0 z-50 overflow-auto bg-black/70 backdrop-blur-md">
      <div className="flex min-h-full items-center justify-center p-6">
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-label={isEditing ? `Edit ${initialData?.name ?? "entry"}` : "Add Entry"}
          tabIndex={-1}
          className="ef-modal"
        >
          <form onSubmit={handleSubmit} className="ef-sheet">
            {/* Left page: what the entry is */}
            <div className="ef-page">
              <div className="ef-typebar">
                <div ref={typeBarRef} role="radiogroup" aria-label="Type" className="ef-typebar-track">
                  {typeMarker && (
                    <span
                      aria-hidden
                      className={cn("ef-type-marker", markerReady && "is-ready")}
                      style={{ left: typeMarker.left, width: typeMarker.width, "--ef-type": typeHex } as CSSProperties}
                    />
                  )}
                  {typeOptions.map(({ value }) => {
                    const Icon = getEntryTypeIcon(value);
                    const selected = entryType === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updateField("entry_type", value)}
                        className={cn("ef-type", selected && "is-on", value === "Adult Visual Novel" && "can-wrap")}
                        style={{ "--ef-type": getTypeAccentHex(value) } as CSSProperties}
                      >
                        <Icon size={17} className="shrink-0" />
                        <span>{value}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ef-body">
                {/* Cover */}
                <div className="min-w-0">
                  {hasCover ? (
                    <>
                      <div className="ef-cover" style={{ "--ef-glow": palette?.accent ?? FALLBACK_GLOW } as CSSProperties}>
                        {previewImage ? (
                          <img src={previewImage} className="h-full w-full object-cover" style={coverFramingStyle(coverFraming)} alt="Cover" />
                        ) : (
                          <CoverImage
                            path={formData.image_url}
                            alt="Cover"
                            variant={previewSizing.variant}
                            priority="high"
                            sizes={previewSizing.sizes}
                            containerClassName="h-full w-full"
                            imageClassName="h-full w-full object-cover"
                            imageStyle={coverFramingStyle(coverFraming)}
                          />
                        )}
                      </div>
                      <div className={cn("ef-cover-tools", canSearchCovers && "has-search")}>
                        {canSearchCovers && (
                          <button type="button" className="ef-tool ef-tool-primary" onClick={() => setIsCoverSearchOpen(true)}>
                            <Search size={13} strokeWidth={2.4} />
                            Search
                          </button>
                        )}
                        <button type="button" className="ef-tool" onClick={handleImagePick}>
                          <Upload size={13} strokeWidth={2.4} />
                          Replace
                        </button>
                        <button
                          type="button"
                          aria-label="Adjust framing"
                          className="ef-tool"
                          onClick={() => setIsFramingOpen(true)}
                          {...bindTooltip("Adjust framing", { variant: "label" })}
                        >
                          <Crop size={14} strokeWidth={2.4} />
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="ef-slot" style={{ "--ef-type": typeHex } as CSSProperties}>
                      <div className="flex flex-1 flex-col items-center justify-center gap-4">
                        <TypeIcon size={56} strokeWidth={1.5} className="ef-slot-icon" />
                        <span className="line-clamp-4 max-w-[230px] text-center text-[17px] font-bold leading-[23px] text-white/75">
                          {formData.name?.trim() || entryType}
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

                {/* Title, the type's own fields, every flag, genres */}
                <div className="ef-fields">
                  <label className="block">
                    <span className="sr-only">Title</span>
                    <textarea
                      ref={titleRef}
                      required
                      rows={1}
                      autoFocus={!isEditing}
                      value={formData.name || ""}
                      onChange={e => updateField("name", e.target.value.replace(/[\r\n]+/g, " "))}
                      onKeyDown={e => {
                        // A title is one line: Enter saves, as it would in a plain text box.
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.currentTarget.form?.requestSubmit();
                        }
                      }}
                      placeholder="Title"
                      className="ef-title"
                    />
                  </label>

                  {textFields.length > 0 && (
                    <div className={cn("ef-field-grid", textFields.length > 1 && "is-pair")}>
                      {textFields.map((field) => (
                        <label key={field.key} className="block min-w-0">
                          <span className="ef-label">{field.label}</span>
                          {field.suggestions ? (
                            <AutocompleteInput
                              value={(formData[field.key] as string | null | undefined) || ""}
                              onChange={v => updateField(field.key, v)}
                              suggestions={field.suggestions}
                              multiValue={field.multiValue}
                              placeholder={field.placeholder}
                              className="ef-input"
                            />
                          ) : (
                            <input
                              type="text"
                              value={(formData[field.key] as string | null | undefined) || ""}
                              onChange={e => updateField(field.key, e.target.value)}
                              placeholder={field.placeholder}
                              className="ef-input"
                            />
                          )}
                        </label>
                      ))}
                    </div>
                  )}

                  <div role="group" aria-label="Flags" className="ef-flags">
                    {flags.map(({ key, label, Icon, color, platinum }) => {
                      const on = formData[key] === 1;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="switch"
                          aria-checked={on}
                          onClick={() => updateField(key, on ? 0 : 1)}
                          className={cn("ef-flag", on && "is-on", platinum && "is-platinum")}
                          style={{ "--ef-flag": color } as CSSProperties}
                        >
                          <Icon size={15} className="shrink-0" />
                          <span className="ef-flag-label">{label}</span>
                          <span className="ef-flag-dot">{on && <Check size={10} strokeWidth={3.6} />}</span>
                        </button>
                      );
                    })}
                  </div>

                  {isGame && formData.is_early_access === 1 && (
                    <label className="ef-reveal block">
                      <span className="ef-label ef-label-early">Version / Build / Date</span>
                      <input
                        type="text"
                        value={formData.early_access_version || ""}
                        onChange={e => updateField("early_access_version", e.target.value)}
                        placeholder="v0.9.2, Build 1423, Jan 2026…"
                        className="ef-input ef-input-early"
                      />
                    </label>
                  )}

                  {isGame && formData.is_expansion === 1 && (
                    <div className="ef-reveal">
                      <span className="ef-label ef-label-dlc">Base game</span>
                      {formData.parent_entry_id != null ? (
                        <div className="ef-parent">
                          {parentImage && (
                            <CoverImage
                              path={parentImage}
                              alt=""
                              variant="small"
                              sizes="24px"
                              containerClassName="h-9 w-6 shrink-0 overflow-hidden rounded"
                              imageClassName="h-full w-full object-cover"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-sky-100">
                            {formData.parent_name ?? "—"}
                          </span>
                          <button type="button" className="ef-parent-change" onClick={() => setIsParentPickerOpen(true)}>
                            Change
                          </button>
                          <button
                            type="button"
                            aria-label="Unlink base game"
                            className="ef-parent-unlink"
                            onClick={() => {
                              updateField("parent_entry_id", null);
                              setParentImage(null);
                            }}
                          >
                            <X size={13} strokeWidth={2.4} />
                          </button>
                        </div>
                      ) : (
                        <button type="button" className="ef-parent-pick" onClick={() => setIsParentPickerOpen(true)}>
                          Pick a base game…
                        </button>
                      )}
                    </div>
                  )}

                  <span className="ef-label mt-4" id="ef-genres-label">Genres</span>
                  <div className="ef-genres" onClick={(event) => event.currentTarget.querySelector("input")?.focus()}>
                    {genres.map((genre) => (
                      <span key={genre} className="bf-chip">
                        {genre}
                        <button type="button" aria-label={`Remove ${genre}`} onClick={() => setGenres(genres.filter((value) => value !== genre))}>
                          <X size={11} strokeWidth={2.8} />
                        </button>
                      </span>
                    ))}
                    <div className="ef-genre-entry">
                      <AutocompleteInput
                        value={genreDraft}
                        onChange={handleGenreChange}
                        onSelect={(genre) => {
                          setGenres(mergeGenres(genres, genre));
                          setGenreDraft("");
                        }}
                        onKeyDown={handleGenreKeyDown}
                        onBlur={commitGenreDraft}
                        suggestions={genreSuggestions}
                        placeholder={genres.length > 0 ? "Add a genre" : "Action, Sci-Fi, Drama…"}
                        ariaLabel="Genres"
                        className="ef-genre-field"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right page: the log of it */}
            <div className="ef-page ef-page-log">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <span className="ef-label">Completion date</span>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {/* The long date is what shows; the native picker sits invisibly over it. */}
                    <label className="ef-date">
                      <span className={cn(!formData.completion_date && "text-white/40")}>
                        {formData.completion_date ? formatDate(formData.completion_date) : "No date"}
                      </span>
                      <Calendar size={16} strokeWidth={2.2} className="shrink-0 text-[#8e8e93]" />
                      <input
                        type="date"
                        aria-label="Completion date"
                        value={formData.completion_date || ""}
                        onChange={e => updateField("completion_date", e.target.value)}
                        onClick={e => {
                          try {
                            e.currentTarget.showPicker();
                          } catch {
                            /* the picker opens on its own where showPicker isn't available */
                          }
                        }}
                        className="ef-date-input"
                      />
                    </label>
                    {[
                      { label: "Today", date: today },
                      { label: "Yesterday", date: yesterday },
                    ].map(({ label, date }) => (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={formData.completion_date === date}
                        className={cn("ef-quick", formData.completion_date === date && "is-on")}
                        onClick={() => updateField("completion_date", date)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="button" onClick={onClose} aria-label="Close" className="bf-close shrink-0">
                  <X size={15} strokeWidth={2.4} />
                </button>
              </div>

              <div className="ef-dial">
                <RatingDial value={formData.review_score ?? null} onChange={value => updateField("review_score", value)} />
              </div>

              <div className="ef-words">
                <label className="ef-word">
                  <span className="ef-label">Description</span>
                  <textarea
                    value={formData.description || ""}
                    onChange={e => updateField("description", e.target.value)}
                    placeholder="Summary or details about this entry…"
                    className="ef-text"
                  />
                </label>
                <label className="ef-word">
                  <span className="ef-label">Notes</span>
                  <textarea
                    value={formData.notes || ""}
                    onChange={e => updateField("notes", e.target.value)}
                    placeholder="Your personal thoughts or notes…"
                    className="ef-text"
                  />
                </label>
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={onClose} className="bf-ghost">
                  Cancel
                </button>
                <button type="submit" disabled={!canSave} className="bf-submit">
                  {isSaving ? "Saving…" : isEditing ? "Save" : "Add Entry"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Remote cover-art picker (opt-in via Settings → Cover Art) */}
      <CoverSearchModal
        isOpen={isCoverSearchOpen}
        onClose={() => setIsCoverSearchOpen(false)}
        entryType={entryType}
        initialQuery={formData.name ?? ""}
        onStaged={handleCoverStaged}
      />

      {/* Framing is saved with the entry, so a freshly picked cover can be
          framed before it is committed. */}
      {isFramingOpen && hasCover && (
        <CoverFramingDialog
          name={formData.name || "Untitled"}
          path={formData.image_url}
          src={previewImage || undefined}
          initial={coverFraming}
          onCancel={() => setIsFramingOpen(false)}
          onSave={(framing) => {
            updateField("cover_framing", serializeCoverFraming(framing));
            setIsFramingOpen(false);
          }}
        />
      )}

      {/* Parent base-game picker (Expansion / DLC link) */}
      <WinnerPicker
        isOpen={isParentPickerOpen}
        onClose={() => setIsParentPickerOpen(false)}
        mode="single"
        title="Pick a base game"
        searchPlaceholder="Search games..."
        excludedIds={initialData?.id != null ? [initialData.id] : []}
        entryFilter={(entry) => entry.entry_type === "Game" && entry.is_expansion !== 1}
        onSelect={(mediaId) => {
          dbService.getEntryById(mediaId)
            .then((parent) => {
              setParentImage(parent?.image_url ?? null);
              setFormData(prev => ({ ...prev, parent_entry_id: mediaId, parent_name: parent?.name ?? null }));
            })
            .catch(() => {
              setParentImage(null);
              setFormData(prev => ({ ...prev, parent_entry_id: mediaId, parent_name: null }));
            });
          setIsParentPickerOpen(false);
        }}
      />
    </div>,
    document.body
  );
}
