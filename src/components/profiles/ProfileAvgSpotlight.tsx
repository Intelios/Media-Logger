import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { AvgHistoryPoint, MediaEntry } from '../../lib/db';
import { syncGlowPhase } from '../../lib/card-light';
import { useCoverPalette } from '../../lib/cover-palette';
import { coverFramingStyle, framedCoverSizing, parseCoverFraming } from '../../lib/cover-framing';
import { formatDate } from '../../lib/dates';
import { getRatingHex } from '../../lib/media-config';
import { FALLBACK_SHADOW, PERFECT_FRAME, TOP_SCRIM } from '../../lib/poster-scrims';
import { profilesLogic, type ProfileSummary } from '../../lib/profiles-logic';
import { cn } from '../../lib/utils_ui';
import { CoverImage } from '../CoverImage';
import { ScoreRing } from '../ScoreRing';
import {
  ALL_TIME,
  buildLine,
  buildScale,
  buildSpotEntries,
  dayMs,
  formatMonthYear,
  inRange,
  lineValueAt,
  possessive,
  spotYears,
  type SpotEntry,
  type SpotRange,
  type SpotScale,
} from './avg-spotlight';
import { CountUp, SELECTION_SPRING } from './profile-motion';

// AVG history, unfolded inside the profile's stage. One rated entry at a time
// takes the spotlight (its poster, what it did to the average, and its art as
// the stage's backdrop); hovering along the line moves the spotlight.

/** How long the pointer has to rest on an entry before the spotlight swaps to it. */
const SETTLE_MS = 140;
const CHART_HEIGHT = 172;
const PLOT_LEFT = 6;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 146;
/** Room for the marker at the line's end. The ratings sit left of the chart, beside the poster. */
const GUTTER_RIGHT = 14;
/** Entries logged on the same day fan out by this much so each can be reached. */
const SAME_DAY_SPREAD = 7;
const MIN_TICK_GAP = 44;
const EASE = [0.16, 1, 0.3, 1] as const;

const signedDelta = (spot: SpotEntry) => (spot.before == null ? null : spot.after - spot.before);

function deltaTone(delta: number | null): string {
  if (delta == null || Math.abs(delta) < 0.005) return '#e5e7eb';
  return delta > 0 ? '#34d399' : '#f87171';
}

const formatScore = (score: number) => (Number.isInteger(score) ? String(score) : score.toFixed(1));

function describe(spot: SpotEntry, name: string): string {
  const owner = possessive(name);
  const after = spot.after.toFixed(1);
  if (spot.before == null) return `Your first rated entry set ${owner} average at ${after}.`;
  const score = formatScore(spot.score);
  const before = spot.before.toFixed(1);
  const delta = spot.after - spot.before;
  if (Math.abs(delta) < 0.005) return `Your ${score} kept ${owner} average at ${after}.`;
  if (before === after) return `Your ${score} nudged ${owner} average ${delta > 0 ? 'up' : 'down'}, holding it at ${after}.`;
  return delta > 0
    ? `Your ${score} lifted ${owner} average from ${before} to ${after}.`
    : `Your ${score} pulled ${owner} average down from ${before} to ${after}.`;
}

// ── Poster ───────────────────────────────────────────────────────────────────

function PosterFace({ entry }: { entry: MediaEntry }) {
  const palette = useCoverPalette(entry.image_url);
  const framing = useMemo(() => parseCoverFraming(entry.cover_framing), [entry.cover_framing]);
  const sizing = framedCoverSizing(framing, '240px');
  const shadow = palette?.shadow ?? FALLBACK_SHADOW;
  const score = entry.review_score ?? null;
  const perfect = score === 10;

  return (
    <div
      className={cn('relative h-full w-full rounded-[18px]', perfect ? 'p-[2px]' : 'bg-white/10 p-px')}
      style={perfect ? { background: PERFECT_FRAME } : undefined}
    >
      {perfect && (
        <>
          <div aria-hidden className="perfect-aura pointer-events-none absolute -inset-[3px] -z-10 rounded-[21px]" />
          <div ref={syncGlowPhase} aria-hidden className="perfect-bloom pointer-events-none absolute -inset-[3px] -z-10 rounded-[21px]" />
        </>
      )}
      <div
        className="relative h-full w-full overflow-hidden rounded-[16px]"
        style={{ backgroundColor: shadow, WebkitMaskImage: '-webkit-radial-gradient(white, black)' }}
      >
        <CoverImage
          path={entry.image_url}
          variant={sizing.variant}
          sizes={sizing.sizes}
          alt=""
          containerClassName="absolute inset-0"
          imageClassName="h-full w-full object-cover"
          imageStyle={coverFramingStyle(framing)}
        />
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: TOP_SCRIM }} />
        {score != null && (
          <ScoreRing score={score} shadow={shadow} className="absolute right-3 top-3 z-10 h-[42px] w-[42px]" textClassName="text-[15px]" />
        )}
      </div>
    </div>
  );
}

