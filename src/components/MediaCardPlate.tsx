import { useContext, useMemo, type CSSProperties, type ReactNode } from "react";
import { Puzzle, Trophy } from "lucide-react";
import type { EntryCardSummary, MediaEntry } from "../lib/db";
import { CardLightContext, syncGlowPhase } from "../lib/card-light";
import { displayEmWidth } from "../lib/collections/deck";
import { coverFramingStyle, framedCoverSizing, parseCoverFraming } from "../lib/cover-framing";
import { useCoverPalette } from "../lib/cover-palette";
import { formatShortDate } from "../lib/dates";
import { FALLBACK_ACCENT, FALLBACK_SHADOW, PERFECT_FRAME, PLATINUM_FRAME, TOP_SCRIM } from "../lib/poster-scrims";
import { cn } from "../lib/utils_ui";
import { CoverImage, type CoverPriority } from "./CoverImage";
import { EntryFlags } from "./home/EntryFlags";
import { useHoverTooltip } from "./HoverTooltip";
import type { MediaAward } from "./MediaCard";
import { CARD_LIGHT, PERFECT_SWELLS, PLATINUM_CHIP } from "./MediaCardPoster";
import { PosterActionSheet, type PosterMenuAction } from "./PosterActionSheet";
import { ScoreRing } from "./ScoreRing";

/** How a host page wants the nameplate face drawn. */
export interface MediaCardPlateFace {
  /** The name on the plate, when it differs from the entry's own. */
  title?: string;
  /** Edge and nameplate colour (#rrggbb); null takes the cover's own shade. */
  color: string | null;
  /** Lies on its side, so wide art shows uncropped. */
  horizontal: boolean;
  /** `sizes` hint for the art, which depends on the host's grid. */
  sizes: string;
  selected: boolean;
  onSelect: () => void;
}

