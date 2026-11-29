import { memo } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { StatItem } from "../../../lib/stats-logic";
import { cn } from "../../../lib/utils_ui";
import { TooltipDetail, TooltipTitle, useHoverTooltip } from "../../HoverTooltip";
import { PLATE_COLORS } from "./plate-config";
import { PanelEmptyState, PlateTile, TileHeading, useEntranceDelay } from "./plate-ui";

interface ScoresTileProps {
  /** selectRatingDistribution's buckets: "10" down to "1", plus "0" when used. */
  ratings: StatItem[];
  average: number | null;
  comparisonAverage: number | null;
  perfectCount: number;
  onPerfectClick: () => void;
}

interface BreakdownRow {
  label: string;
  count: number;
}

/** 10 down to 5 get a row each; the rarely used bottom of the scale shares one. */
function toBreakdown(ratings: StatItem[]): BreakdownRow[] {
  const countOf = (score: number) => ratings.find((rating) => Number(rating.name) === score)?.count ?? 0;
  const rows: BreakdownRow[] = [10, 9, 8, 7, 6, 5].map((score) => ({ label: String(score), count: countOf(score) }));
  const usesZero = ratings.some((rating) => rating.name === "0");
  rows.push({
    label: usesZero ? "0–4" : "1–4",
    count: [4, 3, 2, 1, 0].reduce((sum, score) => sum + countOf(score), 0),
  });
  return rows;
}

export const ScoresTile = memo(function ScoresTile({
  ratings,
  average,
  comparisonAverage,
  perfectCount,
  onPerfectClick,
}: ScoresTileProps) {
  const { bindTooltip } = useHoverTooltip();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const entranceDelay = useEntranceDelay();

  const rows = toBreakdown(ratings);
  const rated = rows.reduce((sum, row) => sum + row.count, 0);
  const widest = Math.max(...rows.map((row) => row.count), 1);
  const mode = rows.reduce((best, row) => (row.count > best.count ? row : best), rows[0]);
  const share = (count: number) => (rated > 0 ? Math.round((count / rated) * 100) : 0);
  const nineOrHigher = rows[0].count + rows[1].count;

  const detail =
    average !== null && comparisonAverage !== null
      ? `avg ${average.toFixed(1)} · was ${comparisonAverage.toFixed(1)}`
      : `${rated} rated`;

  const facts = [
    { label: "Most given", value: rated > 0 ? mode.label : "–" },
    { label: "9 or higher", value: rated > 0 ? `${share(nineOrHigher)}%` : "–" },
  ];

  return (
    <PlateTile>
      <TileHeading title="Scores" detail={detail} />

      {rated === 0 ? (
        <div className="mt-3 flex min-h-0 flex-1">
          <PanelEmptyState message="Nothing in this selection has a score yet." />
        </div>
      ) : (
        <div className="mt-3 flex min-h-0 flex-1 flex-col justify-between">
          {rows.map((row, index) => {
            const isMode = row === mode && row.count > 0;
            return (
              <div
                key={row.label}
                className="group grid cursor-default grid-cols-[26px_minmax(0,1fr)_26px_32px] items-center gap-2"
                {...bindTooltip(
                  <>
                    <TooltipTitle>Scored {row.label}</TooltipTitle>
                    <TooltipDetail>
                      {row.count} {row.count === 1 ? "entry" : "entries"} · {share(row.count)}% of rated
                    </TooltipDetail>
                  </>,
                  { immediate: true }
                )}
              >
                <span
                  className={cn(
                    "text-[12px] font-bold tabular-nums transition-colors",
                    row.count > 0 ? "text-gray-200 group-hover:text-white" : "text-gray-600"
                  )}
                >
                  {row.label}
                </span>
                <span className="h-2.5 overflow-hidden rounded-[3px] bg-white/[0.04]">
                  <motion.span
                    className="block h-full rounded-[3px] transition-[filter] duration-150 group-hover:brightness-125"
                    style={{ backgroundColor: isMode ? PLATE_COLORS.score : "rgba(52,211,153,0.42)" }}
                    initial={prefersReducedMotion ? false : { width: "0%" }}
                    animate={{ width: `${(row.count / widest) * 100}%` }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 180, damping: 26, delay: entranceDelay(0.25 + index * 0.05) }
                    }
                  />
                </span>
                <span
                  className={cn(
                    "text-right text-[12px] font-bold tabular-nums",
                    row.count > 0 ? "text-gray-200" : "text-gray-600"
                  )}
                >
                  {row.count}
                </span>
                <span className="text-right text-[10.5px] tabular-nums text-gray-600">
                  {row.count > 0 ? `${share(row.count)}%` : ""}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 grid shrink-0 grid-cols-3 gap-2 border-t border-white/[0.06] pt-2.5">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <div className="truncate text-[10px] text-gray-500">{fact.label}</div>
            <div className="mt-0.5 text-[15px] font-extrabold tabular-nums text-white">{fact.value}</div>
          </div>
        ))}
        <button
          type="button"
          disabled={perfectCount === 0}
          onClick={onPerfectClick}
          {...bindTooltip(<span className="text-xs font-medium text-text">Open every perfect 10</span>, {
            width: "content",
            className: "rounded-lg px-3 py-1.5 whitespace-nowrap",
          })}
          className="group min-w-0 rounded-md text-left disabled:cursor-default"
        >
          <div
            className={cn(
              "truncate text-[10px] text-gray-500 transition-colors",
              perfectCount > 0 && "group-hover:text-gray-300"
            )}
          >
            Perfect 10s
          </div>
          <div
            className={cn(
              "mt-0.5 text-[15px] font-extrabold tabular-nums text-white transition-colors",
              perfectCount > 0 && "group-hover:text-emerald-300"
            )}
          >
            {perfectCount}
          </div>
        </button>
      </div>
    </PlateTile>
  );
});
