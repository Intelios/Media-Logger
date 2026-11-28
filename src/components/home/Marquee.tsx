import { Star } from "lucide-react";
import type { MediaEntry } from "../../lib/db";
import { useCoverPalette } from "../../lib/cover-palette";
import { getContextInfo } from "../../lib/entry-context";
import { FALLBACK_SHADOW, sideScrimGradient } from "../../lib/poster-scrims";
import { formatDate } from "../../lib/dates";
import { getTypeAccentClass, getTypeBadgeStyle } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { ScoreRing } from "../ScoreRing";
import { EntryFlags } from "./EntryFlags";

/**
 * The featured entry's art as the Home backdrop: the hero derivative filling
 * the marquee, with a palette-tinted scrim on the left for the details. The
 * palette layer fades in over a neutral one, so a late palette never snaps.
 * One per featured entry, so a shuffle crossfades art and tint together.
 */
export function MarqueeArt({ entry }: { entry: MediaEntry }) {
  const palette = useCoverPalette(entry.image_url);

  return (
    <div className="absolute inset-0">
      {entry.image_url ? (
        <CoverImage
          path={entry.image_url}
          alt=""
          variant="hero"
          priority="high"
          sizes="100vw"
          containerClassName="absolute inset-0"
          imageClassName="home-marquee-drift h-full w-full object-cover object-[50%_30%]"
        />
      ) : (
        <div aria-hidden className="home-marquee-empty absolute inset-0" />
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{ background: sideScrimGradient(FALLBACK_SHADOW), opacity: palette ? 0 : 1 }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{ background: palette ? sideScrimGradient(palette.shadow) : "none", opacity: palette ? 1 : 0 }}
      />
    </div>
  );
}

/** Eyebrow, title and the poster card's details for the featured entry. */
export function FeaturedDetails({ entry }: { entry: MediaEntry }) {
  const palette = useCoverPalette(entry.image_url);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const typeBadge = getTypeBadgeStyle(entry.entry_type);
  const score = entry.review_score ?? null;
  const bylines = getContextInfo(entry).filter((item) => item.lead);

  return (
    <div className="flex min-w-0 flex-col items-start gap-3.5">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em] text-amber-400">
        <Star size={13} className="fill-current" />
        <span>Featured</span>
        {entry.completion_date && (
          <span className="ml-1 text-[13px] font-semibold normal-case tracking-normal tabular-nums text-white/70">
            {formatDate(entry.completion_date)}
          </span>
        )}
      </div>

      <h2 className="home-marquee-title line-clamp-2 font-extrabold text-white">{entry.name}</h2>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-white/80">
        {score !== null && <ScoreRing score={score} shadow={shadow} className="h-[38px] w-[38px]" />}
        <span className={cn("inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em]", getTypeAccentClass(entry.entry_type))}>
          {typeBadge.icon}
          {entry.entry_type}
        </span>
        {bylines.map((item) => (
          <span key={item.label} className="min-w-0 truncate">
            <span className="text-white/60">{item.lead}</span>{" "}
            <span className="font-semibold text-white">{item.value}</span>
          </span>
        ))}
        <EntryFlags entry={entry} size={16} showPlatinum />
      </div>
    </div>
  );
}
