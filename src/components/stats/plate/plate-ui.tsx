import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from "react";
import { animate, useReducedMotion } from "framer-motion";
import { Maximize2, X } from "lucide-react";
import { cn } from "../../../lib/utils_ui";
import { CoverImage as MediaCoverImage } from "../../CoverImage";
import { useHoverTooltip } from "../../HoverTooltip";
import type { PlateAccent } from "./plate-config";

// Full class strings per accent — Tailwind only sees literals, so these cannot
// be assembled from fragments at runtime.
export const ACCENT_CLASSES: Record<PlateAccent, { swatch: string; text: string; bar: string; pill: string }> = {
  purple: {
    swatch: "bg-purple-500/15 text-purple-300",
    text: "text-purple-300",
    bar: "bg-purple-500",
    pill: "border-purple-400/40 bg-purple-500/15 text-purple-200",
  },
  amber: {
    swatch: "bg-amber-500/15 text-amber-300",
    text: "text-amber-300",
    bar: "bg-amber-500",
    pill: "border-amber-400/40 bg-amber-500/15 text-amber-200",
  },
  blue: {
    swatch: "bg-sky-500/15 text-sky-300",
    text: "text-sky-300",
    bar: "bg-sky-500",
    pill: "border-sky-400/40 bg-sky-500/15 text-sky-200",
  },
  pink: {
    swatch: "bg-pink-500/15 text-pink-300",
    text: "text-pink-300",
    bar: "bg-pink-500",
    pill: "border-pink-400/40 bg-pink-500/15 text-pink-200",
  },
  green: {
    swatch: "bg-emerald-500/15 text-emerald-300",
    text: "text-emerald-300",
    bar: "bg-emerald-500",
    pill: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
  },
  cyan: {
    swatch: "bg-cyan-500/15 text-cyan-300",
    text: "text-cyan-300",
    bar: "bg-cyan-500",
    pill: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200",
  },
};

// Ordered so adjacent slices in a donut stay distinguishable without relying on
// the legend; reused by every categorical panel so colours mean the same thing.
export const CATEGORY_PALETTE = [
  "#8b5cf6",
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#22d3ee",
  "#a78bfa",
  "#fb923c",
  "#4ade80",
  "#60a5fa",
];

export const ACCENT_HEX: Record<PlateAccent, string> = {
  purple: "#8b5cf6",
  amber: "#fbbf24",
  blue: "#38bdf8",
  pink: "#f472b6",
  green: "#34d399",
  cyan: "#22d3ee",
};

interface PlatePillProps {
  children: ReactNode;
  active?: boolean;
  accent?: PlateAccent;
  disabled?: boolean;
  tooltip?: string;
  onClick?: () => void;
}

export function PlatePill({ children, active = false, accent, disabled = false, tooltip, onClick }: PlatePillProps) {
  const { bindTooltip } = useHoverTooltip();
  const activeClasses = accent ? ACCENT_CLASSES[accent].pill : "border-primary/50 bg-primary/20 text-white";

  const button = (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors",
        active
          ? activeClasses
          : "border-white/10 bg-white/[0.04] text-gray-400 hover:border-white/20 hover:bg-white/[0.08] hover:text-white",
        disabled && "cursor-not-allowed opacity-40 hover:border-white/10 hover:bg-white/[0.04] hover:text-gray-400"
      )}
    >
      {children}
    </button>
  );

  if (!tooltip) return button;

  return (
    <span
      {...bindTooltip(
        <span className="text-xs font-medium text-text">{tooltip}</span>,
        { width: "content", className: "rounded-lg px-3 py-1.5 whitespace-nowrap" }
      )}
      className="inline-flex shrink-0"
    >
      {button}
    </span>
  );
}

