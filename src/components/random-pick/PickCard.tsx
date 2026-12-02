import { CalendarDays, Clock, Eye, Layers, Pencil, Trophy, Tv } from "lucide-react";
import { useCoverPalette } from "../../lib/cover-palette";
import { formatDate } from "../../lib/dates";
import type { MediaEntry } from "../../lib/db";
import { getContextInfo } from "../../lib/entry-context";
import { getEntryTypeIcon, getTypeAccentHex, parseGenres } from "../../lib/media-config";
import { FALLBACK_ACCENT, FALLBACK_SHADOW } from "../../lib/poster-scrims";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { EntryFlags } from "../home/EntryFlags";
import type { MediaAward } from "../MediaCard";
import { ScoreRing } from "../ScoreRing";

interface PickCardProps {
  entry: MediaEntry;
  awards: MediaAward[];
  /** Height of the art; the stage shortens it in a short window. */
  artHeight: number;
  onDetails: () => void;
  onEdit: () => void;
  onImage: () => void;
  onOpenYear: () => void;
  onBack: () => void;
}

/**
 * The pick, lifted out of the wall: wide art with the score and title on it,
 * then who made it and when, its genres, the first lines of the notes, and
 * the ways onward. Tinted with the cover's own palette.
 */
export function PickCard({ entry, awards, artHeight, onDetails, onEdit, onImage, onOpenYear, onBack }: PickCardProps) {
  const palette = useCoverPalette(entry.image_url);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const accent = palette?.accent ?? FALLBACK_ACCENT;
  const TypeIcon = getEntryTypeIcon(entry.entry_type);
  const typeHex = getTypeAccentHex(entry.entry_type);
  const genres = parseGenres(entry.genre);
  const bylines = getContextInfo(entry).filter((info) => !info.badgeClass);
  const vnCompleted = getContextInfo(entry).some((info) => info.badgeClass);
  const date = entry.completion_date
    ? formatDate(entry.completion_date)
    : entry.year_completed != null
      ? String(entry.year_completed)
      : null;
  const byline = [
    ...bylines.map((info) => (info.lead ? `${info.lead} ${info.value}` : info.value)),
    date,
  ].filter(Boolean).join(" · ");
  const notes = entry.notes?.trim();
  const isShowLike = ["show", "k-drama", "anime"].includes((entry.entry_type ?? "").toLowerCase());
  const longTitle = entry.name.length > 34;

  return (
    <section
      aria-label={entry.name}
      className="rp-card"
      style={{
        background: shadow,
        boxShadow: `0 0 0 1px rgba(255,255,255,0.1), 0 50px 120px -30px rgba(0,0,0,0.95), 0 0 90px -20px color-mix(in srgb, ${accent} 45%, transparent)`,
      }}
    >
      <div className="rp-card-top" style={{ height: artHeight }}>
        <button
          type="button"
          className="rp-card-art"
          onClick={onImage}
          disabled={!entry.image_url}
          aria-label={entry.image_url ? `View image of ${entry.name}` : undefined}
        >
          {entry.image_url ? (
            <CoverImage
              path={entry.image_url}
              variant="hero"
              priority="high"
              sizes="760px"
              alt=""
              containerClassName="absolute inset-0"
              imageClassName="h-full w-full object-cover"
              imageStyle={{ objectPosition: "50% 45%" }}
              draggable={false}
            />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center" style={{ color: typeHex }}>
              <TypeIcon size={64} strokeWidth={1.5} />
            </span>
          )}
          <span
            aria-hidden="true"
            className="absolute inset-0"
            style={{ background: `linear-gradient(to top, ${shadow} 0%, ${shadow}8c 26%, ${shadow}00 52%)` }}
          />
        </button>
        {entry.review_score != null && (
          <ScoreRing score={entry.review_score} shadow={shadow} className="absolute right-5 top-5 h-[50px] w-[50px]" textClassName="text-lg" />
        )}
        <div className="rp-card-head">
          <div className="rp-card-type" style={{ color: typeHex }}>
            <TypeIcon size={14} strokeWidth={2.3} />
            {entry.entry_type}
          </div>
          <h2 className={cn("rp-card-title", longTitle && "is-long")}>{entry.name}</h2>
        </div>
      </div>

      <div className="rp-card-body">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 text-[14.5px] text-[#d1d1d6]">
          {byline && <span>{byline}</span>}
          <EntryFlags entry={entry} showPlatinum />
          {vnCompleted && <span className="font-semibold text-emerald-400">Completed</span>}
          {genres.slice(0, 4).map((genre) => (
            <span key={genre} className="rp-pill">
              {genre}
            </span>
          ))}
        </div>

        {(awards.length > 0 || entry.franchise || (isShowLike && entry.series) || entry.is_early_access === 1) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {awards.map((award) => (
              <span key={`${award.categoryName}:${award.year}`} className="rp-pill is-award">
                <Trophy size={12} />
                {award.categoryName} {award.year}
                {award.creditedPerson && <span className="font-normal text-amber-200/70">· {award.creditedPerson}</span>}
              </span>
            ))}
            {entry.franchise && (
              <span className="rp-pill">
                <Layers size={12} />
                {entry.franchise}
              </span>
            )}
            {isShowLike && entry.series && entry.series !== entry.franchise && (
              <span className="rp-pill">
                <Tv size={12} />
                {entry.series}
              </span>
            )}
            {entry.is_early_access === 1 && (
              <span className="rp-pill text-violet-300">
                <Clock size={12} />
                Early Access{entry.early_access_version ? `: ${entry.early_access_version}` : ""}
              </span>
            )}
          </div>
        )}

        {notes && <p className="rp-card-notes">“{notes}”</p>}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="button" className="rp-btn" onClick={onDetails}>
            <Eye size={14} />
            Details
          </button>
          <button type="button" className="rp-btn" onClick={onEdit}>
            <Pencil size={14} />
            Edit
          </button>
          {entry.year_completed != null && (
            <button type="button" className="rp-btn" onClick={onOpenYear}>
              <CalendarDays size={14} />
              Open in {entry.year_completed}
            </button>
          )}
          <span className="flex-1" />
          <button type="button" className="rp-btn is-round" onClick={onBack}>
            Back to the wall
          </button>
        </div>
      </div>
    </section>
  );
}
