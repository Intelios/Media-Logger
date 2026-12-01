import { memo } from "react";
import { AnimatePresence, motion, useReducedMotion, type Transition } from "framer-motion";
import type { TimelineBucket } from "../../../lib/stats-logic";
import { cn } from "../../../lib/utils_ui";
import { getRatingTextColor } from "../../../lib/media-config";
import { TooltipDetail, TooltipTitle, useHoverTooltip } from "../../HoverTooltip";
import { PLATE_COLORS } from "./plate-config";
import { AnimatedNumber, DeltaText, PlateTile, RangeChip, useEntranceDelay, withHover } from "./plate-ui";
import {
  bucketLongLabel,
  bucketName,
  formatDelta,
  scoreAxis,
  scoreExtremes,
  type Granularity,
} from "./plate-timeline";

interface ScoreTileProps {
  timeline: TimelineBucket[];
  /** Month buckets of the comparison year, drawn only when Compare is on. */
  comparisonTimeline: TimelineBucket[] | null;
  comparisonYear: string | null;
  granularity: Granularity;
  activeYear: string;
  /** Average of the narrowed selection; null when nothing in it is rated. */
  average: number | null;
  ratedCount: number;
  comparisonAverage: number | null;
  scopeLabel: string;
  rangeLabel: string | null;
  selectedKey: string | null;
  hoveredKey: string | null;
  onHoverKey: (key: string | null) => void;
  onPickKey: (key: string) => void;
  onClearRange: () => void;
}

interface ChartPoint {
  key: string;
  index: number;
  value: number;
}

interface Segment {
  key: string;
  from: ChartPoint;
  to: ChartPoint;
  /** Joins two scored months across an unscored gap — drawn dotted. */
  bridge: boolean;
}

const SPRING: Transition = { type: "spring", stiffness: 240, damping: 28, mass: 0.9 };
const DRAW_DELAY = 0.12;
const DRAW_DURATION = 0.85;

function toSegments(points: ChartPoint[]): Segment[] {
  const segments: Segment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    segments.push({ key: `${from.key}-${to.key}`, from, to, bridge: to.index !== from.index + 1 });
  }
  return segments;
}