interface PanelFrameProps {
  title: string;
  subtitle?: ReactNode;
  accent: PlateAccent;
  icon: ReactNode;
  action?: ReactNode;
  onExpand?: () => void;
  expandLabel?: string;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function PanelFrame({
  title,
  subtitle,
  accent,
  icon,
  action,
  onExpand,
  expandLabel,
  children,
  className,
  bodyClassName,
}: PanelFrameProps) {
  const { bindTooltip } = useHoverTooltip();
  const resolvedExpandLabel = expandLabel ?? `Expand ${title}`;

  return (
    <section
      className={cn(
        // h-full so a panel fills its grid cell; the plate never scrolls, so a
        // content-height panel would leave dead space under it.
        "flex h-full min-h-0 min-w-0 flex-col gap-2.5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.035] p-3",
        className
      )}
    >
      <header className="flex shrink-0 items-center gap-2">
        <span
          className={cn(
            "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md",
            ACCENT_CLASSES[accent].swatch
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13px] font-bold leading-tight text-white">{title}</h3>
          {subtitle ? <div className="truncate text-[10px] leading-tight text-gray-500">{subtitle}</div> : null}
        </div>
        {action}
        {onExpand ? (
          <button
            type="button"
            onClick={onExpand}
            aria-label={resolvedExpandLabel}
            {...bindTooltip(
              <span className="text-xs font-medium text-text">{resolvedExpandLabel}</span>,
              { width: "content", className: "rounded-lg px-3 py-1.5 whitespace-nowrap" }
            )}
            className="shrink-0 rounded-md p-1 text-gray-500 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Maximize2 size={13} />
          </button>
        ) : null}
      </header>

      <div className={cn("flex min-h-0 flex-1 flex-col", bodyClassName)}>{children}</div>
    </section>
  );
}

interface BarRowProps {
  name: string;
  value: string | number;
  /** 0–1 share of the widest bar in the list. */
  fraction: number;
  color: string;
  /** 0–1 share for the comparison period, drawn as a hairline above the bar. */
  ghostFraction?: number;
  /** 0–1 share of the whole selection, printed beside the count. */
  share?: number;
  nameWidth?: string;
  onClick?: () => void;
  /** Handlers from useHoverTooltip's bindTooltip. */
  hoverProps?: HTMLAttributes<HTMLElement>;
}

export function BarRow({
  name,
  value,
  fraction,
  color,
  ghostFraction,
  share,
  nameWidth = "5.5rem",
  onClick,
  hoverProps,
}: BarRowProps) {
  const content = (
    <>
      <span className="shrink-0 truncate text-left text-gray-400" style={{ width: nameWidth }}>
        {name}
      </span>
      <span className="relative h-[5px] min-w-0 flex-1 overflow-visible rounded-full bg-white/[0.07]">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, backgroundColor: color }}
        />
        {ghostFraction !== undefined ? (
          <span
            className="absolute -top-[3px] left-0 h-[2px] rounded-full bg-white/30"
            style={{ width: `${Math.max(0, Math.min(1, ghostFraction)) * 100}%` }}
          />
        ) : null}
      </span>
      <span className="w-8 shrink-0 text-right tabular-nums text-gray-300">{value}</span>
      {/* Its own fixed column rather than trailing the count — counts vary in
          width, so a shared column makes the percentages jitter row to row. */}
      {share !== undefined ? (
        <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-gray-600">
          {Math.round(share * 100)}%
        </span>
      ) : null}
    </>
  );

  // w-full on both variants: a bare <button> sizes to its content, which
  // collapses the flex-1 bar track whenever the row is not a direct child of a
  // stretching flex column.
  if (!onClick) {
    return (
      <div className="flex w-full items-center gap-2 text-[11px]" {...hoverProps}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-[11px] transition-colors hover:bg-white/5"
      {...hoverProps}
    >
      {content}
    </button>
  );
}

/**
 * Cover art for a panel. Sizing lives on the caller so the same loader serves a
 * poster grid and a 32px strip: `className` is the box, `imageClassName` styles
 * the art that fills it (hover zooms belong there, or they scale the box too).
 */
export function CoverImage({
  path,
  className,
  imageClassName,
}: {
  path: string | null;
  className?: string;
  imageClassName?: string;
}) {
  return (
    <MediaCoverImage
      path={path}
      variant="small"
      alt=""
      containerClassName={className}
      imageClassName={cn("h-full w-full object-cover", imageClassName)}
    />
  );
}

export function PanelEmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border border-dashed border-white/10 px-3 py-4 text-center">
      <p className="text-[11px] leading-snug text-gray-500">{message}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The fixed-layout tiles
// ---------------------------------------------------------------------------

/** The card every Stats tile sits in. h-full: the page never scrolls, so a tile fills its cell. */
export function PlateTile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3.5",
        "transition-[border-color,background-color] duration-300 hover:border-white/[0.13] hover:bg-white/[0.04]",
        className
      )}
    >
      {children}
    </section>
  );
}

