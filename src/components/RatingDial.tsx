import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { getRatingHex } from "../lib/media-config";
import { cn } from "../lib/utils_ui";

// The entry form's rating control: a 270° gauge from 0 (bottom left) to 10
// (bottom right). The arc fills to the rating in its rating colour, a knob
// rides the end of the arc, and the quarter-step ticks light up in a sweep
// from the old rating to the new one. Set it by clicking a number, dragging
// anywhere on the dial, or with the arrow keys; clicking the current number
// again, Clear, or Backspace leaves the entry unrated.
//
// Geometry is fixed: a 312px square, so the numbers can sit on exact points.

const SIZE = 312;
const CENTER = SIZE / 2;
const ARC_RADIUS = 104;
const NUMBER_RADIUS = 141;
const NUMBER_SIZE = 28;
/** Where 0 sits, in degrees clockwise from twelve o'clock. */
const START_DEG = 225;
/** 270° shared between ten steps. */
const STEP_DEG = 27;
const ARC_LENGTH = (2 * Math.PI * ARC_RADIUS * 270) / 360;
const ARC_PATH = "M 82.46 229.54 A 104 104 0 1 1 229.54 229.54";
/** How long the ticks take to light across the whole sweep. */
const SWEEP_MS = 420;

const NUMBERS = Array.from({ length: 11 }, (_, n) => {
  const angle = ((START_DEG + n * STEP_DEG) * Math.PI) / 180;
  return {
    n,
    left: CENTER + NUMBER_RADIUS * Math.sin(angle) - NUMBER_SIZE / 2,
    top: CENTER - NUMBER_RADIUS * Math.cos(angle) - NUMBER_SIZE / 2,
  };
});

const TICKS = Array.from({ length: 41 }, (_, i) => ({
  value: i / 4,
  major: i % 4 === 0,
  angle: START_DEG + i * (STEP_DEG / 4),
}));

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const formatValue = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** The rating under a pointer, snapped to whole numbers; the open bottom snaps to the nearer end. */
function valueFromPointer(event: PointerEvent<HTMLElement>): number {
  const rect = event.currentTarget.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  let angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (angle < 0) angle += 360;
  let along = (angle - START_DEG + 360) % 360;
  if (along > 270) along = along > 315 ? 0 : 270;
  return Math.round(along / STEP_DEG);
}

interface RatingDialProps {
  value: number | null;
  onChange: (value: number | null) => void;
}

export function RatingDial({ value, onChange }: RatingDialProps) {
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // The rating the ticks last settled on, so a change lights them from there.
  const [sweep, setSweep] = useState({ value, from: value });
  if (sweep.value !== value) setSweep({ value, from: sweep.value });

  const color = getRatingHex(value);
  const from = sweep.from ?? 0;
  const target = value ?? 0;
  const ghost = hover !== null && hover !== value ? hover : null;

  const change = (next: number | null) => {
    if (next !== value) onChange(next);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    setDragging(true);
    setHover(null);
    change(valueFromPointer(event));
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging) change(valueFromPointer(event));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = value === null ? null : Math.round(value);
    let next: number | null;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        next = current === null ? 0 : clamp(current + 1, 0, 10);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        next = current === null ? 0 : clamp(current - 1, 0, 10);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 10;
        break;
      case "Backspace":
      case "Delete":
        next = null;
        break;
      default:
        return;
    }
    event.preventDefault();
    change(next);
  };

  return (
    <div
      className={cn("rating-dial", dragging && "is-dragging", value === 10 && "is-perfect")}
      style={{ "--rd-color": color } as CSSProperties}
    >
      {TICKS.map((tick) => {
        const lit = value !== null && tick.value <= value;
        let delay = 0;
        if (!dragging && target !== from) {
          delay = Math.round(clamp((tick.value - from) / (target - from), 0, 1) * SWEEP_MS);
        }
        return (
          <div key={tick.angle} aria-hidden className="rating-dial-spoke" style={{ transform: `rotate(${tick.angle}deg)` }}>
            <span
              className={cn("rating-dial-tick", tick.major && "is-major", lit && "is-lit")}
              style={{ transitionDelay: `${delay}ms` }}
            />
          </div>
        );
      })}

      <svg aria-hidden className="rating-dial-arc" width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <path d={ARC_PATH} className="rating-dial-track" />
        <path
          d={ARC_PATH}
          className="rating-dial-ghost"
          style={{
            stroke: getRatingHex(ghost),
            strokeDasharray: `${ghost === null ? 0 : (ghost / 10) * ARC_LENGTH} 1000`,
            opacity: ghost === null ? 0 : 0.32,
          }}
        />
        <path
          d={ARC_PATH}
          className="rating-dial-fill"
          style={{
            strokeDasharray: `${value === null ? 0 : (value / 10) * ARC_LENGTH} 1000`,
            opacity: value === null ? 0 : 1,
          }}
        />
      </svg>

      <div aria-hidden className="rating-dial-knob-track" style={{ transform: `rotate(${-135 + target * STEP_DEG}deg)` }}>
        <span className="rating-dial-knob" style={{ opacity: value === null ? 0 : 1 }} />
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label="Rating"
        aria-valuemin={0}
        aria-valuemax={10}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value === null ? "Not rated" : `${formatValue(value)} out of 10`}
        className="rating-dial-surface"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onKeyDown={handleKeyDown}
      />

      {NUMBERS.map(({ n, left, top }) => {
        const selected = value === n;
        return (
          <button
            key={n}
            type="button"
            tabIndex={-1}
            aria-label={`${n} out of 10`}
            className={cn(
              "rating-dial-number",
              selected && "is-selected",
              !selected && value !== null && n < value && "is-below",
              !selected && hover === n && "is-hover",
            )}
            style={{ left, top }}
            onClick={() => onChange(selected ? null : n)}
            onPointerEnter={() => setHover(n)}
            onPointerLeave={() => setHover((current) => (current === n ? null : current))}
          >
            {n}
          </button>
        );
      })}

      {value !== null && (
        <div className="rating-dial-center">
          <span className="rating-dial-value">{formatValue(value)}</span>
          <button type="button" className="rating-dial-clear" onClick={() => onChange(null)}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
