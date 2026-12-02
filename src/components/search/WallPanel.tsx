import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import {
  CalendarDays,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Eye,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
  Trophy,
  Tv,
  X,
} from "lucide-react";
import { getCoverAspect } from "../../lib/cover-aspect";
import { useCoverPalette } from "../../lib/cover-palette";
import { formatDate } from "../../lib/dates";
import { dbService, type EntryCardSummary, type MediaEntry } from "../../lib/db";
import { getContextInfo } from "../../lib/entry-context";
import { getEntryTypeIcon, getReplayTerm, getTypeAccentHex, parseGenres } from "../../lib/media-config";
import { FALLBACK_SHADOW } from "../../lib/poster-scrims";
import type { SearchFilters } from "../../lib/search/filters";
import { fallbackAspect, type WallGroup } from "../../lib/search/wall";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import type { MediaAward } from "../MediaCard";
import type { MediaCardDialogKind } from "../MediaCardDialogs";
import { ScoreRing } from "../ScoreRing";
import type { ChipGroup } from "./PictureChips";

const loadDialogs = () => import("../MediaCardDialogs");
const LazyMediaCardDialogs = lazy(loadDialogs);

/** The cover's box height; its width follows the cover's own shape. */
const COVER_HEIGHT = 292;

const materialize = (entry: EntryCardSummary): MediaEntry => ({ ...entry, description: null, notes: null });

/** #rrggbb mixed toward white by `amount` (0–1). */
function lighten(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(c + (255 - c) * amount);
  };
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

