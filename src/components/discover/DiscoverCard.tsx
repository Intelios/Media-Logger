import { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Clock,
  ExternalLink,
  EyeOff,
  Info,
  Loader2,
  Sparkles,
  Star,
  ThumbsDown,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { PosterActionSheet, type PosterMenuAction } from "../PosterActionSheet";
import {
  getEntryTypeIcon,
  getRatingHex,
  getTypeAccentClass,
  getTypeAccentHex,
  getTypeBadgeStyle,
} from "../../lib/media-config";
import {
  FALLBACK_ACCENT,
  FALLBACK_SHADOW,
  TOP_SCRIM,
  scrimGradient,
} from "../../lib/poster-scrims";
import type { DiscoverRecommendation, DismissReason } from "../../lib/discover";
import type { TrackSeen } from "../../lib/discover-seen";
import { cn } from "../../lib/utils_ui";

export const DISMISS_REASON_LABELS: Record<DismissReason, { label: string; hint: string }> = {
  not_interested: {
    label: "Not interested",
    hint: "Hide from recommendations",
  },
  tried_dropped: {
    label: "Tried & dropped",
    hint: "Avoid similar vibes & tell the AI",
  },
  already_seen: {
    label: "Already seen",
    hint: "Hide without penalizing similar titles",
  },
  not_now: {
    label: "Not now",
    hint: "Hide for about a month",
  },
};

export interface DiscoverCardActions {
  isAddingToBacklog: boolean;
  isInBacklog: boolean;
  onAddToBacklog: (item: DiscoverRecommendation) => void;
  onDismiss: (item: DiscoverRecommendation, reason: DismissReason) => void;
  onAskAi?: (item: DiscoverRecommendation) => void;
  onShowInfo?: (item: DiscoverRecommendation) => void;
}

const DEFAULT_ELEVATION_SHADOW =
  "0 26px 54px rgba(0, 0, 0, 0.38), 0 10px 22px rgba(0, 0, 0, 0.24), 0 0 36px color-mix(in srgb, var(--color-primary) 18%, transparent)";

const RING_TRACK = "rgba(255, 255, 255, 0.2)";

function formatProviderBadge(provider: string): string {
  switch (provider) {
    case "tmdb_movie":
    case "tmdb_tv":
      return "TMDB";
    case "anilist":
      return "AniList";
    case "igdb":
      return "IGDB";
    case "rawg":
      return "RAWG";
    default:
      return "Web";
  }
}

/** Matches Media Logger's conic ScoreRing geometry while preserving 1-decimal community ratings. */
function CommunityScoreRing({ score, className }: { score: number; className?: string }) {
  const clamped = Math.max(0, Math.min(10, score));
  const formatted = clamped >= 10 ? "10" : clamped.toFixed(1);
  return (
    <div
      role="img"
      aria-label={`Community score ${formatted} out of 10`}
      className={cn("shrink-0 rounded-full p-[3px] transition-colors duration-300", className)}
      style={{
        backgroundColor: FALLBACK_SHADOW,
        backgroundImage: `conic-gradient(${getRatingHex(clamped)} 0% ${clamped * 10}%, ${RING_TRACK} ${clamped * 10}% 100%)`,
        boxShadow: `0 0 0 2px ${FALLBACK_SHADOW}, 0 4px 12px rgba(0, 0, 0, 0.45)`,
      }}
    >
      <div
        className="flex h-full w-full items-center justify-center rounded-full text-[11.5px] font-extrabold tabular-nums text-white"
        style={{ backgroundColor: FALLBACK_SHADOW }}
      >
        {formatted}
      </div>
    </div>
  );
}

/** One of the round quick actions that appear over a poster on hover. */
function HoverDisc({
  label,
  tooltip,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const { bindTooltip } = useHoverTooltip();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={label}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded-full border border-white/20 text-white/85 opacity-0 shadow-[0_4px_12px_rgba(0,0,0,0.45)] transition-[opacity,color,border-color,background-color] duration-200 focus-visible:opacity-100 group-hover:opacity-100",
        danger ? "hover:border-red-400/50 hover:text-red-300" : "hover:border-white/35 hover:text-white",
      )}
      style={{ backgroundColor: FALLBACK_SHADOW }}
      {...bindTooltip(tooltip, { side: "bottom", group: "discover-card" })}
    >
      {children}
    </button>
  );
}

/**
 * Full-bleed 2:3 poster recommendation card matching Media Logger's
 * MediaCardPoster visual language (conic score ring, palette-style scrims,
 * hover lift & glow, and tactile in-card PosterActionSheet).
 */