export function ExpandButton({ label, onClick }: { label: string; onClick: () => void }) {
  const { bindTooltip } = useHoverTooltip();

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      {...bindTooltip(<span className="text-xs font-medium text-text">{label}</span>, {
        width: "content",
        className: "rounded-lg px-3 py-1.5 whitespace-nowrap",
      })}
      className="-mr-1 shrink-0 rounded-md p-1 text-gray-600 transition-colors hover:bg-white/10 hover:text-white"
    >
      <Maximize2 size={12} />
    </button>
  );
}

/** Small-tile header: the stat's name, a muted fact on the right, and an optional expand. */
export function TileHeading({
  title,
  detail,
  onExpand,
  expandLabel,
}: {
  title: string;
  detail?: ReactNode;
  onExpand?: () => void;
  expandLabel?: string;
}) {
  return (
    <header className="flex shrink-0 items-baseline gap-2">
      <h3 className="truncate text-[12.5px] font-semibold text-gray-200">{title}</h3>
      {detail ? <span className="ml-auto truncate text-[11px] tabular-nums text-gray-500">{detail}</span> : null}
      {onExpand ? (
        <span className={cn("self-center", !detail && "ml-auto")}>
          <ExpandButton label={expandLabel ?? `Expand ${title}`} onClick={onExpand} />
        </span>
      ) : null}
    </header>
  );
}

/** "▲ 0.3 on 2024" in the up/down colour. */
export function DeltaText({ text, direction }: { text: string; direction: number }) {
  return (
    <span
      className={cn(
        "whitespace-nowrap text-[12px] font-bold tabular-nums",
        direction > 0 ? "text-emerald-400" : direction < 0 ? "text-red-400" : "text-gray-400"
      )}
    >
      {text}
    </span>
  );
}

/** The narrowed period, with a way back to the whole of it. */
export function RangeChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Show all of the period instead of ${label}`}
      className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.07] px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:border-white/35 hover:bg-white/[0.12]"
    >
      {label}
      <X size={11} strokeWidth={2.6} />
    </button>
  );
}

/**
 * A number that counts to its new value. It counts up from zero on mount and
 * glides between values when the filters change. The text is written straight
 * to the node so a re-render mid-count can't snap it to the end.
 */
export function AnimatedNumber({
  value,
  digits = 0,
  className,
}: {
  value: number;
  digits?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  const prefersReducedMotion = useReducedMotion();

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;

    const write = (current: number) => {
      shown.current = current;
      node.textContent = current.toFixed(digits);
    };
    const from = shown.current ?? 0;

    if (prefersReducedMotion || from === value) {
      write(value);
      return;
    }

    const controls = animate(from, value, {
      duration: shown.current === null ? 0.9 : 0.55,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: write,
    });
    return () => controls.stop();
  }, [value, digits, prefersReducedMotion]);

  return <span ref={ref} className={className} />;
}

/**
 * Entrance delays that count from when the tile mounted. A row that mounts a
 * beat later (once the tile has measured how many rows fit) still takes its
 * place in the cascade instead of jumping the queue, and once the entrance has
 * played, every change animates straight away rather than waiting out a stagger.
 */
export function useEntranceDelay() {
  const mountedAt = useRef<number | null>(null);
  if (mountedAt.current === null) {
    mountedAt.current = performance.now();
  }

  return useCallback((delay: number) => {
    const elapsed = (performance.now() - (mountedAt.current ?? 0)) / 1000;
    return Math.max(0, delay - elapsed);
  }, []);
}

/**
 * How many fixed-height rows fit in the measured box — so a list shows as many
 * whole rows as its tile has room for instead of clipping one in half.
 */
export function useFitCount<T extends HTMLElement>(rowPx: number, fallback = 6) {
  const ref = useRef<T>(null);
  const [count, setCount] = useState(fallback);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const measure = () => setCount(Math.max(1, Math.floor(node.clientHeight / rowPx)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [rowPx]);

  return [ref, count] as const;
}

type TooltipBinding = {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
};

/** Runs a hover handler alongside a bindTooltip binding, for targets that also drive page-wide highlighting. */
export function withHover<T extends TooltipBinding>(binding: T, onEnter: () => void, onLeave: () => void): T {
  return {
    ...binding,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      binding.onPointerEnter(event);
      onEnter();
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      binding.onPointerLeave(event);
      onLeave();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      binding.onFocus(event);
      onEnter();
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      binding.onBlur(event);
      onLeave();
    },
  };
}
