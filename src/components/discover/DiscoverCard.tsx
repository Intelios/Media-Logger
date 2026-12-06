import { useEffect, useRef, useState } from "react";
import {
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ExternalLink,
  EyeOff,
  Loader2,
  Sparkles,
  Star,
  ThumbsDown,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import type { DiscoverRecommendation, DismissReason } from "../../lib/discover";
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
};

export interface DiscoverCardActions {
  isAddingToBacklog: boolean;
  isInBacklog: boolean;
  onAddToBacklog: (item: DiscoverRecommendation) => void;
  onDismiss: (item: DiscoverRecommendation, reason: DismissReason) => void;
  onAskAi?: (item: DiscoverRecommendation) => void;
}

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
      return "AI Pick";
  }
}

export function DiscoverCard({
  item,
  isAddingToBacklog,
  isInBacklog,
  onAddToBacklog,
  onDismiss,
  onAskAi,
}: {
  item: DiscoverRecommendation;
} & DiscoverCardActions) {
  const { bindTooltip } = useHoverTooltip();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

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
    <article className="ds-card group">
      <div className="ds-card-poster">
        <CoverImage
          path={item.posterUrl}
          alt={item.title}
          containerClassName="h-full w-full"
          imageClassName="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="ds-card-scrim" aria-hidden="true" />

        <div className="ds-card-top">
          <span
            className="ds-type-pill"
            style={{ borderColor: `${accentHex}55`, color: accentHex }}
          >
            <TypeIcon size={12} />
            {item.entryType}
          </span>
          {item.voteAverage != null && (
            <span className="ds-score-pill">
              <Star size={11} className="fill-amber-400 text-amber-400" />
              {item.voteAverage.toFixed(1)}
            </span>
          )}
        </div>

        <button
          type="button"
          className="ds-card-open-btn"
          onClick={handleOpenSource}
          aria-label={`Open ${item.title} on ${providerLabel}`}
          {...bindTooltip(`Open on ${providerLabel}`, { side: "left", group: "discover-card" })}
        >
          <ExternalLink size={13} />
        </button>
      </div>

      <div className="ds-card-body">
        <div className="ds-card-head">
          <h3 className="ds-card-title">{item.title}</h3>
          {item.releaseYear != null && (
            <span className="ds-card-year">{item.releaseYear}</span>
          )}
        </div>

        <p className="ds-card-reason">{item.reason}</p>

        {item.overview && (
          <p className="ds-card-overview">{item.overview}</p>
        )}

        {(item.genres.length > 0 || item.tags.length > 0) && (
          <div className="ds-card-chips">
            {item.genres.slice(0, 3).map((genre) => (
              <span key={genre} className="ds-chip">
                {genre}
              </span>
            ))}
            {item.tags
              .filter((t) => !t.startsWith("lang:"))
              .slice(0, Math.max(0, 3 - Math.min(item.genres.length, 3)))
              .map((tag) => (
                <span key={tag} className="ds-chip is-tag">
                  {tag}
                </span>
              ))}
          </div>
        )}

        <div className="ds-card-actions">
          <button
            type="button"
            className={cn("ds-act-primary", isInBacklog && "is-saved")}
            disabled={isAddingToBacklog || isInBacklog}
            onClick={() => onAddToBacklog(item)}
            {...bindTooltip(
              isInBacklog ? "Added to Backlog" : "Save to Backlog with cover",
              { side: "top", group: "discover-card" },
            )}
          >
            {isAddingToBacklog ? (
              <Loader2 size={13} className="animate-spin" />
            ) : isInBacklog ? (
              <BookmarkCheck size={13} />
            ) : (
              <BookmarkPlus size={13} />
            )}
            <span>{isInBacklog ? "In Backlog" : "Backlog"}</span>
          </button>

          {onAskAi && (
            <button
              type="button"
              className="ds-act-icon"
              onClick={() => onAskAi(item)}
              aria-label={`Ask AI about ${item.title}`}
              {...bindTooltip("Ask AI about this", { side: "top", group: "discover-card" })}
            >
              <Sparkles size={14} />
            </button>
          )}

          <div className="relative flex" ref={menuRef}>
            <button
              type="button"
              className="ds-act-icon rounded-r-none border-r-0"
              onClick={() => onDismiss(item, "not_interested")}
              aria-label={`Dismiss ${item.title}`}
              {...bindTooltip("Dismiss (Not interested)", { side: "top", group: "discover-card" })}
            >
              <ThumbsDown size={13} />
            </button>
            <button
              type="button"
              className="ds-act-icon w-6 rounded-l-none px-0"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={`More dismiss options for ${item.title}`}
              aria-expanded={menuOpen}
              {...bindTooltip("Dismiss with reason", { side: "top", group: "discover-card" })}
            >
              <ChevronDown size={12} />
            </button>

            {menuOpen && (
              <div className="ds-dismiss-menu" role="menu">
                {(["tried_dropped", "not_interested", "already_seen"] as const).map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    role="menuitem"
                    className="ds-dismiss-option"
                    onClick={() => {
                      setMenuOpen(false);
                      onDismiss(item, reason);
                    }}
                  >
                    <EyeOff size={12} className="mt-0.5 shrink-0 text-white/45" />
                    <span>
                      <strong>{DISMISS_REASON_LABELS[reason].label}</strong>
                      <small>{DISMISS_REASON_LABELS[reason].hint}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

/** Compact horizontal recommendation card rendered inline inside AI chat turns. */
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
    <div className="ds-chat-card">
      <div className="ds-chat-card-poster">
        <CoverImage
          path={item.posterUrl}
          alt={item.title}
          containerClassName="h-full w-full"
          imageClassName="h-full w-full object-cover"
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="truncate text-[13px] font-semibold text-white">
              {item.title}
              {item.releaseYear != null && (
                <span className="ml-1.5 font-normal text-white/45">{item.releaseYear}</span>
              )}
            </h4>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-white/55">
              <span
                className="inline-flex items-center gap-1 font-medium"
                style={{ color: accentHex }}
              >
                <TypeIcon size={11} />
                {item.entryType}
              </span>
              {item.voteAverage != null && (
                <span className="inline-flex items-center gap-0.5 text-amber-300/90">
                  <Star size={10} className="fill-amber-400 text-amber-400" />
                  {item.voteAverage.toFixed(1)}
                </span>
              )}
              {item.genres.slice(0, 2).map((genre) => (
                <span key={genre} className="text-white/45">
                  · {genre}
                </span>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="ds-chat-card-btn"
            onClick={handleOpenSource}
            aria-label={`Open ${item.title} on ${providerLabel}`}
            {...bindTooltip(`Open on ${providerLabel}`, { side: "top", group: "discover-chat-card" })}
          >
            <ExternalLink size={12} />
          </button>
        </div>

        <p className="mt-1.5 text-[12px] leading-relaxed text-white/75">{item.reason}</p>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className={cn("ds-chat-card-pill", isInBacklog && "is-saved")}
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
            <span>{isInBacklog ? "In Backlog" : "Add to Backlog"}</span>
          </button>
          <button
            type="button"
            className="ds-chat-card-pill"
            onClick={() => onDismiss(item, "not_interested")}
          >
            <ThumbsDown size={11} />
            <span>Dismiss</span>
          </button>
          <button
            type="button"
            className="ds-chat-card-pill"
            onClick={() => onDismiss(item, "tried_dropped")}
          >
            <EyeOff size={11} />
            <span>Tried &amp; dropped</span>
          </button>
        </div>
      </div>
    </div>
  );
}
