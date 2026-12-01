import { memo, useMemo } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { StatsEntry } from "../../../lib/db";
import type { MultiLogDay } from "../../../lib/stats-logic";
import { formatDate, formatDateNoYear } from "../../../lib/dates";
import { cn } from "../../../lib/utils_ui";
import { TooltipTitle, useHoverTooltip } from "../../HoverTooltip";
import {
  AnimatedNumber,
  CoverImage,
  ExpandButton,
  PanelEmptyState,
  PlateTile,
  useEntranceDelay,
  useFitCount,
  withHover,
} from "./plate-ui";
import { bucketKeyForDate, type Granularity } from "./plate-timeline";

interface MultiLogTileProps {
  multiLogDays: MultiLogDay[];
  /** MultiLogDayEntry carries no artwork; covers are matched back by id. */
  rangedEntries: StatsEntry[];
  granularity: Granularity;
  hoveredKey: string | null;
  onHoverKey: (key: string | null) => void;
  onDateClick: (date: string) => void;
  onExpand: () => void;
}

const ROW_PX = 50;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function weekdayOf(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return WEEKDAYS[new Date(year, month - 1, day).getDay()] ?? "";
}

function scoreChipClass(score: number): string {
  if (score >= 10) return "bg-amber-400 font-bold text-[#1a1204]";
  if (score >= 8) return "bg-amber-400/20 text-amber-200";
  if (score >= 6) return "bg-white/10 text-gray-300";
  return "bg-white/5 text-gray-500";
}

export const MultiLogTile = memo(function MultiLogTile({
  multiLogDays,
  rangedEntries,
  granularity,
  hoveredKey,
  onHoverKey,
  onDateClick,
  onExpand,
}: MultiLogTileProps) {
  const { bindTooltip } = useHoverTooltip();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [listRef, fit] = useFitCount<HTMLDivElement>(ROW_PX, 6);
  const entranceDelay = useEntranceDelay();

  const coverById = useMemo(() => new Map(rangedEntries.map((entry) => [entry.id, entry.image_url])), [rangedEntries]);
  // Biggest days first, then the most recent: a three-log day outranks any two-log one.
  const days = useMemo(
    () =>
      [...multiLogDays].sort(
        (left, right) => right.entries.length - left.entries.length || right.date.localeCompare(left.date)
      ),
    [multiLogDays]
  );

  return (
    <PlateTile>
      <header className="flex shrink-0 items-baseline gap-2">
        <h3 className="text-[12.5px] font-semibold text-gray-200">Multiple logs per day</h3>
        <AnimatedNumber
          value={multiLogDays.length}
          className="ml-auto text-[22px] font-extrabold leading-none tabular-nums text-amber-400"
        />
        <span className="text-[11px] text-gray-500">{multiLogDays.length === 1 ? "day" : "days"} with 2+ logs</span>
        <span className="self-center">
          <ExpandButton label="Open the binge map" onClick={onExpand} />
        </span>
      </header>

      <div ref={listRef} className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        {days.length === 0 ? (
          <PanelEmptyState message="No day in this selection has more than one log." />
        ) : (
          days.slice(0, fit).map((day, index) => {
            const key = bucketKeyForDate(day.date, granularity);
            const dimmed = hoveredKey !== null && hoveredKey !== key;
            const covers = day.entries.slice(0, 3);
            const isBig = day.entries.length >= 3;
            const delay = entranceDelay(0.35 + index * 0.05);

            return (
              <motion.button
                key={day.date}
                type="button"
                onClick={() => onDateClick(day.date)}
                {...withHover(
                  bindTooltip(
                    <>
                      <TooltipTitle>
                        {formatDate(day.date)} · {day.entries.length} logs
                      </TooltipTitle>
                      <div className="mt-1.5 flex flex-col gap-1.5">
                        {day.entries.slice(0, 6).map((entry) => (
                          <div key={entry.id} className="flex items-center gap-2">
                            <span className="block h-10 w-7 shrink-0 overflow-hidden rounded-[3px] border border-white/10 bg-white/[0.04]">
                              <CoverImage path={coverById.get(entry.id) ?? null} className="h-full w-full" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium leading-tight text-text">{entry.name}</span>
                              <span className="block truncate text-[10.5px] leading-tight text-gray-500">{entry.entry_type}</span>
                            </span>
                            {typeof entry.review_score === "number" ? (
                              <span
                                className={cn(
                                  "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] tabular-nums",
                                  scoreChipClass(entry.review_score)
                                )}
                              >
                                {entry.review_score}
                              </span>
                            ) : null}
                          </div>
                        ))}
                        {day.entries.length > 6 ? (
                          <span className="text-[11px] text-gray-500">+{day.entries.length - 6} more</span>
                        ) : null}
                      </div>
                    </>,
                    { variant: "card", width: 260, tier: "inspect", group: "stats-multilog" }
                  ),
                  () => onHoverKey(key),
                  () => onHoverKey(null)
                )}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: dimmed ? 0.35 : 1, y: 0 }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : {
                        opacity: { duration: 0.2, delay },
                        y: { type: "spring", stiffness: 260, damping: 26, delay },
                      }
                }
                className="group flex shrink-0 items-center gap-3 rounded-lg border-t border-white/[0.05] px-1 text-left transition-colors hover:bg-white/[0.04]"
                style={{ height: ROW_PX }}
              >
                <span className="flex w-[70px] shrink-0 items-center">
                  {covers.map((entry, coverIndex) => (
                    <span
                      key={entry.id}
                      className={cn(
                        "block h-[34px] w-6 shrink-0 overflow-hidden rounded-[3px] shadow-[0_0_0_2px_#1b1b1c] transition-[margin,transform] duration-300 ease-out",
                        coverIndex > 0 && "-ml-2 group-hover:-ml-px",
                        "group-hover:-translate-y-0.5"
                      )}
                      style={{ transitionDelay: `${coverIndex * 30}ms` }}
                    >
                      <CoverImage path={coverById.get(entry.id) ?? null} className="h-full w-full" />
                    </span>
                  ))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold text-gray-100">
                    {granularity === "month" ? formatDateNoYear(day.date) : formatDate(day.date)}{" "}
                    <span className="font-normal text-gray-600">{weekdayOf(day.date)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-gray-500">
                    {day.entries.map((entry) => entry.name).join(" · ")}
                  </span>
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-px text-[10.5px] font-extrabold tabular-nums",
                    isBig ? "bg-amber-500 text-[#1a1204] shadow-[0_0_14px_rgba(245,158,11,0.35)]" : "bg-amber-400/15 text-amber-300"
                  )}
                >
                  ×{day.entries.length}
                </span>
              </motion.button>
            );
          })
        )}
      </div>
    </PlateTile>
  );
});