interface WallPanelProps {
  group: WallGroup;
  /** Centre of the opened cover, from the panel's left edge; the notch points at it. */
  notchX: number;
  awardsMap: ReadonlyMap<number, MediaAward[]>;
  filters: SearchFilters;
  canStep: boolean;
  onToggleChip: (group: ChipGroup, value: string) => void;
  onEdit: (entry: MediaEntry) => void;
  onDelete: (id: number) => void;
  onNavigateToParent: (parentEntryId: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

/**
 * A cover opened in place: the art large on the left, and on the right every
 * time it was logged. Picking a log points the actions (Edit, Details and the
 * rest) at that log. The panel takes its tint from the cover's own palette.
 */
export function WallPanel({
  group,
  notchX,
  awardsMap,
  filters,
  canStep,
  onToggleChip,
  onEdit,
  onDelete,
  onNavigateToParent,
  onPrev,
  onNext,
  onClose,
}: WallPanelProps) {
  const navigate = useNavigate();
  const { bindTooltip } = useHoverTooltip();
  const [activeId, setActiveId] = useState(group.logs[0].id);
  const [dialog, setDialog] = useState<{ kind: MediaCardDialogKind; entry: MediaEntry } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = group.logs.find((log) => log.id === activeId) ?? group.logs[0];
  const coverPath = active.image_url ?? group.lead.image_url;
  const palette = useCoverPalette(coverPath);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const top = lighten(shadow, 0.06);
  const TypeIcon = getEntryTypeIcon(active.entry_type);
  const typeHex = getTypeAccentHex(active.entry_type);
  const coverWidth = Math.round(
    Math.min(560, Math.max(180, COVER_HEIGHT * getCoverAspect(coverPath, fallbackAspect(active.entry_type)))),
  );
  const genres = parseGenres(active.genre);
  const awards = awardsMap.get(active.id) ?? [];
  const bylines = getContextInfo(active);
  const isGame = (active.entry_type ?? "").toLowerCase().includes("game");
  const expansionCount = isGame && typeof active.expansion_count === "number" ? active.expansion_count : 0;
  const multi = group.logs.length > 1;

  // Escape closes the panel; open dialogs and the menu sit above it on the stack.
  useEscapeToClose(true, onClose);
  useEscapeToClose(menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    if (!menuOpen) return;
    void loadDialogs();
    const handlePointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  }, [menuOpen]);

  const detail = async () => (await dbService.getEntryById(active.id)) ?? materialize(active);
  const openYear = (log: EntryCardSummary) => {
    if (log.year_completed == null) return;
    navigate(`/year/${log.year_completed}?highlight=${log.id}&type=${encodeURIComponent(log.entry_type || "")}`);
  };
  const openDialog = (kind: MediaCardDialogKind, entry: MediaEntry) => {
    setMenuOpen(false);
    setDialog({ kind, entry });
  };

  const franchiseOn = active.franchise ? filters.franchises.includes(active.franchise) : false;
  const seriesOn = active.series ? filters.series.includes(active.series) : false;
  const showSeries = Boolean(active.series) && active.series !== active.franchise;

  return (
    <section
      aria-label={active.name}
      className="sr-panel"
      style={{
        background: `linear-gradient(180deg, ${top}, ${shadow}8c)`,
        gridTemplateColumns: `minmax(160px, ${coverWidth}px) minmax(300px, 1fr)`,
      }}
    >
      <span aria-hidden="true" className="sr-notch" style={{ left: notchX - 11, background: top }} />

      <button
        type="button"
        className="sr-panel-art"
        onClick={() => coverPath && openDialog("image", materialize(active))}
        disabled={!coverPath}
        aria-label={coverPath ? `View image of ${active.name}` : undefined}
        style={{ backgroundColor: shadow }}
      >
        {coverPath ? (
          <CoverImage
            path={coverPath}
            variant="hero"
            priority="high"
            sizes={`${coverWidth}px`}
            alt=""
            containerClassName="absolute inset-0"
            imageClassName="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center" style={{ color: typeHex }}>
            <TypeIcon size={56} strokeWidth={1.5} />
          </span>
        )}
      </button>

      <div className="flex min-w-0 flex-col">
        <div className="sr-panel-type pr-[118px]" style={{ color: typeHex }}>
          <TypeIcon size={13} strokeWidth={2.3} />
          {active.entry_type}
        </div>
        <h2 className="sr-panel-title pr-[118px]">{active.name}</h2>

        {(bylines.length > 0 || active.parent_name || expansionCount > 0) && (
          <p className="sr-panel-byline">
            {bylines.map((info) => (
              <span key={info.label} className={cn(info.badgeClass && "font-semibold text-emerald-400")}>
                {info.lead && <span className="text-white/55">{info.lead} </span>}
                {info.value}
              </span>
            ))}
            {active.parent_name && active.parent_entry_id != null && (
              <button
                type="button"
                onClick={() => onNavigateToParent(active.parent_entry_id as number)}
                className="sr-panel-link"
              >
                Expansion for {active.parent_name}
              </button>
            )}
            {expansionCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("media:open-expansions", { detail: { parentId: active.id, parentName: active.name } }),
                  )
                }
                className="sr-panel-link"
              >
                {expansionCount} DLC
              </button>
            )}
          </p>
        )}

        <div role={multi ? "radiogroup" : undefined} aria-label={multi ? "Logs" : undefined} className="sr-logs">
          {group.logs.map((log) => {
            const replay = getReplayTerm(log.entry_type).label;
            const isActive = log.id === active.id;
            return (
              <div key={log.id} className={cn("sr-log", multi && isActive && "is-active")}>
                <button
                  type="button"
                  role={multi ? "radio" : undefined}
                  aria-checked={multi ? isActive : undefined}
                  disabled={!multi}
                  onClick={() => setActiveId(log.id)}
                  className="sr-log-pick"
                >
                  <span className="sr-log-date">
                    {log.completion_date
                      ? formatDate(log.completion_date)
                      : log.year_completed != null
                        ? String(log.year_completed)
                        : "No date"}
                  </span>
                  {log.platform && <span className="truncate text-[#a1a1a6]">{log.platform}</span>}
                  {log.is_rewatch === 1 && (
                    <span className="sr-log-replay">
                      <RotateCcw size={13} strokeWidth={2.5} />
                      {replay}
                    </span>
                  )}
                  {log.own_local_copy === 1 && (
                    <span className="inline-flex text-emerald-400" {...bindTooltip("Own Local Copy", { variant: "label" })}>
                      <Check size={14} strokeWidth={2.25} aria-label="Own local copy" />
                    </span>
                  )}
                  {log.has_subtitles === 1 && (
                    <span className="inline-flex text-orange-400" {...bindTooltip("Subtitles", { variant: "label" })}>
                      <Captions size={14} aria-label="Subtitles" />
                    </span>
                  )}
                  {log.is_platinum === 1 && isGame && (
                    <span className="inline-flex text-cyan-200" {...bindTooltip("Platinum / 100% Completed", { variant: "label", tone: "cyan" })}>
                      <Trophy size={14} aria-label="Platinum" />
                    </span>
                  )}
                </button>
                {log.review_score != null && (
                  <ScoreRing score={log.review_score} shadow={top} className="h-[30px] w-[30px]" textClassName="text-xs" />
                )}
                {log.year_completed != null && (
                  <button type="button" onClick={() => openYear(log)} className="sr-btn is-small">
                    Open in {log.year_completed}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {(genres.length > 0 || awards.length > 0) && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {awards.map((award) => (
              <span key={`${award.categoryName}:${award.year}`} className="sr-award">
                <Trophy size={12} />
                {award.categoryName} {award.year}
                {award.creditedPerson && <span className="font-normal text-amber-200/70">· {award.creditedPerson}</span>}
              </span>
            ))}
            {genres.map((genre) => (
              <span key={genre} className="sr-genre">
                {genre}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
          <button type="button" className="sr-btn" onClick={() => void detail().then(onEdit)}>
            <Pencil size={14} />
            Edit
          </button>
          <button
            type="button"
            className="sr-btn"
            onMouseEnter={() => void loadDialogs()}
            onClick={() => void detail().then((entry) => openDialog("details", entry))}
          >
            <Eye size={14} />
            Details
          </button>
          {active.franchise && (
            <button
              type="button"
              aria-pressed={franchiseOn}
              className={cn("sr-btn", franchiseOn && "is-on")}
              onClick={() => onToggleChip("franchises", active.franchise as string)}
              {...bindTooltip(franchiseOn ? "Show every franchise" : "Only this franchise", { variant: "label" })}
            >
              <Layers size={14} />
              {active.franchise}
            </button>
          )}
          {showSeries && (
            <button
              type="button"
              aria-pressed={seriesOn}
              className={cn("sr-btn", seriesOn && "is-on")}
              onClick={() => onToggleChip("series", active.series as string)}
              {...bindTooltip(seriesOn ? "Show every series" : "Only this series", { variant: "label" })}
            >
              <Tv size={14} />
              {active.series}
            </button>
          )}
          <div ref={menuRef} className="relative">
            <button
              type="button"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className={cn("sr-btn is-icon", menuOpen && "is-on")}
              onClick={() => setMenuOpen((current) => !current)}
            >
              <MoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <div role="menu" className="sr-menu">
                <button type="button" role="menuitem" className="sr-menu-item" onClick={() => openDialog("image", materialize(active))}>
                  <ImageIcon size={15} />
                  View Image
                </button>
                {active.image_url && (
                  <button type="button" role="menuitem" className="sr-menu-item" onClick={() => openDialog("cover", materialize(active))}>
                    <Crop size={15} />
                    Adjust Cover
                  </button>
                )}
                <button type="button" role="menuitem" className="sr-menu-item" onClick={() => openDialog("duplicates", materialize(active))}>
                  <Copy size={15} />
                  Find Duplicates
                </button>
                {active.year_completed != null && (
                  <button type="button" role="menuitem" className="sr-menu-item" onClick={() => { setMenuOpen(false); openYear(active); }}>
                    <CalendarDays size={15} />
                    Open in {active.year_completed}
                  </button>
                )}
                <button type="button" role="menuitem" className="sr-menu-item is-danger" onClick={() => openDialog("delete", materialize(active))}>
                  <Trash2 size={15} />
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sr-panel-nav">
        {canStep && (
          <>
            <button type="button" onClick={onPrev} aria-label="Previous" className="sr-round">
              <ChevronLeft size={15} strokeWidth={2.4} />
            </button>
            <button type="button" onClick={onNext} aria-label="Next" className="sr-round">
              <ChevronRight size={15} strokeWidth={2.4} />
            </button>
          </>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="sr-round">
          <X size={14} strokeWidth={2.8} />
        </button>
      </div>

      {dialog && (
        <Suspense fallback={<DialogFallback />}>
          <LazyMediaCardDialogs
            dialog={dialog.kind}
            entry={dialog.entry}
            onClose={() => setDialog(null)}
            onConfirmDelete={() => onDelete(dialog.entry.id)}
          />
        </Suspense>
      )}
    </section>
  );
}

function DialogFallback() {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>,
    document.body,
  );
}