export function DiscoverCard({
  item,
  isAddingToBacklog,
  isInBacklog,
  onAddToBacklog,
  onDismiss,
  onAskAi,
  onShowInfo,
  trackSeen,
}: {
  item: DiscoverRecommendation;
  trackSeen?: TrackSeen;
} & DiscoverCardActions) {
  const { bindTooltip } = useHoverTooltip();
  const [menuOpen, setMenuOpen] = useState(false);
  const seenRef = useCallback(
    (node: HTMLDivElement | null) => (node && trackSeen ? trackSeen(node, item) : undefined),
    [item, trackSeen],
  );

  const typeBadge = getTypeBadgeStyle(item.entryType);
  const providerLabel = formatProviderBadge(item.provider);
  const hasScore = item.voteAverage != null && Number.isFinite(item.voteAverage);

  const handleOpenSource = () => {
    if (!item.sourceUrl) return;
    void openUrl(item.sourceUrl).catch((error: unknown) => {
      console.error("[Discover] Failed to open source URL:", error);
    });
  };

  const actions = useMemo<PosterMenuAction[]>(() => {
    const list: PosterMenuAction[] = [
      {
        id: "backlog",
        label: isInBacklog ? "Already in Backlog" : "Add to Backlog",
        shortLabel: isInBacklog ? "Saved" : "Backlog",
        icon: isAddingToBacklog ? (
          <Loader2 size={16} className="animate-spin" />
        ) : isInBacklog ? (
          <BookmarkCheck size={16} />
        ) : (
          <BookmarkPlus size={16} />
        ),
        onSelect: () => {
          if (!isInBacklog && !isAddingToBacklog) onAddToBacklog(item);
        },
      },
    ];

    if (onShowInfo) {
      list.push({
        id: "details",
        label: "About this title",
        shortLabel: "About",
        icon: <Info size={16} />,
        onSelect: () => onShowInfo(item),
      });
    }

    if (onAskAi) {
      list.push({
        id: "ask-ai",
        label: "Ask Discover AI",
        shortLabel: "Ask AI",
        icon: <Sparkles size={16} />,
        onSelect: () => onAskAi(item),
      });
    }

    list.push(
      {
        id: "open-source",
        label: `Open on ${providerLabel}`,
        shortLabel: providerLabel,
        icon: <ExternalLink size={16} />,
        onSelect: handleOpenSource,
      },
      {
        id: "not-now",
        label: "Not now (back in a month)",
        shortLabel: "Not now",
        icon: <Clock size={16} />,
        onSelect: () => onDismiss(item, "not_now"),
      },
      {
        id: "tried-dropped",
        label: "Tried & dropped",
        shortLabel: "Dropped",
        icon: <EyeOff size={16} />,
        onSelect: () => onDismiss(item, "tried_dropped"),
      },
      {
        id: "already-seen",
        label: "Already seen",
        shortLabel: "Seen",
        icon: <Check size={16} />,
        onSelect: () => onDismiss(item, "already_seen"),
      },
      {
        id: "not-interested",
        label: "Not interested",
        shortLabel: "Hide",
        icon: <ThumbsDown size={13} />,
        tone: "danger",
        onSelect: () => onDismiss(item, "not_interested"),
      },
    );

    return list;
  }, [
    isAddingToBacklog,
    isInBacklog,
    item,
    onAddToBacklog,
    onAskAi,
    onDismiss,
    onShowInfo,
    providerLabel,
  ]);

  const genres = item.genres;
  const seeds = item.matchedSeeds;

  return (
    <div
      ref={seenRef}
      className="group relative cursor-pointer rounded-2xl bg-white/10 p-px transition-transform duration-200 ease-out motion-safe:hover:-translate-y-1.5"
      onClick={() => {
        if (!menuOpen) handleOpenSource();
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100"
        style={{ boxShadow: DEFAULT_ELEVATION_SHADOW }}
      />

      <article
        className="relative flex aspect-[2/3] flex-col justify-end rounded-[15px]"
        style={{ backgroundColor: FALLBACK_SHADOW }}
      >
        {/* Clipped poster art & scrims */}
        <div
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
          style={{ WebkitMaskImage: "-webkit-radial-gradient(white, black)" }}
        >
          <CoverImage
            path={item.posterUrl}
            alt={item.title}
            containerClassName="absolute inset-0 transition-transform duration-300 group-hover:scale-105"
            imageClassName="h-full w-full object-cover"
          />
          <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: TOP_SCRIM }} />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ background: scrimGradient(FALLBACK_SHADOW) }}
          />
        </div>

        {/* Top-left: saved badge at rest, quick discs on hover. Two by two, because
            on narrow cards a row of four hits the menu and score ring, and a
            column of four covers the title. */}
        <div
          className={cn(
            "absolute left-2.5 top-2.5 z-20 grid grid-cols-[28px_28px] gap-1.5 transition-[opacity,visibility] duration-150",
            menuOpen && "invisible opacity-0",
          )}
        >
          {isInBacklog ? (
            <span className="col-span-2 inline-flex items-center gap-1 justify-self-start rounded-full bg-emerald-400/90 px-2 py-0.5 text-[10px] font-bold text-emerald-950 shadow-[0_4px_14px_rgba(16,185,129,0.35)]">
              <BookmarkCheck size={11} strokeWidth={2.4} />
              Backlog
            </span>
          ) : (
            <HoverDisc
              label={`Add ${item.title} to Backlog`}
              tooltip="Add to Backlog"
              disabled={isAddingToBacklog}
              onClick={() => onAddToBacklog(item)}
            >
              {isAddingToBacklog ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <BookmarkPlus size={13} />
              )}
            </HoverDisc>
          )}

          <HoverDisc
            label={`Not now: hide ${item.title} for about a month`}
            tooltip="Not now"
            onClick={() => onDismiss(item, "not_now")}
          >
            <Clock size={13} />
          </HoverDisc>

          <HoverDisc
            label={`Dismiss ${item.title}`}
            tooltip="Not interested"
            danger
            onClick={() => onDismiss(item, "not_interested")}
          >
            <ThumbsDown size={12} />
          </HoverDisc>

          {onShowInfo && (
            <HoverDisc
              label={`About ${item.title}`}
              tooltip="About this title"
              onClick={() => onShowInfo(item)}
            >
              <Info size={13} />
            </HoverDisc>
          )}
        </div>

        {/* Top-right: community ScoreRing */}
        {hasScore && (
          <CommunityScoreRing
            score={item.voteAverage as number}
            className="absolute right-2.5 top-2.5 z-40 h-[38px] w-[38px]"
          />
        )}

        {/* Tactile in-card PosterActionSheet parked beside ScoreRing */}
        <PosterActionSheet
          entryName={item.title}
          actions={actions}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          shadow={FALLBACK_SHADOW}
          accent={FALLBACK_ACCENT}
          anchorClass={hasScore ? "top-[15px] right-[56px]" : "top-2.5 right-2.5"}
        />

        {/* Clear top corner band */}
        <div aria-hidden className="h-14 shrink-0" />

        {/* Bottom scrim details */}
        <div
          className={cn(
            "relative z-10 flex flex-col gap-1.5 p-3.5 transition-[opacity,visibility] duration-150",
            menuOpen && "invisible opacity-0",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className={cn(
                "flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.08em]",
                getTypeAccentClass(item.entryType),
              )}
            >
              {typeBadge.icon}
              <span className="truncate">{item.entryType}</span>
            </div>
            {item.releaseYear != null && (
              <span className="shrink-0 text-[11px] font-medium tabular-nums text-white/55">
                {item.releaseYear}
              </span>
            )}
          </div>

          <h3 className="line-clamp-2 text-[17px] font-extrabold leading-[1.15] tracking-[-0.01em] text-white">
            {item.title}
          </h3>

          {/* Provenance byline matching MediaCardPoster's muted lead + white names */}
          <p className="line-clamp-2 text-xs leading-snug text-white/60">
            {seeds.length === 1 ? (
              <>
                Similar to <span className="font-semibold text-white">{seeds[0].title}</span>
              </>
            ) : seeds.length === 2 ? (
              <>
                Connected to{" "}
                <span className="font-semibold text-white">{seeds[0].title}</span>
                {" & "}
                <span className="font-semibold text-white">{seeds[1].title}</span>
              </>
            ) : seeds.length > 2 ? (
              <>
                Connected to{" "}
                <span className="font-semibold text-white">{seeds[0].title}</span>
                {", "}
                <span className="font-semibold text-white">{seeds[1].title}</span>
                {` +${seeds.length - 2}`}
              </>
            ) : (
              item.reason
            )}
          </p>

          {genres.length > 0 && (
            <div className="mt-0.5 flex flex-wrap gap-1">
              {genres.slice(0, 2).map((genre) => (
                <span
                  key={genre}
                  className="rounded-md bg-white/[0.14] px-[7px] py-[3px] text-[10px] font-medium text-white/90"
                >
                  {genre}
                </span>
              ))}
              {genres.length > 2 && (
                <div
                  className="flex"
                  onClick={(e) => e.stopPropagation()}
                  {...bindTooltip(
                    <div>
                      <div className="mb-1.5 text-xs font-semibold text-white/60">Genres</div>
                      <div className="flex flex-wrap gap-1.5">
                        {genres.map((genre) => (
                          <span
                            key={genre}
                            className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/90"
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                    </div>,
                    { variant: "card", width: "content", className: "min-w-[132px]" },
                  )}
                >
                  <span className="cursor-default rounded-md border border-white/20 px-[7px] py-[3px] text-[10px] font-semibold text-white/75">
                    +{genres.length - 2}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </article>
    </div>
  );
}

/** Sleek inline recommendation card rendered beneath an assistant reply in Discover AI chat. */
export function DiscoverCompactCard({
  item,
  isAddingToBacklog,
  isInBacklog,
  onAddToBacklog,
  onDismiss,
}: {
  item: DiscoverRecommendation;
} & Omit<DiscoverCardActions, "onAskAi">) {
  const { bindTooltip } = useHoverTooltip();
  const TypeIcon = getEntryTypeIcon(item.entryType);
  const accentHex = getTypeAccentHex(item.entryType);
  const providerLabel = formatProviderBadge(item.provider);

  const handleOpenSource = () => {
    if (!item.sourceUrl) return;
    void openUrl(item.sourceUrl).catch((error: unknown) => {
      console.error("[Discover] Failed to open source URL:", error);
    });
  };

  return (
    <div className="ds-chat-card group/card">
      <button
        type="button"
        onClick={handleOpenSource}
        className="ds-chat-card-poster"
        aria-label={`Open ${item.title} on ${providerLabel}`}
        {...bindTooltip(`Open on ${providerLabel}`, { side: "left", group: "discover-chat-card" })}
      >
        <CoverImage
          path={item.posterUrl}
          alt={item.title}
          containerClassName="h-full w-full"
          imageClassName="h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-105"
        />
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <button
              type="button"
              onClick={handleOpenSource}
              className="block max-w-full truncate text-left text-[13.5px] font-semibold text-white hover:underline underline-offset-2"
            >
              {item.title}
              {item.releaseYear != null && (
                <span className="ml-1.5 font-normal tabular-nums text-white/45">
                  {item.releaseYear}
                </span>
              )}
            </button>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-white/50">
              <span
                className="inline-flex items-center gap-1 whitespace-nowrap font-semibold"
                style={{ color: accentHex }}
              >
                <TypeIcon size={11} />
                {item.entryType}
              </span>
              {item.voteAverage != null && (
                <span className="inline-flex items-center gap-0.5 tabular-nums text-amber-300/90">
                  <Star size={10} className="fill-amber-400 text-amber-400" />
                  {item.voteAverage.toFixed(1)}
                </span>
              )}
              {item.genres.slice(0, 2).map((genre) => (
                <span key={genre} className="truncate">
                  · {genre}
                </span>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="ds-chat-card-open"
            onClick={handleOpenSource}
            aria-label={`Open ${item.title} on ${providerLabel}`}
            {...bindTooltip(`Open on ${providerLabel}`, { side: "top", group: "discover-chat-card" })}
          >
            <ExternalLink size={12} />
          </button>
        </div>

        <p className="mt-1.5 text-[12px] leading-[1.45] text-white/75">{item.reason}</p>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className={cn("ds-chat-card-pill is-primary", isInBacklog && "is-saved")}
            disabled={isAddingToBacklog || isInBacklog}
            onClick={() => onAddToBacklog(item)}
          >
            {isAddingToBacklog ? (
              <Loader2 size={11} className="animate-spin" />
            ) : isInBacklog ? (
              <BookmarkCheck size={11} />
            ) : (
              <BookmarkPlus size={11} />
            )}
            <span>{isInBacklog ? "In Backlog" : "Backlog"}</span>
          </button>
          <button
            type="button"
            className="ds-chat-card-pill"
            onClick={() => onDismiss(item, "not_now")}
          >
            <Clock size={11} />
            <span>Not now</span>
          </button>
          <button
            type="button"
            className="ds-chat-card-pill"
            onClick={() => onDismiss(item, "not_interested")}
          >
            <ThumbsDown size={11} />
            <span>Hide</span>
          </button>
          <button
            type="button"
            className="ds-chat-card-pill"
            onClick={() => onDismiss(item, "tried_dropped")}
          >
            <EyeOff size={11} />
            <span>Dropped</span>
          </button>
        </div>
      </div>
    </div>
  );
}
