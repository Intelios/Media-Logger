import { Link } from "react-router";
import { Trophy } from "lucide-react";
import type { MediaEntry } from "../../lib/db";
import type { MediaAward } from "../MediaCard";
import { getContextInfo } from "../../lib/entry-context";
import { useCoverPalette } from "../../lib/cover-palette";
import { FALLBACK_ACCENT, FALLBACK_SHADOW, sideScrimGradient } from "../../lib/poster-scrims";
import { formatDate, getYearsAgo } from "../../lib/dates";
import { getTypeAccentClass, getTypeBadgeStyle } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { ScoreRing } from "../ScoreRing";
import { useHoverTooltip } from "../HoverTooltip";
import { EntryFlags } from "./EntryFlags";

function yearsAgoLabel(date: string | null): string {
  const years = getYearsAgo(date);
  if (years === null) return "";
  if (years <= 0) return "Today";
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

interface OnThisDayCardProps {
  entry: MediaEntry;
  awards?: MediaAward[];
  /** Year View link that highlights the entry; null when it has no year. */
  to: string | null;
  index: number;
}

/**
 * A wide memory card: the art fills it, a palette-tinted scrim carries the
 * text on the left, and the gap in years leads.
 */
export function OnThisDayCard({ entry, awards = [], to, index }: OnThisDayCardProps) {
  const { bindTooltip } = useHoverTooltip();
  const palette = useCoverPalette(entry.image_url);
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const accent = palette?.accent ?? FALLBACK_ACCENT;
  const typeBadge = getTypeBadgeStyle(entry.entry_type);
  const score = entry.review_score ?? null;
  const byline = getContextInfo(entry).find((item) => item.lead);
  const hasFlags = entry.is_rewatch === 1 || entry.has_subtitles === 1 || entry.own_local_copy === 1
    || ((entry.entry_type || "").toLowerCase().includes("game") && entry.is_platinum === 1);

  const content = (
    <>
      <CoverImage
        path={entry.image_url}
        variant="card"
        sizes="(min-width: 1600px) 640px, 520px"
        alt=""
        containerClassName="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.04]"
        imageClassName="h-full w-full object-cover object-[60%_35%]"
      />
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

      <div className="absolute right-3.5 top-3.5 z-10 flex items-center gap-2">
        {awards.length > 0 && (
          <span
            {...bindTooltip(
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                  <Trophy size={12} />
                  <span>Awards Won</span>
                </div>
                <ul className="space-y-1">
                  {awards.map((award, i) => (
                    <li key={i} className="text-xs text-gray-200">
                      {award.categoryName}
                      {award.creditedPerson && <span className="text-gray-400"> — {award.creditedPerson}</span>}
                      <span className="ml-1 text-amber-400/70">({award.year})</span>
                    </li>
                  ))}
                </ul>
              </div>,
              {
                width: 192,
                className: "rounded-xl p-3",
                style: { borderColor: "color-mix(in srgb, #f59e0b 30%, var(--color-border))" },
              },
            )}
            className="inline-flex items-center gap-[5px] rounded-full bg-amber-400 px-[9px] py-1 text-[10px] font-bold text-amber-950 shadow-[0_4px_14px_rgba(245,158,11,0.4)]"
          >
            <Trophy size={11} strokeWidth={2.25} />
            {awards.length > 1 ? `${awards.length} awards` : awards[0].categoryName}
          </span>
        )}
        {score !== null && <ScoreRing score={score} shadow={shadow} className="h-[38px] w-[38px]" />}
      </div>

      <div className="absolute inset-y-0 left-0 z-10 flex w-[58%] flex-col justify-between py-5 pl-6 pr-2">
        <div>
          <div className="text-[1.75rem] font-extrabold leading-tight tracking-[-0.02em] text-white">
            {yearsAgoLabel(entry.completion_date)}
          </div>
          <div className="text-[13px] font-semibold transition-colors duration-500" style={{ color: accent }}>
            {formatDate(entry.completion_date)}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className={cn("flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em]", getTypeAccentClass(entry.entry_type))}>
            {typeBadge.icon}
            <span className="truncate">{entry.entry_type}</span>
          </div>
          <h3 className="line-clamp-2 text-lg font-extrabold leading-[1.15] tracking-[-0.01em] text-white">
            {entry.name}
          </h3>
          {(byline || hasFlags) && (
            <div className="flex items-center gap-2.5 text-xs text-white/60">
              {byline && (
                <span className="truncate">
                  {byline.lead} <span className="font-semibold text-white">{byline.value}</span>
                </span>
              )}
              <EntryFlags entry={entry} size={13} showPlatinum />
            </div>
          )}
        </div>
      </div>
    </>
  );

  const className = "home-rise group relative block h-[13.5rem] overflow-hidden rounded-[18px] shadow-[0_18px_36px_rgba(0,0,0,0.35)] transition-transform duration-200 ease-out motion-safe:hover:-translate-y-1";
  const style = { backgroundColor: shadow, animationDelay: `${Math.min(index * 0.06, 0.3)}s` };

  return to ? (
    <Link to={to} className={className} style={style}>
      {content}
    </Link>
  ) : (
    <div className={className} style={style}>
      {content}
    </div>
  );
}
