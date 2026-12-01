import { memo } from "react";
import { motion, useReducedMotion, type Transition } from "framer-motion";
import type { StatItem, TimelineBucket } from "../../../lib/stats-logic";
import { cn } from "../../../lib/utils_ui";
import { TooltipDetail, TooltipTitle, useHoverTooltip } from "../../HoverTooltip";
import { PLATE_COLORS } from "./plate-config";
import { AnimatedNumber, DeltaText, ExpandButton, PlateTile, useEntranceDelay, withHover } from "./plate-ui";
import {
  bucketLongLabel,
  bucketName,
  countTicks,
  elapsedBucketCount,
  formatDelta,
  runningTotals,
  type Granularity,
} from "./plate-timeline";

interface CompletionsTileProps {
  timeline: TimelineBucket[];
  /** Month buckets of the comparison year; present only while Compare is on. */
  comparisonTimeline: TimelineBucket[] | null;
  comparisonYear: string | null;
  granularity: Granularity;
  activeYear: string;
  /** Completions in the narrowed selection. */
  total: number;
  comparisonTotal: number | null;
  replays: number;
  mediaTypeBreakdown: StatItem[];
  selectedKey: string | null;
  hoveredKey: string | null;
  onHoverKey: (key: string | null) => void;
  onPickKey: (key: string) => void;
  onExpand: () => void;
}

// The light tone of each type's badge colour, so a type reads the same here as on its cards.
const TYPE_HEX: Record<string, string> = {
  Movie: "#60a5fa",
  Show: "#22d3ee",
  Anime: "#f472b6",
  Book: "#fbbf24",
  Album: "#34d399",
  "K-Drama": "#2dd4bf",
  Game: "#c084fc",
  JAV: "#fb7185",
  Hentai: "#fb7185",
  "Adult Visual Novel": "#818cf8",
  Other: "#9ca3af",
};

const SPRING: Transition = { type: "spring", stiffness: 220, damping: 30, mass: 0.9 };
const DRAW_DELAY = 0.2;
const DRAW_DURATION = 0.9;

interface Fact {
  label: string;
  value: string;
  key?: string;
}

