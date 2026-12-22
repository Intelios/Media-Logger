import { useRef } from "react";
import { createPortal } from "react-dom";
import {
  BookmarkCheck,
  BookmarkPlus,
  Clock,
  ExternalLink,
  Loader2,
  Sparkles,
  ThumbsDown,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CoverImage } from "../CoverImage";
import { IndexTabPanel } from "../IndexTabPanel";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { useFocusTrap } from "../../lib/useFocusTrap";
import type { DiscoverRecommendation, DismissReason } from "../../lib/discover";
import { cn } from "../../lib/utils_ui";

function formatProviderName(provider: string): string {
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

export interface DiscoverAboutModalProps {
  item: DiscoverRecommendation | null;
  isInBacklog: boolean;
  isAddingToBacklog: boolean;
  onClose: () => void;
  onAddToBacklog: (item: DiscoverRecommendation) => void;
  onDismiss: (item: DiscoverRecommendation, reason: DismissReason) => void;
  onAskAi: (item: DiscoverRecommendation) => void;
}

/**
 * Click-triggered details sheet matching BacklogAboutModal's native IndexTabPanel
 * craft: glowing poster, full overview, seed provenance, tags, and quick actions.
 */
export function DiscoverAboutModal({
  item,
  isInBacklog,
  isAddingToBacklog,
  onClose,
  onAddToBacklog,
  onDismiss,
  onAskAi,
}: DiscoverAboutModalProps) {
  const isOpen = item !== null;
  const modalRef = useRef<HTMLDivElement>(null);

  useEscapeToClose(isOpen, onClose);
  useFocusTrap(isOpen, modalRef);

  if (!item) return null;

  const TypeIcon = getEntryTypeIcon(item.entryType);
  const accentHex = getTypeAccentHex(item.entryType);
  const providerName = formatProviderName(item.provider);
  const displayTags = item.tags.filter((t) => !t.startsWith("lang:")).slice(0, 6);
  const metaParts = [
    item.entryType,
    item.releaseYear != null ? String(item.releaseYear) : null,
    item.voteAverage != null ? `★ ${item.voteAverage.toFixed(1)}` : null,
  ].filter(Boolean);

  const handleOpenSource = () => {
    if (!item.sourceUrl) return;
    void openUrl(item.sourceUrl).catch((error: unknown) => {
      console.error("[Discover] Failed to open source URL:", error);
    });
  };

  return createPortal(
    <div
      className="bf-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <IndexTabPanel
        ref={modalRef}
        tab="About"
        title={item.title}
        meta={metaParts.join(" · ")}
        onClose={onClose}
        onClick={(e) => e.stopPropagation()}
        className="ix-enter w-full max-w-2xl"
        panelClassName="flex max-h-[85vh] flex-col"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-5 px-5 pt-5 sm:flex-row sm:gap-6">
          {/* Glowing poster */}
          <div
            className="relative h-[210px] w-[140px] shrink-0 self-center overflow-hidden rounded-[14px] sm:self-start"
            style={{
              boxShadow: `0 0 0 1px rgba(255, 255, 255, 0.1), 0 22px 44px -16px color-mix(in srgb, ${accentHex} 65%, transparent)`,
            }}
          >
            {item.posterUrl ? (
              <CoverImage
                path={item.posterUrl}
                alt={item.title}
                containerClassName="absolute inset-0"
                imageClassName="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-white/[0.05]">
                <TypeIcon size={34} strokeWidth={1.6} className="text-white/40" />
              </div>
            )}
          </div>

          {/* Provenance, synopsis & tags */}
          <div className="custom-scrollbar min-h-[180px] min-w-0 flex-1 overflow-y-auto pb-2 pr-1">
            {item.matchedSeeds.length > 0 ? (
              <p className="mb-3 text-[13px] leading-snug text-white/55">
                {item.matchedSeeds.length === 1 ? "Similar to " : "Connected to "}
                {item.matchedSeeds.map((seed, idx) => (
                  <span key={seed.entryId}>
                    {idx > 0 && (idx === item.matchedSeeds.length - 1 ? " & " : ", ")}
                    <span className="font-semibold text-white">{seed.title}</span>
                  </span>
                ))}
              </p>
            ) : item.reason ? (
              <p className="mb-3 text-[13px] leading-snug text-white/65">{item.reason}</p>
            ) : null}

            {item.overview ? (
              <div className="space-y-3 text-[14px] leading-relaxed text-white/82">
                {item.overview.split(/\n{2,}/).map((paragraph, idx) => (
                  <p key={idx}>{paragraph}</p>
                ))}
              </div>
            ) : (
              <p className="text-[13.5px] leading-relaxed text-white/45">
                No synopsis available from {providerName}. Open the source page or ask Discover AI
                for a spoiler-free breakdown.
              </p>
            )}

            {(item.genres.length > 0 || displayTags.length > 0) && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {item.genres.map((genre) => (
                  <span
                    key={`g-${genre}`}
                    className="rounded-md bg-white/[0.12] px-2 py-0.5 text-[11px] font-medium text-white/90"
                  >
                    {genre}
                  </span>
                ))}
                {displayTags.map((tag) => (
                  <span
                    key={`t-${tag}`}
                    className="rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-0.5 text-[11px] text-white/60"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.07] px-5 pb-5 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAddingToBacklog || isInBacklog}
              onClick={() => onAddToBacklog(item)}
              className={cn(
                "ix-pill",
                isInBacklog && "!border-emerald-400/40 !bg-emerald-500/15 !text-emerald-200",
              )}
            >
              {isAddingToBacklog ? (
                <Loader2 size={14} className="animate-spin" />
              ) : isInBacklog ? (
                <BookmarkCheck size={14} />
              ) : (
                <BookmarkPlus size={14} />
              )}
              <span>{isInBacklog ? "In Backlog" : "Add to Backlog"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onAskAi(item);
              }}
              className="ix-pill"
            >
              <Sparkles size={14} />
              <span>Ask AI</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onDismiss(item, "not_now");
              }}
              className="ix-pill"
            >
              <Clock size={14} />
              <span>Not now</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onDismiss(item, "not_interested");
              }}
              className="ix-pill hover:!border-red-400/40 hover:!text-red-300"
            >
              <ThumbsDown size={13} />
              <span>Not interested</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleOpenSource}
            aria-label={`Open on ${providerName}`}
            className="ix-pill"
          >
            <ExternalLink size={14} />
            <span>{providerName}</span>
          </button>
        </div>
      </IndexTabPanel>
    </div>,
    document.body,
  );
}
