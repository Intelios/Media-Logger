import { Captions, Check, RotateCcw, Trophy } from "lucide-react";
import type { MediaEntry } from "../../lib/db";
import { getReplayTerm } from "../../lib/media-config";
import { useHoverTooltip } from "../HoverTooltip";

interface EntryFlagsProps {
  entry: MediaEntry;
  size?: number;
  /** Posters show Platinum as their frame; elsewhere it needs a glyph. */
  showPlatinum?: boolean;
}

/** The poster card's flag glyphs (replay, local copy, subtitles), as bare coloured icons. */
export function EntryFlags({ entry, size = 14, showPlatinum = false }: EntryFlagsProps) {
  const { bindTooltip } = useHoverTooltip();
  const isGame = (entry.entry_type || "").toLowerCase().includes("game");
  const platinum = showPlatinum && isGame && entry.is_platinum === 1;
  const replay = entry.is_rewatch === 1;
  const localCopy = entry.own_local_copy === 1;
  const subtitles = entry.has_subtitles === 1;
  if (!platinum && !replay && !localCopy && !subtitles) return null;
  const replayTerm = getReplayTerm(entry.entry_type).label;

  return (
    <span className="flex shrink-0 items-center gap-2">
      {platinum && (
        <span
          role="img"
          aria-label="Platinum"
          className="inline-flex text-cyan-200"
          {...bindTooltip(
            <span className="text-cyan-200">Platinum / 100% Completed</span>,
            { variant: "label", tone: "cyan", group: "entry-flags" }
          )}
        >
          <Trophy size={size} />
        </span>
      )}
      {replay && (
        <span
          role="img"
          aria-label={replayTerm}
          className="inline-flex text-amber-400"
          {...bindTooltip(
            <span className="text-amber-400">{replayTerm}</span>,
            { variant: "label", group: "entry-flags" }
          )}
        >
          <RotateCcw size={size} />
        </span>
      )}
      {localCopy && (
        <span
          role="img"
          aria-label="Own local copy"
          className="inline-flex text-emerald-400"
          {...bindTooltip(
            <span className="text-emerald-400">Own Local Copy</span>,
            { variant: "label", group: "entry-flags" }
          )}
        >
          <Check size={size} strokeWidth={2.25} />
        </span>
      )}
      {subtitles && (
        <span
          role="img"
          aria-label="Subtitles"
          className="inline-flex text-orange-400"
          {...bindTooltip(
            <span className="text-orange-400">Subtitles</span>,
            { variant: "label", group: "entry-flags" }
          )}
        >
          <Captions size={size} />
        </span>
      )}
    </span>
  );
}