// ── Range switch ─────────────────────────────────────────────────────────────

function RangeSwitch({ range, years, onChange }: { range: SpotRange; years: string[]; onChange: (range: SpotRange) => void }) {
  const reduceMotion = useReducedMotion();
  if (years.length < 2) return null;
  return (
    <div role="tablist" aria-label="History range" className="profile-seg-group is-compact">
      {[ALL_TIME, ...years].map((option) => {
        const active = option === range;
        return (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option)}
            className={cn('profile-seg', active && 'is-active')}
          >
            {active && (
              <motion.span
                layoutId="profile-spot-range"
                className="profile-seg-highlight"
                transition={reduceMotion ? { duration: 0 } : SELECTION_SPRING}
                aria-hidden
              />
            )}
            <span className="relative">{option === ALL_TIME ? 'All time' : option}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── Chart ────────────────────────────────────────────────────────────────────

interface ChartDot {
  id: number;
  x: number;
  y: number;
  color: string;
}

function SpotChart({
  scale,
  spots,
  markId,
  markColor,
  rangeKey,
  label,
  onHover,
  onLeave,
  onStep,
}: {
  scale: SpotScale;
  spots: SpotEntry[];
  markId: number | null;
  markColor: string;
  rangeKey: string;
  label: string;
  onHover: (id: number) => void;
  onLeave: () => void;
  onStep: (direction: -1 | 1 | 'first' | 'last') => void;
}) {
  const gradientId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const plotRight = Math.max(PLOT_LEFT + 1, width - GUTTER_RIGHT);
  const span = Math.max(1, scale.end - scale.start);
  const xAt = (ms: number) => PLOT_LEFT + ((ms - scale.start) / span) * (plotRight - PLOT_LEFT);
  const yAt = (value: number) => PLOT_TOP + (1 - (value - scale.lo) / (scale.hi - scale.lo)) * (PLOT_BOTTOM - PLOT_TOP);

  const dots: ChartDot[] = [];
  if (width > 0) {
    const byDay = new Map<string, SpotEntry[]>();
    for (const spot of spots) {
      const day = byDay.get(spot.date);
      if (day) day.push(spot);
      else byDay.set(spot.date, [spot]);
    }
    for (const [date, day] of byDay) {
      const value = lineValueAt(scale.line, date) ?? day[day.length - 1].after;
      day.forEach((spot, index) => {
        const offset = (index - (day.length - 1) / 2) * SAME_DAY_SPREAD;
        dots.push({ id: spot.entry.id, x: xAt(dayMs(date)) + offset, y: yAt(value), color: getRatingHex(spot.score) });
      });
    }
    dots.sort((a, b) => a.x - b.x);
  }

  const path = scale.line.map((point, index) => `${index === 0 ? 'M' : 'L'}${xAt(dayMs(point.date)).toFixed(1)} ${yAt(point.value).toFixed(1)}`).join(' ');
  const first = scale.line[0];
  const last = scale.line[scale.line.length - 1];
  const area = first && last
    ? `${path} L${xAt(dayMs(last.date)).toFixed(1)} ${PLOT_BOTTOM} L${xAt(dayMs(first.date)).toFixed(1)} ${PLOT_BOTTOM} Z`
    : '';

  const ticks: Array<{ x: number; label: string }> = [];
  for (const tick of scale.ticks) {
    const x = xAt(tick.ms);
    const previous = ticks[ticks.length - 1];
    if (previous && x - previous.x < MIN_TICK_GAP) ticks[ticks.length - 1] = { x, label: tick.label };
    else ticks.push({ x, label: tick.label });
  }

  const mark = dots.find((dot) => dot.id === markId) ?? null;

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dots.length === 0) return;
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = dots[0];
    for (const dot of dots) {
      if (Math.abs(dot.x - px) < Math.abs(nearest.x - px)) nearest = dot;
    }
    onHover(nearest.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' } as const;
    const direction = step[event.key as keyof typeof step];
    if (direction == null) return;
    event.preventDefault();
    onStep(direction);
  };

  return (
    <div
      ref={frameRef}
      role="group"
      tabIndex={0}
      aria-label={label}
      onPointerMove={handleMove}
      onPointerLeave={onLeave}
      onKeyDown={handleKeyDown}
      className="profile-spot-chart"
      style={{ height: CHART_HEIGHT }}
    >
      {width > 0 && (
        <>
          {scale.grid.map((value) => (
            <div key={value} aria-hidden className="profile-spot-grid" style={{ top: yAt(value), right: GUTTER_RIGHT }}>
              <span style={{ right: 'calc(100% + 12px)' }}>{value.toFixed(1)}</span>
            </div>
          ))}
          {ticks.map((tick) => (
            <span key={`${tick.label}:${tick.x}`} aria-hidden className="profile-spot-tick" style={{ left: tick.x, top: PLOT_BOTTOM + 8 }}>
              {tick.label}
            </span>
          ))}
          <svg key={rangeKey} aria-hidden width={width} height={CHART_HEIGHT} className="absolute inset-0 overflow-visible">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fff6e0" stopOpacity="0.2" />
                <stop offset="1" stopColor="#fff6e0" stopOpacity="0" />
              </linearGradient>
            </defs>
            {area && <path d={area} fill={`url(#${gradientId})`} className="profile-spot-area" />}
            <path d={path} pathLength={100} strokeDasharray="100" fill="none" className="profile-spot-line" />
            {dots.map((dot) => (
              <circle key={dot.id} cx={dot.x} cy={dot.y} r={3.5} fill={dot.color} className="profile-spot-dot" />
            ))}
          </svg>
          {mark && (
            <>
              <span
                aria-hidden
                className="profile-spot-beam"
                style={{ top: PLOT_TOP - 6, height: PLOT_BOTTOM - PLOT_TOP + 6, transform: `translateX(${mark.x - 1}px)`, '--beam': markColor } as CSSProperties}
              />
              <span
                aria-hidden
                className="profile-spot-mark"
                style={{ transform: `translate(${mark.x - 8}px, ${mark.y - 8}px)`, '--beam': markColor } as CSSProperties}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── Spotlight ────────────────────────────────────────────────────────────────

export function ProfileAvgSpotlight({
  profile,
  entries,
  onSpotChange,
  onOpenEntry,
}: {
  profile: ProfileSummary;
  /** Every entry of the profile. */
  entries: MediaEntry[];
  /** The entry in the spotlight, for the stage's backdrop. */
  onSpotChange: (entry: MediaEntry | null) => void;
  onOpenEntry: (entry: MediaEntry) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [points, setPoints] = useState<AvgHistoryPoint[] | null>(null);
  const [range, setRange] = useState<SpotRange>(ALL_TIME);
  const [spotId, setSpotId] = useState<number | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);

  // Re-read when the entries change: logging or editing one adds a snapshot.
  useEffect(() => {
    let cancelled = false;
    profilesLogic
      .getAvgHistory(profile.type, profile.name)
      .then((rows) => {
        if (!cancelled) setPoints(rows);
      })
      .catch((error) => {
        console.error('Failed to load AVG history', error);
        if (!cancelled) setPoints([]);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.type, profile.name, entries]);

  const spots = useMemo(() => buildSpotEntries(entries), [entries]);
  const line = useMemo(() => buildLine(points ?? [], spots), [points, spots]);
  const years = useMemo(() => spotYears(spots), [spots]);
  const visible = useMemo(() => spots.filter((spot) => inRange(spot.date, range)), [spots, range]);
  const scale = useMemo(() => (points ? buildScale(line, visible, range) : null), [points, line, visible, range]);

  const spot = visible.find((candidate) => candidate.entry.id === spotId) ?? visible[visible.length - 1] ?? null;
  const spotEntryId = spot?.entry.id ?? null;
  const markId = hoverId ?? spotEntryId;
  const markSpot = visible.find((candidate) => candidate.entry.id === markId) ?? spot;

  // The spotlight swaps only once the pointer rests on an entry, so sweeping
  // along the line glides the marker without flicking through every poster.
  useEffect(() => {
    if (hoverId == null || hoverId === spotEntryId) return;
    const timer = window.setTimeout(() => setSpotId(hoverId), reduceMotion ? 0 : SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [hoverId, spotEntryId, reduceMotion]);

  const spotEntry = spot?.entry ?? null;
  useEffect(() => {
    onSpotChange(spotEntry);
  }, [spotEntry, onSpotChange]);
  useEffect(() => () => onSpotChange(null), [onSpotChange]);

  const changeRange = (next: SpotRange) => {
    setRange(next);
    setSpotId(null);
    setHoverId(null);
  };

  const step = (direction: -1 | 1 | 'first' | 'last') => {
    if (visible.length === 0) return;
    const index = visible.findIndex((candidate) => candidate.entry.id === spotEntryId);
    const next =
      direction === 'first' ? 0
      : direction === 'last' ? visible.length - 1
      : Math.min(visible.length - 1, Math.max(0, (index < 0 ? visible.length - 1 : index) + direction));
    setHoverId(null);
    setSpotId(visible[next].entry.id);
  };

  if (spots.length === 0) {
    return <p className="profile-spot-empty">Rate an entry to start {possessive(profile.name)} history.</p>;
  }
  if (!spot) return null;

  const delta = signedDelta(spot);
  const tone = deltaTone(delta);
  const fade = { duration: reduceMotion ? 0 : 0.32, ease: EASE };
  const since = range === ALL_TIME ? `since ${formatMonthYear(spots[0].date)}` : `in ${range}`;

  return (
    <div className="profile-spot">
      <button type="button" onClick={() => onOpenEntry(spot.entry)} aria-label={`Open ${spot.entry.name}`} className="profile-spot-poster">
        <AnimatePresence initial={false}>
          <motion.div
            key={spot.entry.id}
            className="absolute inset-0"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <PosterFace entry={spot.entry} />
          </motion.div>
        </AnimatePresence>
      </button>

      <div className="min-w-0">
        <div className="profile-spot-head">
          <AnimatePresence initial={false}>
            <motion.div
              key={spot.entry.id}
              className="profile-spot-copy"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={fade}
            >
              <p className="profile-spot-date">{formatDate(spot.date)}</p>
              <h2 className="profile-spot-title">{spot.entry.name}</h2>
              <p className="profile-spot-sentence">{describe(spot, profile.name)}</p>
            </motion.div>
          </AnimatePresence>
          <div className="profile-spot-delta" style={{ color: tone }} aria-live="polite">
            <span className="profile-spot-delta-value">
              {delta == null ? (
                <CountUp value={spot.after} decimals={1} duration={500} />
              ) : (
                <>
                  {delta >= 0.005 ? '+' : delta <= -0.005 ? '−' : ''}
                  <CountUp value={Math.abs(delta)} decimals={2} duration={500} />
                </>
              )}
            </span>
            <span className="profile-spot-delta-span">
              {spot.before == null ? 'First rated' : `${spot.before.toFixed(1)} → ${spot.after.toFixed(1)}`}
            </span>
          </div>
        </div>

        <div className="profile-spot-caption">
          <span className="truncate">
            {possessive(profile.name)} average after each day you logged · <span className="text-gray-300">{visible.length} rated {since}</span>
          </span>
          <RangeSwitch range={range} years={years} onChange={changeRange} />
        </div>

        {scale ? (
          <SpotChart
            scale={scale}
            spots={visible}
            markId={markId}
            markColor={deltaTone(markSpot ? signedDelta(markSpot) : null)}
            rangeKey={range}
            label={`${possessive(profile.name)} average over time. Hover the line, or use the arrow keys, to move between entries.`}
            onHover={setHoverId}
            onLeave={() => setHoverId(null)}
            onStep={step}
          />
        ) : (
          <div style={{ height: CHART_HEIGHT }} />
        )}
      </div>
    </div>
  );
}
