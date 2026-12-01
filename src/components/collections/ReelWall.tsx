import { memo, useMemo } from "react";
import { CoverImage } from "../CoverImage";
import { useCoverPalettes } from "../../lib/cover-palette";
import { FULL_WALL_FROM, buildWallCells } from "../../lib/collections/reel";

interface ReelWallProps {
  /** Cover paths in collection order (coverless items already left out). */
  paths: readonly string[];
}

// Where each of the first three covers' colours sits in the glow.
const GLOW_SPOTS = ["45% 50%", "25% 40%", "70% 45%"];

/**
 * The collection header's backdrop: a tilted wall of the collection's own
 * covers, faded into the page with a mask (never a solid colour, so the glass
 * behind the window still reads through). It fills in as the collection
 * grows; a small collection gets a soft glow in its covers' colours behind
 * them so the header never looks bare.
 */
export const ReelWall = memo(function ReelWall({ paths }: ReelWallProps) {
  const cells = useMemo(() => buildWallCells(paths), [paths]);
  const lit = paths.length > 0 && paths.length < FULL_WALL_FROM;
  const glowPaths = useMemo(() => (lit ? paths.slice(0, 3) : []), [lit, paths]);
  const palettes = useCoverPalettes(glowPaths);

  const glow = glowPaths
    .map((path, index) => {
      const accent = palettes.get(path)?.accent;
      return accent ? `radial-gradient(circle at ${GLOW_SPOTS[index]}, ${accent} 0%, transparent 55%)` : null;
    })
    .filter(Boolean)
    .join(", ");

  return (
    <div aria-hidden className="reel-hero">
      {glow && <div className="reel-hero-glow" style={{ background: glow }} />}
      <div className="reel-wall">
        {cells.map((cell, index) =>
          cell.path ? (
            <CoverImage
              key={index}
              path={cell.path}
              alt=""
              variant="small"
              sizes="110px"
              priority="low"
              containerClassName="reel-wall-cell"
              imageClassName="h-full w-full object-cover"
            />
          ) : (
            <span key={index} className="reel-wall-cell is-empty" />
          )
        )}
      </div>
      <div className="reel-hero-shade" />
    </div>
  );
});
