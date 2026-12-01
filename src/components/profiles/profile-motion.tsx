import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { getRatingHex } from '../../lib/media-config';
import { cn } from '../../lib/utils_ui';

/** The selection spring the sidebar's active pill uses, so both feel the same. */
export const SELECTION_SPRING = { type: 'spring', stiffness: 420, damping: 34 } as const;

/** A staggered rise-in: the element fades up `delay` ms after mount. */
export function riseStyle(delay: number): CSSProperties {
  return { '--rise-delay': `${delay}ms` } as CSSProperties;
}

/**
 * A score ring that fills to its score once, when it mounts (the old average
 * bar's grow, as a ring). `pathLength` normalises the stroke to 100 so the
 * keyframe can start every ring from empty.
 */
export function ScoreArc({
  score,
  size,
  stroke = 3,
  delay = 0,
  className,
  children,
}: {
  score: number;
  size: number;
  stroke?: number;
  /** ms before the fill starts. */
  delay?: number;
  className?: string;
  children?: ReactNode;
}) {
  const radius = (size - stroke) / 2;
  const filled = Math.max(0, Math.min(10, score)) * 10;
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }}>
      <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(255, 255, 255, 0.18)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={getRatingHex(score)}
          strokeWidth={stroke}
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - filled}
          className="profile-arc"
          style={{ '--arc-delay': `${delay}ms` } as CSSProperties}
        />
      </svg>
      {children}
    </span>
  );
}

/**
 * Counts up to `value`: from 0 on mount, then from wherever it was when the
 * value changes (an edited score), so a refresh never restarts from zero.
 */
export function CountUp({ value, decimals = 0, duration = 900 }: { value: number; decimals?: number; duration?: number }) {
  const reduceMotion = useReducedMotion() ?? false;
  const [display, setDisplay] = useState(reduceMotion ? value : 0);
  const current = useRef(reduceMotion ? value : 0);

  useEffect(() => {
    if (reduceMotion) {
      current.current = value;
      setDisplay(value);
      return;
    }
    const from = current.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const next = from + (value - from) * (1 - Math.pow(1 - progress, 3));
      current.current = next;
      setDisplay(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, reduceMotion, value]);

  return <>{display.toFixed(decimals)}</>;
}