function LineSegments({
  segments,
  x,
  y,
  color,
  width,
  dashed = false,
  opacity = 1,
  instant,
}: {
  segments: Segment[];
  x: (index: number) => number;
  y: (value: number) => number;
  color: string;
  width: number;
  dashed?: boolean;
  opacity?: number;
  instant: boolean;
}) {
  return (
    <AnimatePresence initial={false}>
      {segments.map((segment) => (
        <motion.line
          key={segment.key}
          initial={{ opacity: 0 }}
          animate={{
            x1: x(segment.from.index) * 10,
            y1: y(segment.from.value) * 10,
            x2: x(segment.to.index) * 10,
            y2: y(segment.to.value) * 10,
            opacity: segment.bridge ? opacity * 0.5 : opacity,
          }}
          exit={{ opacity: 0 }}
          transition={instant ? { duration: 0 } : SPRING}
          stroke={color}
          strokeWidth={segment.bridge ? width * 0.8 : width}
          strokeLinecap="round"
          strokeDasharray={segment.bridge ? "2 7" : dashed ? "6 5" : undefined}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </AnimatePresence>
  );
}

export const ScoreTile = memo(function ScoreTile({
  timeline,
  comparisonTimeline,
  comparisonYear,
  granularity,
  activeYear,
  average,
  ratedCount,
  comparisonAverage,
  scopeLabel,
  rangeLabel,
  selectedKey,
  hoveredKey,
  onHoverKey,
  onPickKey,
  onClearRange,
}: ScoreTileProps) {
  const { bindTooltip } = useHoverTooltip();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const entranceDelay = useEntranceDelay();

  const count = timeline.length;
  const comparison =
    comparisonTimeline && granularity === "month" && comparisonTimeline.length === count ? comparisonTimeline : null;

  const points: ChartPoint[] = timeline.flatMap((bucket, index) =>
    bucket.averageScore === null ? [] : [{ key: bucket.key, index, value: bucket.averageScore }]
  );
  const comparisonPoints: ChartPoint[] = comparison
    ? comparison.flatMap((bucket, index) =>
        bucket.averageScore === null ? [] : [{ key: bucket.key, index, value: bucket.averageScore }]
      )
    : [];

  const axis = scoreAxis([...points, ...comparisonPoints].map((point) => point.value));
  const xPct = (index: number) => ((index + 0.5) / Math.max(count, 1)) * 100;
  const yPct = (value: number) => (1 - (value - axis.low) / (axis.high - axis.low)) * 100;

  const { best, lowest } = scoreExtremes(timeline);
  const unit = granularity === "month" ? "month" : "year";
  const focusKey = hoveredKey ?? selectedKey;
  const focusIndex = focusKey === null ? -1 : timeline.findIndex((bucket) => bucket.key === focusKey);
  const hoveredPoint = hoveredKey === null ? null : points.find((point) => point.key === hoveredKey) ?? null;

  const delta = average !== null && comparisonAverage !== null ? average - comparisonAverage : null;
  const comparisonLabel =
    comparisonYear && selectedKey !== null && granularity === "month"
      ? `${bucketName(selectedKey, granularity).slice(0, 3)} ${comparisonYear}`
      : comparisonYear;

  const instant = prefersReducedMotion;
  // Each dot lands as the line wipe passes it.
  const revealDelay = (index: number) => (instant ? 0 : entranceDelay(DRAW_DELAY + (xPct(index) / 100) * DRAW_DURATION));

  const renderTooltip = (bucket: TimelineBucket, index: number) => {
    const previous = comparison?.[index]?.averageScore ?? null;
    const isSelected = bucket.key === selectedKey;

    return (
      <>
        <TooltipTitle>{bucketLongLabel(bucket.key, granularity, activeYear)}</TooltipTitle>
        {bucket.averageScore === null ? (
          <TooltipDetail>
            {bucket.completions > 0 ? `${bucket.completions} logged, none rated` : "Nothing logged"}
          </TooltipDetail>
        ) : (
          <>
            <div className="mt-1 flex items-baseline gap-1">
              <span
                className={cn(
                  "text-2xl font-bold leading-none tabular-nums",
                  getRatingTextColor(bucket.averageScore)
                )}
              >
                {bucket.averageScore.toFixed(1)}
              </span>
              <span className="text-[11px] text-text-subtle">/10</span>
            </div>
            <TooltipDetail>
              from {bucket.ratedCount} rated · {bucket.completions} logged
            </TooltipDetail>
          </>
        )}
        {comparisonYear && previous !== null ? (
          <TooltipDetail>
            {comparisonYear}: {previous.toFixed(1)}
            {bucket.averageScore !== null ? ` · ${formatDelta(bucket.averageScore - previous, 1)}` : ""}
          </TooltipDetail>
        ) : null}
        <div className="mt-1.5 text-[10.5px] text-gray-500">
          {isSelected
            ? `Click to show all of ${granularity === "month" ? activeYear : "time"}`
            : `Click to focus ${bucketName(bucket.key, granularity)}`}
        </div>
      </>
    );
  };

  return (
    <PlateTile className="px-[18px] pb-2.5">
      <div className="flex shrink-0 items-start gap-4">
        <div className="min-w-0">
          <h3 className="text-[12.5px] font-semibold text-gray-200">Average score</h3>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            {average === null ? (
              <span className="text-[44px] font-extrabold leading-none tracking-[-0.03em] text-gray-600">–</span>
            ) : (
              <AnimatedNumber
                value={average}
                digits={1}
                className="text-[44px] font-extrabold leading-none tracking-[-0.03em] tabular-nums text-white"
              />
            )}
            <span className="whitespace-nowrap text-[11px] tabular-nums text-gray-500">
              {ratedCount} rated · {scopeLabel}
            </span>
            {delta !== null && comparisonLabel ? (
              <DeltaText text={`${formatDelta(delta, 1)} on ${comparisonLabel}`} direction={Number(delta.toFixed(1))} />
            ) : null}
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-start gap-5">
          {[
            { label: `Best ${unit}`, bucket: best, tone: "text-emerald-400" },
            { label: `Lowest ${unit}`, bucket: lowest, tone: "text-gray-400" },
          ].map(({ label, bucket, tone }) =>
            bucket && bucket.averageScore !== null ? (
              <button
                key={label}
                type="button"
                onPointerEnter={() => onHoverKey(bucket.key)}
                onPointerLeave={() => onHoverKey(null)}
                onClick={() => onPickKey(bucket.key)}
                className="group rounded-md text-left"
              >
                <div className="text-[11px] text-gray-500 transition-colors group-hover:text-gray-300">{label}</div>
                <div className="mt-0.5 whitespace-nowrap text-[13px] font-semibold tabular-nums text-gray-200">
                  {bucketName(bucket.key, granularity)}{" "}
                  <span className={tone}>{bucket.averageScore.toFixed(1)}</span>
                </div>
              </button>
            ) : null
          )}
          {rangeLabel ? <RangeChip label={rangeLabel} onClear={onClearRange} /> : null}
        </div>
      </div>

      {points.length === 0 ? (
        <div className="mt-4 flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed border-white/10 text-[12px] text-gray-500">
          Nothing in this selection has a score yet.
        </div>
      ) : (
        <>
          <div className="relative mt-7 min-h-0 flex-1" style={{ marginLeft: 26 }}>
            {axis.ticks.map((tick) => (
              <div key={tick} className="pointer-events-none absolute inset-x-0" style={{ top: `${yPct(tick)}%` }}>
                <div className="border-t border-white/[0.05]" />
                <span className="absolute right-[calc(100%+9px)] -translate-y-1/2 text-[10px] tabular-nums text-gray-600">
                  {tick}
                </span>
              </div>
            ))}

            {/* Selected month: a steady column. Hovered month: a lighter one that slides with the pointer. */}
            <motion.div
              className="pointer-events-none absolute -top-6 bottom-0 rounded-lg bg-white/[0.06]"
              initial={false}
              animate={{
                left: `${(Math.max(timeline.findIndex((bucket) => bucket.key === selectedKey), 0) / count) * 100}%`,
                width: `${100 / count}%`,
                opacity: selectedKey === null ? 0 : 1,
              }}
              transition={instant ? { duration: 0 } : SPRING}
            />
            <motion.div
              className="pointer-events-none absolute -top-6 bottom-0 rounded-lg bg-emerald-400/[0.06]"
              initial={false}
              animate={{
                left: `${(Math.max(focusIndex, 0) / count) * 100}%`,
                width: `${100 / count}%`,
                opacity: hoveredKey === null || hoveredKey === selectedKey ? 0 : 1,
              }}
              transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.15 } }}
            />

            {/* The line wipes in left to right on first view; after that it morphs between selections. */}
            <motion.div
              className="pointer-events-none absolute inset-0"
              initial={instant ? false : { clipPath: "inset(-10% 105% -10% -5%)" }}
              animate={{ clipPath: "inset(-10% -5% -10% -5%)" }}
              transition={{ duration: DRAW_DURATION, delay: DRAW_DELAY, ease: [0.45, 0, 0.2, 1] }}
            >
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="absolute inset-0 h-full w-full overflow-visible"
              >
                {comparison ? (
                  <LineSegments
                    segments={toSegments(comparisonPoints)}
                    x={xPct}
                    y={yPct}
                    color={PLATE_COLORS.comparison}
                    width={1.5}
                    dashed
                    opacity={0.75}
                    instant={instant}
                  />
                ) : null}
                <LineSegments
                  segments={toSegments(points)}
                  x={xPct}
                  y={yPct}
                  color={PLATE_COLORS.score}
                  width={2.5}
                  instant={instant}
                />
              </svg>
            </motion.div>

            {/* A hairline from the hovered point down to the axis. */}
            <motion.div
              className="pointer-events-none absolute bottom-0 w-px bg-gradient-to-b from-emerald-300/50 to-transparent"
              initial={false}
              animate={{
                left: `${hoveredPoint ? xPct(hoveredPoint.index) : 0}%`,
                top: `${hoveredPoint ? yPct(hoveredPoint.value) : 100}%`,
                opacity: hoveredPoint ? 1 : 0,
              }}
              transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.15 } }}
            />

            {points.map((point) => {
              const isHovered = point.key === hoveredKey;
              const isSelected = point.key === selectedKey;
              const dimmed = hoveredKey !== null ? !isHovered : selectedKey !== null && !isSelected;
              const delay = revealDelay(point.index);

              return (
                <motion.div
                  key={point.key}
                  className="pointer-events-none absolute"
                  initial={instant ? false : { left: `${xPct(point.index)}%`, top: `${yPct(point.value)}%`, opacity: 0, scale: 0.4 }}
                  animate={{
                    left: `${xPct(point.index)}%`,
                    top: `${yPct(point.value)}%`,
                    opacity: dimmed ? 0.4 : 1,
                    scale: 1,
                  }}
                  transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.2, delay }, scale: { ...SPRING, delay } }}
                >
                  <motion.span
                    className="absolute block h-[10px] w-[10px] rounded-full"
                    style={{ left: -5, top: -5, backgroundColor: PLATE_COLORS.score }}
                    initial={false}
                    animate={{
                      scale: isHovered ? 1.65 : isSelected ? 1.35 : 1,
                      boxShadow: isHovered
                        ? "0 0 0 3px #19191a, 0 0 0 6px rgba(52,211,153,0.22), 0 0 22px rgba(52,211,153,0.65)"
                        : "0 0 0 3px #19191a, 0 0 0 6px rgba(52,211,153,0), 0 0 0px rgba(52,211,153,0)",
                    }}
                    transition={instant ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 22 }}
                  />
                  <motion.span
                    className={cn(
                      "absolute left-0 block whitespace-nowrap font-bold tabular-nums",
                      isHovered ? "text-white" : "text-gray-100"
                    )}
                    style={{ x: "-50%", bottom: 9, fontSize: 12, transformOrigin: "50% 100%" }}
                    initial={false}
                    animate={{ scale: isHovered ? 1.22 : 1, y: isHovered ? -3 : 0 }}
                    transition={instant ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 24 }}
                  >
                    {point.value.toFixed(1)}
                  </motion.span>
                </motion.div>
              );
            })}

            <div
              className="absolute -top-6 bottom-0 left-0 right-0 grid"
              style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
              onPointerLeave={() => onHoverKey(null)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHoverKey(null);
              }}
            >
              {timeline.map((bucket, index) => (
                <button
                  key={bucket.key}
                  type="button"
                  aria-label={`${bucketLongLabel(bucket.key, granularity, activeYear)}: ${
                    bucket.averageScore === null ? "no score" : `average ${bucket.averageScore.toFixed(1)}`
                  }`}
                  aria-pressed={bucket.key === selectedKey}
                  onClick={() => onPickKey(bucket.key)}
                  {...withHover(
                    bindTooltip(renderTooltip(bucket, index), {
                      variant: "card",
                      width: 220,
                      tier: "inspect",
                      group: "stats-score-timeline",
                    }),
                    () => onHoverKey(bucket.key),
                    () => undefined
                  )}
                  className="cursor-pointer rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-emerald-300/50"
                />
              ))}
            </div>
          </div>

          <div
            className="mt-1 grid h-[22px] shrink-0 items-end"
            style={{ marginLeft: 26, gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
          >
            {timeline.map((bucket) => {
              const isFocus = bucket.key === focusKey;
              return (
                <span
                  key={bucket.key}
                  className={cn(
                    "text-center text-[11px] transition-colors duration-150",
                    isFocus ? "font-bold text-white" : selectedKey !== null ? "text-gray-600" : "text-gray-500"
                  )}
                >
                  {bucket.label}
                </span>
              );
            })}
          </div>
        </>
      )}
    </PlateTile>
  );
});
