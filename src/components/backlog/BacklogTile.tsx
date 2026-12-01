import { memo, useRef, type CSSProperties, type ReactNode } from "react";
import { Check, MoreHorizontal, Play } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { getEntryTypeIcon } from "../../lib/media-config";
import type { CoverPalette } from "../../lib/cover-palette";
import { cn } from "../../lib/utils_ui";
import { BacklogTooltipContent } from "./BacklogTooltipContent";
import { coverHeight, getTypeGradient } from "./backlog-visuals";
import type { BacklogItem } from "../../lib/db";
import type { MenuAnchor } from "./BacklogItemMenu";

/** A press that moves further than this was a drag, not a click. */
const CLICK_SLOP = 8;

/** Long sections stop staggering here, so the last cover never waits long. */
const MAX_ENTRANCE_DELAY = 520;

/** Glow colour for covers with no palette (missing art, palette not loaded). */
const FALLBACK_GLOW = "rgba(255, 255, 255, 0.35)";

export type BacklogTileAction = "start" | "complete";

interface BacklogTileProps {
  item: BacklogItem;
  width: number;
  /** Place in the page's entrance sequence; sets the stagger delay. */
  order: number;
  dimmed: boolean;
  palette: CoverPalette | null;
  /** The one action offered on the cover itself. The rest live in the menu. */
  primary?: BacklogTileAction;
  onPrimary?: (item: BacklogItem) => void;
  /** Short text under the cover. Hidden in the drag preview. */
  caption?: ReactNode;
  suppressTooltip: boolean;
  /** Rendered inside a DragOverlay: no entrance, no hover actions, no tooltip. */
  preview?: boolean;
  /** Just arrived through a cross-section drop: settle instead of rising in. */
  land?: boolean;
  onOpenMenu: (anchor: MenuAnchor) => void;
}

// One cover on the Backlog page. It is used by every section, which differ
// only in width, caption and the action offered on hover.
//
// Three levels, three transforms: the dnd-kit drag transform sits on the
// SortableShelfItem around this, the entrance keyframe sits on the outer div,
// and the hover lift sits on .backlog-cover. Dimming lives on .backlog-tile
// rather than the outer div because the entrance keyframe's opacity fill would
// override it there.
//
// Memoised: during a drag the page re-renders on every hover change, and
// nothing about a tile changes unless its own props do.
export const BacklogTile = memo(function BacklogTile({
  item,
  width,
  order,
  dimmed,
  palette,
  primary,
  onPrimary,
  caption,
  suppressTooltip,
  preview = false,
  land = false,
  onOpenMenu,
}: BacklogTileProps) {
  const { bindTooltip, hideTooltip } = useHoverTooltip();
  const pointerStart = useRef<{ x: number; y: number } | null>(null);

  const tooltipProps = suppressTooltip || preview
    ? {}
    : bindTooltip(<BacklogTooltipContent item={item} />, {
        variant: "card",
        width: 228,
        tier: "inspect",
        delay: 380,
        group: "backlog-covers",
      });

  const handlePointerDown = (event: React.PointerEvent) => {
    // The pointer is captured for the whole drag, so the tooltip opened on
    // hover would never see pointerleave. Close it on press instead.
    hideTooltip();
    pointerStart.current = { x: event.clientX, y: event.clientY };
  };

  const wasDrag = (event: React.MouseEvent) => {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start) return false;
    return Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP;
  };

  const openMenu = (event: React.MouseEvent, anchorEl: HTMLElement) => {
    if (wasDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();
    onOpenMenu({ item, rect: anchorEl.getBoundingClientRect() });
  };

  const runPrimary = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (wasDrag(event)) return;
    hideTooltip();
    onPrimary?.(item);
  };

  const height = coverHeight(width);
  const TypeIcon = getEntryTypeIcon(item.entry_type);
  const tileStyle = {
    width,
    "--backlog-glow": palette?.accent ?? FALLBACK_GLOW,
  } as CSSProperties;

  return (
    <div
      className={cn(!preview && (land ? "backlog-land" : "backlog-rise"))}
      style={preview || land ? undefined : { animationDelay: `${Math.min(order * 40, MAX_ENTRANCE_DELAY)}ms` }}
      onPointerDown={handlePointerDown}
      onContextMenu={(event) => openMenu(event, event.currentTarget)}
    >
      <div className={cn("backlog-tile", dimmed && "is-dimmed")} style={tileStyle}>
        <div
          className={cn("backlog-cover", preview && "backlog-drag-preview")}
          style={{ height }}
          onClick={(event) => openMenu(event, event.currentTarget)}
          {...tooltipProps}
        >
          <div className="backlog-cover-art">
            {item.image_url ? (
              <CoverImage
                path={item.image_url}
                variant="card"
                alt={item.name}
                sizes={`${width}px`}
                containerClassName="absolute inset-0"
                imageClassName="h-full w-full object-cover"
              />
            ) : (
              <div
                className={cn(
                  "flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br px-3",
                  getTypeGradient(item.entry_type)
                )}
              >
                <TypeIcon size={Math.round(width / 5)} className="text-white/45" />
                <p className="line-clamp-3 text-center text-[11px] font-semibold leading-tight text-white/75">
                  {item.name}
                </p>
              </div>
            )}
          </div>

          {!preview && (
            <div className="backlog-acts">
              {primary && (
                <button
                  type="button"
                  className="backlog-act"
                  onClick={runPrimary}
                  aria-label={primary === "start" ? `Start ${item.name}` : `Mark ${item.name} complete`}
                >
                  {primary === "start" ? (
                    <>
                      <Play size={11} fill="currentColor" />
                      Start
                    </>
                  ) : (
                    <>
                      <Check size={13} strokeWidth={2.6} />
                      Complete
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                className="backlog-act backlog-act-round"
                aria-label={`More actions for ${item.name}`}
                onClick={(event) => openMenu(event, event.currentTarget)}
              >
                <MoreHorizontal size={15} strokeWidth={2.4} />
              </button>
            </div>
          )}
        </div>

        {caption && !preview && <div className="mt-3">{caption}</div>}
      </div>
    </div>
  );
});
