import { useMemo } from "react";
import { Link } from "react-router";
import type { MediaEntry } from "../../lib/db";
import { useCoverPalette } from "../../lib/cover-palette";
import { coverFramingStyle, framedCoverSizing, parseCoverFraming } from "../../lib/cover-framing";
import { FALLBACK_SHADOW, PERFECT_FRAME, PLATINUM_FRAME, TOP_SCRIM, scrimGradient } from "../../lib/poster-scrims";
import { syncGlowPhase } from "../../lib/card-light";
import { formatDate } from "../../lib/dates";
import { getTypeAccentClass, getTypeBadgeStyle } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";
import { CoverImage, type CoverPriority } from "../CoverImage";
import { ScoreRing } from "../ScoreRing";
import { EntryFlags } from "./EntryFlags";

/** Shelf posters run from about 150px to 250px wide as the window grows. */
const SHELF_COVER_SIZES = "(min-width: 1600px) 250px, 200px";

interface HomePosterCardProps {
  entry: MediaEntry;
  /** Year View link that highlights the entry; null when it has no year. */
  to: string | null;
  priority?: CoverPriority;
  index: number;
}

/**
 * A slim poster for the Home shelf: the poster card's art, palette scrim,
 * score ring and 10/10 / Platinum frame, with only the type, title, date and
 * flag glyphs. The full card (bylines, genres, ⋯ menu) lives in Year View,
 * which a click opens on this entry.
 */
export function HomePosterCard({ entry, to, priority = "auto", index }: HomePosterCardProps) {
  const palette = useCoverPalette(entry.image_url);
  const framing = useMemo(() => parseCoverFraming(entry.cover_framing), [entry.cover_framing]);
  const coverSizing = framedCoverSizing(framing, SHELF_COVER_SIZES);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const typeBadge = getTypeBadgeStyle(entry.entry_type);
  const score = entry.review_score ?? null;
  const perfectTen = score === 10;
  const hasPlatinum = (entry.entry_type || "").toLowerCase().includes("game") && entry.is_platinum === 1;
  const special = perfectTen || hasPlatinum;

  const content = (
    <>
      {perfectTen ? (
        <>
          <div aria-hidden className="perfect-aura pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
          <div ref={syncGlowPhase} aria-hidden className="perfect-bloom pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
        </>
      ) : hasPlatinum ? (
        <div aria-hidden className="platinum-aura pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
      ) : null}

      <article
        className={cn(
          "relative aspect-[2/3] overflow-hidden transition-colors duration-500",
          special ? "rounded-[14px]" : "rounded-[15px]",
        )}
        style={{ backgroundColor: shadow, WebkitMaskImage: "-webkit-radial-gradient(white, black)" }}
      >
        <CoverImage
          path={entry.image_url}
          variant={coverSizing.variant}
          sizes={coverSizing.sizes}
          priority={priority}
          alt={entry.name}
          containerClassName="absolute inset-0 transition-transform duration-300 group-hover:scale-105"
          imageClassName="h-full w-full object-cover"
          imageStyle={coverFramingStyle(framing)}
        />
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: TOP_SCRIM }} />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{ background: scrimGradient(FALLBACK_SHADOW), opacity: palette ? 0 : 1 }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{ background: palette ? scrimGradient(palette.shadow) : "none", opacity: palette ? 1 : 0 }}
        />

        {score !== null && (
          <ScoreRing
            score={score}
            shadow={shadow}
            className="absolute right-2.5 top-2.5 z-10 h-[34px] w-[34px]"
            textClassName="text-[13px]"
          />
        )}

        <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1.5 p-3">
          <div className={cn("flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em]", getTypeAccentClass(entry.entry_type))}>
            {typeBadge.icon}
            <span className="truncate">{entry.entry_type}</span>
          </div>
          <h3 className="line-clamp-2 text-[15px] font-extrabold leading-[1.15] tracking-[-0.01em] text-white">
            {entry.name}
          </h3>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-medium tabular-nums text-white/65">
              {formatDate(entry.completion_date)}
            </span>
            <EntryFlags entry={entry} size={13} />
          </div>
        </div>
      </article>
    </>
  );

  const frameClass = cn(
    "home-rise group relative block rounded-2xl transition-transform duration-200 ease-out motion-safe:hover:-translate-y-1.5",
    special ? "p-[2px]" : "bg-white/10 p-px",
  );
  const frameStyle = {
    animationDelay: `${Math.min(index * 0.05, 0.35)}s`,
    ...(special ? { background: hasPlatinum ? PLATINUM_FRAME : PERFECT_FRAME } : {}),
  };

  return to ? (
    <Link to={to} className={frameClass} style={frameStyle}>
      {content}
    </Link>
  ) : (
    <div className={frameClass} style={frameStyle}>
      {content}
    </div>
  );
}