interface MediaCardPlateProps {
  entry: MediaEntry | EntryCardSummary;
  awards: MediaAward[];
  face: MediaCardPlateFace;
  imagePriority: CoverPriority;
  topLeftActions?: ReactNode;
  actions: PosterMenuAction[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
}

/**
 * MediaCard's second face: a trading card. The art fills the whole card and
 * fades at its foot into a nameplate in the card's colour (an era, in
 * Collections), which also edges it, so the colour takes no room from the art.
 * Fills the height its grid cell gives it, and clicking it anywhere picks it.
 * Like the poster, this component is layout only: MediaCard owns the menu, the
 * actions and the dialogs.
 */
export function MediaCardPlate({
  entry,
  awards,
  face,
  imagePriority,
  topLeftActions,
  actions,
  menuOpen,
  onMenuOpenChange,
}: MediaCardPlateProps) {
  const { bindTooltip } = useHoverTooltip();
  const palette = useCoverPalette(entry.image_url);
  const lightFrom = useContext(CardLightContext);
  const framing = useMemo(() => parseCoverFraming(entry.cover_framing), [entry.cover_framing]);
  // Framing is chosen against a vertical card, so a horizontal one ignores it.
  const activeFraming = face.horizontal ? null : framing;
  const coverSizing = framedCoverSizing(activeFraming, face.sizes);
  const incomingLight = lightFrom === 0 ? [] : CARD_LIGHT.filter(({ bit }) => (lightFrom & bit) !== 0);

  const isGame = (entry.entry_type || "").toLowerCase().includes("game");
  const hasPlatinum = isGame && entry.is_platinum === 1;
  const expansionCount = isGame && typeof entry.expansion_count === "number" ? entry.expansion_count : 0;
  const score = entry.review_score ?? null;
  const perfectTen = score === 10;
  const special = hasPlatinum || perfectTen;
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const awardLabel = awards.length > 1 ? `${awards.length} awards` : awards[0]?.categoryName;

  const title = face.title ?? entry.name;
  // Deep enough for white type, saturated enough to say which era this is.
  const plateColor = face.color ? `color-mix(in srgb, ${face.color} 46%, #0c0c10)` : shadow;
  const frame = hasPlatinum
    ? PLATINUM_FRAME
    : perfectTen
      ? PERFECT_FRAME
      : face.color
        ? `color-mix(in srgb, ${face.color} 82%, #0c0c10)`
        : "rgba(255, 255, 255, 0.12)";
  // A shortened title ("2.4") is set large, down to whatever still fits on its
  // one line; full names take up to two smaller lines.
  const shortWidth = face.title ? displayEmWidth(face.title) : 0;
  const oneLine = shortWidth > 0 && shortWidth < 9;
  const titleStyle = oneLine
    ? ({ "--plate-fit": `${(79 / Math.max(0.5, shortWidth)).toFixed(2)}cqw` } as CSSProperties)
    : undefined;

  return (
    <div
      className={cn(
        "deck-card group relative h-full rounded-2xl",
        special || face.color ? "p-[2px]" : "p-px",
        face.selected && "is-selected",
      )}
      style={{ background: frame, "--plate": plateColor } as CSSProperties}
    >
      {perfectTen ? (
        <>
          <div aria-hidden className="perfect-aura pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
          <div ref={syncGlowPhase} aria-hidden className="perfect-bloom pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
        </>
      ) : hasPlatinum ? (
        <div aria-hidden className="platinum-aura pointer-events-none absolute -inset-[3px] -z-10 rounded-[20px]" />
      ) : null}
      {perfectTen && PERFECT_SWELLS.map((side) => (
        <div key={side} ref={syncGlowPhase} aria-hidden className={cn("perfect-swell pointer-events-none absolute inset-0 rounded-2xl", side)} />
      ))}

      {/* A neighbouring 10/10's light catching the frame on the side facing it */}
      {incomingLight.map(({ className }) => (
        <div key={className} ref={syncGlowPhase} aria-hidden className={cn("card-light-rim card-light-breathe pointer-events-none absolute inset-0 rounded-2xl", className)} />
      ))}

      <article
        className={cn("relative h-full", special || face.color ? "rounded-[14px]" : "rounded-[15px]")}
        style={{ backgroundColor: shadow }}
      >
        <div
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
          style={{ WebkitMaskImage: "-webkit-radial-gradient(white, black)" }}
        >
          <CoverImage
            path={entry.image_url}
            variant={coverSizing.variant}
            sizes={coverSizing.sizes}
            priority={imagePriority}
            alt=""
            containerClassName="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.04]"
            imageClassName="h-full w-full object-cover"
            imageStyle={coverFramingStyle(activeFraming)}
          />
          <div aria-hidden className="absolute inset-0" style={{ background: TOP_SCRIM }} />
          <div aria-hidden className={cn("deck-fade", face.horizontal && "is-wide", !oneLine && "is-tall")} />
          {incomingLight.map(({ className }) => (
            <div key={className} ref={syncGlowPhase} aria-hidden className={cn("card-light-face card-light-breathe absolute inset-0", className)} />
          ))}
          {hasPlatinum && (
            <>
              <div aria-hidden className="platinum-foil absolute inset-0" />
              <div aria-hidden className="platinum-sweep platinum-sweep-holo" />
            </>
          )}
        </div>
        {/* Steps aside while the action sheet is open, as the poster's details do. */}
        <div className={cn("deck-plate", face.horizontal && "is-wide", menuOpen && "is-hidden")}>
          <span className={cn("deck-plate-title", oneLine && "is-short")} style={titleStyle}>
            {title}
          </span>
          <span className="deck-plate-foot">
            <span className="truncate">{entry.completion_date ? formatShortDate(entry.completion_date) : ""}</span>
            <span className="relative z-20 flex shrink-0 items-center gap-2">
              {expansionCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    // Host pages own the modal; this event opens it.
                    window.dispatchEvent(new CustomEvent("media:open-expansions", {
                      detail: { parentId: entry.id, parentName: entry.name },
                    }));
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200 transition-colors hover:text-white"
                  {...bindTooltip(expansionCount === 1 ? "1 expansion" : `${expansionCount} expansions`)}
                >
                  <Puzzle size={12} />
                  {expansionCount}
                </button>
              )}
              <EntryFlags entry={entry as MediaEntry} size={13} />
            </span>
          </span>
        </div>

        {/* The whole card picks it. A real button under the card's own controls,
            so those keep their clicks and the keyboard gets one stop for this. */}
        <button
          type="button"
          aria-pressed={face.selected}
          aria-label={score === null ? entry.name : `${entry.name}, scored ${score} out of 10`}
          onClick={face.onSelect}
          className="deck-card-hit absolute inset-0 z-10 cursor-pointer rounded-[inherit]"
        />

        {(hasPlatinum || awards.length > 0 || topLeftActions) && (
          <div
            className={cn(
              "pointer-events-none absolute left-2.5 top-2.5 z-20 flex flex-col items-start gap-1.5 transition-[opacity,visibility] duration-150 [&>*]:pointer-events-auto",
              score !== null ? "right-[58px]" : "right-2.5",
              menuOpen && "invisible opacity-0",
            )}
          >
            {hasPlatinum && (
              <span
                className="relative inline-flex items-center gap-[5px] overflow-hidden rounded-full px-[9px] py-1 text-[9.5px] font-extrabold tracking-[0.08em] text-slate-900 shadow-[0_4px_14px_rgba(34,211,238,0.35)]"
                style={{ background: PLATINUM_CHIP }}
              >
                <Trophy size={11} strokeWidth={2.25} />
                PLATINUM
              </span>
            )}
            {awards.length > 0 && (
              <span
                className="inline-flex max-w-full items-center gap-[5px] rounded-full bg-amber-400 px-[9px] py-1 text-[10px] font-bold text-amber-950 shadow-[0_4px_14px_rgba(245,158,11,0.35)]"
                {...bindTooltip(
                  <ul className="space-y-1">
                    {awards.map((award, i) => (
                      <li key={i} className="text-xs text-gray-200">
                        {award.categoryName}
                        {award.creditedPerson && <span className="text-gray-400"> — {award.creditedPerson}</span>}
                        <span className="ml-1 text-amber-400/70">({award.year})</span>
                      </li>
                    ))}
                  </ul>,
                  { variant: "card", width: 204, tone: "amber" },
                )}
              >
                <Trophy size={11} strokeWidth={2.25} className="shrink-0" />
                <span className="truncate">{awardLabel}</span>
              </span>
            )}
            {topLeftActions && <div className="deck-card-actions flex items-center gap-1.5">{topLeftActions}</div>}
          </div>
        )}

        {score !== null && (
          <ScoreRing score={score} shadow={shadow} className="pointer-events-none absolute right-2.5 top-2.5 z-40 h-[38px] w-[38px]" />
        )}

        <PosterActionSheet
          entryName={entry.name}
          actions={actions}
          open={menuOpen}
          onOpenChange={onMenuOpenChange}
          shadow={shadow}
          accent={palette?.accent ?? FALLBACK_ACCENT}
          anchorClass={score !== null ? "top-[15px] right-[56px]" : "top-2.5 right-2.5"}
        />
      </article>
    </div>
  );
}
