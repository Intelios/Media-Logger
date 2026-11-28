import { formatCardRating, getRatingHex } from "../lib/media-config";
import { cn } from "../lib/utils_ui";

/** Unfilled part of the ring, laid over the solid palette shadow. */
const RING_TRACK = "rgba(255, 255, 255, 0.2)";

interface ScoreRingProps {
  score: number;
  /** The disc and halo colour: the cover's palette shadow (or its fallback). */
  shadow: string;
  /** Size and placement; the ring itself is always a 3px conic band. */
  className?: string;
  /** Number size, e.g. "text-sm". */
  textClassName?: string;
}

/**
 * The poster card's score: a ring that fills to the score in the rating
 * colour, on a solid disc of the cover's palette shadow, so the unfilled track
 * reads the same on busy or bright art. A 10/10 glows green.
 *
 * Callers render nothing for unscored entries — unscored isn't always unrated.
 */
export function ScoreRing({ score, shadow, className, textClassName = "text-sm" }: ScoreRingProps) {
  const glow = score === 10 ? "0 0 14px rgba(52, 211, 153, 0.7)" : "0 4px 12px rgba(0, 0, 0, 0.45)";
  return (
    <div
      role="img"
      aria-label={`Score ${formatCardRating(score)} out of 10`}
      className={cn("shrink-0 rounded-full p-[3px] transition-colors duration-500", className)}
      style={{
        backgroundColor: shadow,
        backgroundImage: `conic-gradient(${getRatingHex(score)} 0% ${score * 10}%, ${RING_TRACK} ${score * 10}% 100%)`,
        boxShadow: `0 0 0 2px ${shadow}, ${glow}`,
      }}
    >
      <div
        className={cn(
          "flex h-full w-full items-center justify-center rounded-full font-extrabold tabular-nums text-white transition-colors duration-500",
          textClassName,
        )}
        style={{ backgroundColor: shadow }}
      >
        {formatCardRating(score)}
      </div>
    </div>
  );
}