export const CompletionsTile = memo(function CompletionsTile({
  timeline,
  comparisonTimeline,
  comparisonYear,
  granularity,
  activeYear,
  total,
  comparisonTotal,
  replays,
  mediaTypeBreakdown,
  selectedKey,
  hoveredKey,
  onHoverKey,
  onPickKey,
  onExpand,
}: CompletionsTileProps) {
  const { bindTooltip } = useHoverTooltip();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const instant = prefersReducedMotion;
  const entranceDelay = useEntranceDelay();

  const count = Math.max(timeline.length, 1);
  const comparing = comparisonYear !== null && comparisonTimeline !== null && granularity === "month";
  const elapsed = elapsedBucketCount(timeline, granularity, activeYear);
  const totals = runningTotals(timeline, elapsed);
  const comparisonTotals = comparing && comparisonTimeline ? runningTotals(comparisonTimeline, comparisonTimeline.length) : [];
  const periodTotal = totals[totals.length - 1] ?? 0;
  const comparisonPeriodTotal = comparisonTotals[comparisonTotals.length - 1] ?? 0;

  const top = Math.max(periodTotal, comparisonPeriodTotal, 1) * 1.12;
  const ticks = countTicks(top);
  const xPct = (index: number) => ((index + 0.5) / count) * 100;
  const yPct = (value: number) => (1 - value / top) * 100;
  const toPath = (values: number[]) =>
    `M 0 1000 ${values.map((value, index) => `L ${(xPct(index) * 10).toFixed(1)} ${(yPct(value) * 10).toFixed(1)}`).join(" ")}`;

  const linePath = totals.length > 0 ? toPath(totals) : "";
  const areaPath = totals.length > 0 ? `${linePath} L ${(xPct(totals.length - 1) * 10).toFixed(1)} 1000 Z` : "";
  const comparisonPath = comparisonTotals.length > 0 ? toPath(comparisonTotals) : "";

  const passIndex = comparing ? totals.findIndex((value) => value > comparisonPeriodTotal) : -1;
  const lastIndex = totals.length - 1;
  const comparisonLastIndex = comparisonTotals.length - 1;
  const mainOnTop = !comparing || periodTotal >= comparisonPeriodTotal;

  const focusKey = hoveredKey ?? selectedKey;
  const focusIndex = focusKey === null ? -1 : timeline.findIndex((bucket) => bucket.key === focusKey);
  const selectedIndex = selectedKey === null ? -1 : timeline.findIndex((bucket) => bucket.key === selectedKey);
  const hoveredIndex = hoveredKey === null ? -1 : timeline.findIndex((bucket) => bucket.key === hoveredKey);
  const hoverOnLine = hoveredIndex >= 0 && hoveredIndex < totals.length;

  const unit = granularity === "month" ? "month" : "year";
  const delta = comparisonTotal !== null ? total - comparisonTotal : null;
  const comparisonLabel =
    comparisonYear && selectedKey !== null && granularity === "month"
      ? `${bucketName(selectedKey, granularity).slice(0, 3)} ${comparisonYear}`
      : comparisonYear;

  // Facts are read off the whole period, like the chart they sit under.
  const happened = timeline.slice(0, elapsed);
  const busiest = happened.reduce<TimelineBucket | null>(
    (best, bucket) => (!best || bucket.completions > best.completions ? bucket : best),
    null
  );
  const quietest = happened.reduce<TimelineBucket | null>(
    (least, bucket) => (!least || bucket.completions < least.completions ? bucket : least),
    null
  );
  const perBucket = happened.length > 0 ? periodTotal / happened.length : 0;
  const facts: Fact[] = [];
  if (comparing && comparisonYear) {
    if (passIndex >= 0) {
      facts.push({ label: `Passed ${comparisonYear}`, value: bucketName(timeline[passIndex].key, granularity), key: timeline[passIndex].key });
    } else {
      facts.push({
        label: `Against ${comparisonYear}`,
        value: periodTotal === comparisonPeriodTotal ? "Level" : `${comparisonPeriodTotal - periodTotal} behind`,
      });
    }
  }
  if (busiest) {
    facts.push({ label: `Busiest ${unit}`, value: `${bucketName(busiest.key, granularity)} · ${busiest.completions}`, key: busiest.key });
  }
  if (!comparing && quietest && quietest !== busiest) {
    facts.push({ label: `Quietest ${unit}`, value: `${bucketName(quietest.key, granularity)} · ${quietest.completions}`, key: quietest.key });
  }
  facts.push({ label: `Per ${unit}`, value: perBucket.toFixed(1) });

  const typeTotal = mediaTypeBreakdown.reduce((sum, item) => sum + item.count, 0);

  const renderTooltip = (bucket: TimelineBucket, index: number) => {
    const name = bucketName(bucket.key, granularity);
    if (index >= totals.length) {
      return (
        <>
          <TooltipTitle>{bucketLongLabel(bucket.key, granularity, activeYear)}</TooltipTitle>
          <TooltipDetail>Still to come</TooltipDetail>
        </>
      );
    }

    const soFar = totals[index];
    const then = comparisonTotals[index];
    return (
      <>
        <TooltipTitle>{bucketLongLabel(bucket.key, granularity, activeYear)}</TooltipTitle>
        <div className="mt-1 flex items-baseline gap-1.5">
          <span className="text-2xl font-bold leading-none tabular-nums text-violet-300">{soFar}</span>
          <span className="text-[11px] text-text-subtle">by the end of {name}</span>
        </div>
        <TooltipDetail>
          {bucket.completions} logged in {name}
        </TooltipDetail>
        {comparisonYear && then !== undefined ? (
          <TooltipDetail>
            {comparisonYear} by then: {then} · {formatDelta(soFar - then, 0)}
          </TooltipDetail>
        ) : null}
        <div className="mt-1.5 text-[10.5px] text-gray-500">
          {bucket.key === selectedKey
            ? `Click to show all of ${granularity === "month" ? activeYear : "time"}`
            : `Click to focus ${name}`}
        </div>
      </>
    );
  };

  const endLabel = (value: number, index: number, above: boolean) => ({
    left: `${xPct(index)}%`,
    top: `${yPct(value)}%`,
    transform: `translate(-100%, ${above ? "calc(-100% - 6px)" : "6px"})`,
  });

  return (
    <PlateTile>
      <header className="flex shrink-0 items-center gap-2">
        <h3 className="text-[12.5px] font-semibold text-gray-200">Completions</h3>
        <span className="ml-auto" />
        {delta !== null && comparisonLabel ? (
          <DeltaText text={`${formatDelta(delta, 0)} on ${comparisonLabel}`} direction={delta} />
        ) : null}
        <ExpandButton label="Open the completion heatmap" onClick={onExpand} />
      </header>
      <div className="mt-1 flex shrink-0 items-baseline gap-2.5">
        <AnimatedNumber value={total} className="text-[36px] font-extrabold leading-none tracking-[-0.03em] tabular-nums text-white" />
        <span className="truncate text-[11px] tabular-nums text-gray-500">
          logged{replays > 0 ? ` · ${replays} ${replays === 1 ? "replay" : "replays"}` : ""}
        </span>
      </div>

      <div className="relative mt-4 min-h-0 flex-1" style={{ marginLeft: 24 }}>
        {ticks.map((tick) => (
          <div key={tick} className="pointer-events-none absolute inset-x-0" style={{ top: `${yPct(tick)}%` }}>
            <div className="border-t border-white/[0.05]" />
            <span className="absolute right-[calc(100%+7px)] -translate-y-1/2 text-[9.5px] tabular-nums text-gray-600">
              {tick}
            </span>
          </div>
        ))}

        <motion.div
          className="pointer-events-none absolute inset-y-0 rounded-md bg-white/[0.06]"
          initial={false}
          animate={{ left: `${(Math.max(selectedIndex, 0) / count) * 100}%`, width: `${100 / count}%`, opacity: selectedIndex < 0 ? 0 : 1 }}
          transition={instant ? { duration: 0 } : SPRING}
        />
        <motion.div
          className="pointer-events-none absolute inset-y-0 rounded-md bg-violet-400/[0.07]"
          initial={false}
          animate={{
            left: `${(Math.max(focusIndex, 0) / count) * 100}%`,
            width: `${100 / count}%`,
            opacity: hoveredIndex < 0 || hoveredKey === selectedKey ? 0 : 1,
          }}
          transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.15 } }}
        />

        <motion.div
          className="pointer-events-none absolute inset-0"
          initial={instant ? false : { clipPath: "inset(-10% 105% -10% -5%)" }}
          animate={{ clipPath: "inset(-10% -5% -10% -5%)" }}
          transition={{ duration: DRAW_DURATION, delay: DRAW_DELAY, ease: [0.45, 0, 0.2, 1] }}
        >
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
            <defs>
              <linearGradient id="plate-running-total-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={PLATE_COLORS.completions} stopOpacity={0.36} />
                <stop offset="100%" stopColor={PLATE_COLORS.completions} stopOpacity={0} />
              </linearGradient>
            </defs>
            {comparisonPath ? (
              <motion.path
                initial={{ opacity: 0 }}
                animate={{ d: comparisonPath, opacity: 0.85 }}
                transition={instant ? { duration: 0 } : { d: SPRING, opacity: { duration: 0.3 } }}
                fill="none"
                stroke={PLATE_COLORS.comparison}
                strokeWidth={1.75}
                strokeDasharray="6 5"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {areaPath ? (
              <motion.path
                initial={false}
                animate={{ d: areaPath }}
                transition={instant ? { duration: 0 } : SPRING}
                fill="url(#plate-running-total-fill)"
              />
            ) : null}
            {linePath ? (
              <motion.path
                initial={false}
                animate={{ d: linePath }}
                transition={instant ? { duration: 0 } : SPRING}
                fill="none"
                stroke={PLATE_COLORS.completions}
                strokeWidth={2.75}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
        </motion.div>

        {passIndex >= 0 ? (
          <motion.div
            className="pointer-events-none absolute"
            initial={instant ? false : { opacity: 0, scale: 0.4 }}
            animate={{ left: `${xPct(passIndex)}%`, top: `${yPct(totals[passIndex])}%`, opacity: 1, scale: 1 }}
            transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.25, delay: entranceDelay(DRAW_DELAY + DRAW_DURATION) } }}
          >
            <span className="absolute -left-[5px] -top-[5px] block h-[10px] w-[10px] rounded-full bg-violet-300 shadow-[0_0_0_3px_#1b1b1c]" />
            <span className="absolute bottom-[7px] right-[7px] whitespace-nowrap text-[10.5px] font-semibold text-violet-200">
              Passed {comparisonYear}
            </span>
          </motion.div>
        ) : null}

        {lastIndex >= 0 ? (
          <span className="pointer-events-none absolute" style={endLabel(periodTotal, lastIndex, mainOnTop)}>
            <motion.span
              className="block whitespace-nowrap text-[11px] font-extrabold tabular-nums text-violet-200"
              initial={instant ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, delay: instant ? 0 : entranceDelay(DRAW_DELAY + DRAW_DURATION * 0.9) }}
            >
              {comparing ? `${activeYear} · ${periodTotal}` : periodTotal}
            </motion.span>
          </span>
        ) : null}
        {comparing && comparisonLastIndex >= 0 ? (
          <span className="pointer-events-none absolute" style={endLabel(comparisonPeriodTotal, comparisonLastIndex, !mainOnTop)}>
            <motion.span
              className="block whitespace-nowrap text-[10.5px] font-semibold tabular-nums text-slate-300"
              initial={instant ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
            >
              {comparisonYear} · {comparisonPeriodTotal}
            </motion.span>
          </span>
        ) : null}

        {/* The running total at the hovered month — and the comparison year's, when comparing. */}
        {comparing && hoverOnLine && comparisonTotals[hoveredIndex] !== undefined ? (
          <span
            className="pointer-events-none absolute -ml-[4px] -mt-[4px] h-2 w-2 rounded-full bg-slate-300 shadow-[0_0_0_3px_#1b1b1c]"
            style={{ left: `${xPct(hoveredIndex)}%`, top: `${yPct(comparisonTotals[hoveredIndex])}%` }}
          />
        ) : null}
        <motion.span
          className="pointer-events-none absolute -ml-[6px] -mt-[6px] block h-3 w-3 rounded-full"
          style={{ backgroundColor: PLATE_COLORS.completions }}
          initial={false}
          animate={{
            left: `${xPct(hoverOnLine ? hoveredIndex : Math.max(lastIndex, 0))}%`,
            top: `${yPct(hoverOnLine ? totals[hoveredIndex] : periodTotal)}%`,
            opacity: hoverOnLine ? 1 : 0,
            scale: hoverOnLine ? 1 : 0.5,
            boxShadow: hoverOnLine
              ? "0 0 0 3px #1b1b1c, 0 0 18px rgba(139,92,246,0.75)"
              : "0 0 0 3px #1b1b1c, 0 0 0px rgba(139,92,246,0)",
          }}
          transition={instant ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.15 } }}
        />

        <div
          className="absolute inset-0 grid"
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
              aria-label={`${bucketLongLabel(bucket.key, granularity, activeYear)}: ${bucket.completions} logged`}
              aria-pressed={bucket.key === selectedKey}
              onClick={() => onPickKey(bucket.key)}
              {...withHover(
                bindTooltip(renderTooltip(bucket, index), {
                  variant: "card",
                  width: 210,
                  tier: "inspect",
                  group: "stats-completions",
                }),
                () => onHoverKey(bucket.key),
                () => undefined
              )}
              className="cursor-pointer rounded-md outline-none focus-visible:ring-1 focus-visible:ring-violet-300/50"
            />
          ))}
        </div>
      </div>

      <div
        className="mt-1 grid h-4 shrink-0 items-end"
        style={{ marginLeft: 24, gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        {timeline.map((bucket) => (
          <span
            key={bucket.key}
            className={cn(
              "truncate text-center text-[9.5px] transition-colors duration-150",
              bucket.key === focusKey ? "font-bold text-white" : selectedKey !== null ? "text-gray-600" : "text-gray-500"
            )}
          >
            {bucket.label}
          </span>
        ))}
      </div>

      <div className="mt-2.5 grid shrink-0 grid-cols-3 gap-2">
        {facts.map((fact) =>
          fact.key ? (
            <button
              key={fact.label}
              type="button"
              onPointerEnter={() => onHoverKey(fact.key ?? null)}
              onPointerLeave={() => onHoverKey(null)}
              onClick={() => fact.key && onPickKey(fact.key)}
              className="group min-w-0 rounded-md text-left"
            >
              <div className="truncate text-[10px] text-gray-500 transition-colors group-hover:text-gray-300">{fact.label}</div>
              <div className="mt-0.5 truncate text-[11.5px] font-semibold tabular-nums text-gray-100">{fact.value}</div>
            </button>
          ) : (
            <div key={fact.label} className="min-w-0">
              <div className="truncate text-[10px] text-gray-500">{fact.label}</div>
              <div className="mt-0.5 truncate text-[11.5px] font-semibold tabular-nums text-gray-100">{fact.value}</div>
            </div>
          )
        )}
      </div>

      <div className="mt-2.5 shrink-0 border-t border-white/[0.06] pt-2.5">
        <div className="flex items-baseline justify-between">
          <span className="text-[11.5px] font-semibold text-gray-200">Content types</span>
          <span className="text-[11px] text-gray-500">{mediaTypeBreakdown.length} in selection</span>
        </div>
        <div className="mt-2 flex h-2 gap-[2px] overflow-hidden rounded-full">
          {mediaTypeBreakdown.map((item) => (
            <motion.div
              key={item.name}
              className="h-full min-w-[3px] cursor-default transition-[filter] duration-150 hover:brightness-125"
              style={{ flexBasis: 0, backgroundColor: TYPE_HEX[item.name] ?? TYPE_HEX.Other }}
              initial={instant ? false : { flexGrow: 0 }}
              animate={{ flexGrow: item.count }}
              transition={instant ? { duration: 0 } : SPRING}
              {...bindTooltip(
                <>
                  <TooltipTitle>{item.name}</TooltipTitle>
                  <TooltipDetail>
                    {item.count} {item.count === 1 ? "entry" : "entries"}
                    {typeTotal > 0 ? ` · ${Math.round((item.count / typeTotal) * 100)}%` : ""}
                    {item.avgScore !== undefined ? ` · avg ${item.avgScore.toFixed(1)}` : ""}
                  </TooltipDetail>
                </>,
                { variant: "card", tier: "inspect", group: "stats-types" }
              )}
            />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
          {mediaTypeBreakdown.map((item) => (
            <span key={item.name} className="flex items-center gap-1.5 text-[10.5px] text-gray-300">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TYPE_HEX[item.name] ?? TYPE_HEX.Other }} />
              {item.name}
              <span className="tabular-nums text-gray-500">
                {typeTotal > 0 ? `${Math.round((item.count / typeTotal) * 100)}%` : ""}
              </span>
            </span>
          ))}
        </div>
      </div>
    </PlateTile>
  );
});
