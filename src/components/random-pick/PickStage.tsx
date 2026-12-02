import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { RandomPickWallItem } from "../../lib/db";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";

export type PickStageMode = "pool" | "roam" | "revealed";

const GAP = 8;
const MIN_TILE = 112;
const MAX_TILE = 280;
const TILE_RATIO = 9 / 16;
const CARD_MAX_WIDTH = 760;

interface WallLayout {
  columns: number;
  tileW: number;
  tileH: number;
  /** Left inset that centres a wall narrower than the stage. */
  offsetX: number;
}

/** How many tiles fit at the smallest size: the most covers the wall can ask for. */
export function wallCapacity(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0;
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_TILE + GAP)));
  const rows = Math.max(1, Math.floor((height + GAP) / (MIN_TILE * TILE_RATIO + GAP)));
  return columns * rows;
}

/** The biggest 16:9 tiles that still fit `count` of them in the stage, never past MAX_TILE. */
function layoutWall(count: number, width: number, height: number): WallLayout {
  const maxColumns = Math.max(1, Math.floor((width + GAP) / (MIN_TILE + GAP)));
  for (let columns = 1; columns <= maxColumns; columns += 1) {
    const tileW = Math.min(MAX_TILE, (width - GAP * (columns - 1)) / columns);
    const tileH = tileW * TILE_RATIO;
    const rows = Math.ceil(count / columns);
    if (rows * tileH + (rows - 1) * GAP <= height) {
      const used = Math.min(count, columns) * (tileW + GAP) - GAP;
      return { columns, tileW, tileH, offsetX: Math.max(0, (width - used) / 2) };
    }
  }
  const tileW = (width - GAP * (maxColumns - 1)) / maxColumns;
  return { columns: maxColumns, tileW, tileH: tileW * TILE_RATIO, offsetX: 0 };
}

interface PickStageProps {
  items: readonly RandomPickWallItem[];
  mode: PickStageMode;
  /** The tile the light is on while roaming. */
  highlightId: number | null;
  /** The pick's tile: emptied and outlined while its card is out. */
  pickId: number | null;
  accent: string;
  onSize: (width: number, height: number) => void;
  /** The revealed card, laid over the wall. */
  card: ReactNode;
  empty?: ReactNode;
}

/**
 * The whole pool as a wall of 16:9 covers, sized so every tile fits without
 * scrolling. Picking roams a light over it; the pick then lifts out of its
 * slot into a card while the wall dims behind it.
 */
export function PickStage({ items, mode, highlightId, pickId, accent, onSize, card, empty }: PickStageProps) {
  const reducedMotion = useReducedMotion();
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onSizeRef = useRef(onSize);
  onSizeRef.current = onSize;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => {
      const next = { width: stage.clientWidth, height: stage.clientHeight };
      setSize((current) => (current.width === next.width && current.height === next.height ? current : next));
      onSizeRef.current(next.width, next.height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => (size.width > 0 ? layoutWall(Math.max(1, items.length), size.width, size.height) : null),
    [items.length, size.height, size.width],
  );

  const roaming = mode === "roam";
  const revealed = mode === "revealed";
  const pickIndex = pickId == null ? -1 : items.findIndex((item) => item.id === pickId);

  // Where the pick's slot sits relative to the stage's centre, and how small it
  // is next to the card: the card starts there and grows into place.
  const lift = useMemo(() => {
    if (!layout || pickIndex < 0 || size.width === 0) return null;
    const column = pickIndex % layout.columns;
    const row = Math.floor(pickIndex / layout.columns);
    const x = layout.offsetX + column * (layout.tileW + GAP) + layout.tileW / 2;
    const y = row * (layout.tileH + GAP) + layout.tileH / 2;
    const cardWidth = Math.min(CARD_MAX_WIDTH, size.width - 48);
    return { x: x - size.width / 2, y: y - size.height / 2, scale: layout.tileW / cardWidth };
  }, [layout, pickIndex, size.height, size.width]);

  return (
    <div ref={stageRef} className="rp-stage">
      {layout && items.length > 0 && (
        <div
          aria-hidden="true"
          className={cn("rp-wall", revealed && "is-dimmed")}
          style={{
            gridTemplateColumns: `repeat(${layout.columns}, ${layout.tileW}px)`,
            gridAutoRows: `${layout.tileH}px`,
            paddingLeft: layout.offsetX,
          }}
        >
          <AnimatePresence initial={false}>
            {items.map((item) => {
              const lit = roaming && item.id === highlightId;
              const emptied = revealed && item.id === pickId;
              return (
                <motion.div
                  key={item.id}
                  layout={reducedMotion ? false : "position"}
                  initial={reducedMotion ? false : { opacity: 0, scale: 0.86 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.86 }}
                  transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
                  className="relative"
                  style={{ zIndex: lit ? 5 : 1 }}
                >
                  <WallTile item={item} lit={lit} dim={roaming && !lit} emptied={emptied} accent={accent} width={layout.tileW} />
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
      {items.length === 0 && empty}

      <div className="rp-card-layer">
        <AnimatePresence>
          {revealed && card && (
            <motion.div
              key="card"
              initial={reducedMotion || !lift ? { opacity: 0 } : { x: lift.x, y: lift.y, scale: lift.scale, opacity: 0.6 }}
              animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
              exit={reducedMotion || !lift ? { opacity: 0 } : { x: lift.x, y: lift.y, scale: lift.scale, opacity: 0 }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.7, ease: [0.2, 0.85, 0.25, 1] }}
              className="rp-card-motion"
              style={{ width: Math.min(CARD_MAX_WIDTH, Math.max(0, size.width - 48)) }}
            >
              {card}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function WallTile({
  item,
  lit,
  dim,
  emptied,
  accent,
  width,
}: {
  item: RandomPickWallItem;
  lit: boolean;
  dim: boolean;
  emptied: boolean;
  accent: string;
  width: number;
}) {
  const Icon = getEntryTypeIcon(item.entry_type);
  return (
    <div
      className={cn("rp-tile", lit && "is-lit", dim && "is-dim", emptied && "is-emptied")}
      style={lit ? { boxShadow: `0 0 0 3px #ffffff, 0 0 34px 6px color-mix(in srgb, ${accent} 75%, transparent)` } : undefined}
    >
      {item.image_url ? (
        <CoverImage
          path={item.image_url}
          variant="card"
          sizes={`${Math.ceil(width)}px`}
          alt=""
          showSkeleton={false}
          containerClassName="rp-tile-art absolute inset-0"
          imageClassName="h-full w-full object-cover"
          draggable={false}
        />
      ) : (
        <span className="rp-tile-art absolute inset-0 flex items-center justify-center" style={{ color: getTypeAccentHex(item.entry_type) }}>
          <Icon size={Math.min(26, width * 0.18)} strokeWidth={1.75} />
        </span>
      )}
    </div>
  );
}
