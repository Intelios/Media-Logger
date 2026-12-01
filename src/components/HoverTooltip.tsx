import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const TOOLTIP_ID = "media-logger-hover-tooltip";
const VIEWPORT_PAD = 8;
const DEFAULT_VERTICAL_OFFSET = 8;
const DEFAULT_HORIZONTAL_OFFSET = 10;
const DEFAULT_CARD_WIDTH = 220;

// Chrome buttons stay quiet during casual pointer travel, whereas inspection
// surfaces (charts, heatmaps, shelf spines) open sooner and scrub instantly
// between siblings that declare the same `group`.
const CHROME_SHOW_DELAY_MS = 650;
const INSPECT_SHOW_DELAY_MS = 200;
const CHROME_GROUP_WARM_DELAY_MS = 140;
const CHROME_GROUP_WARM_WINDOW_MS = 450;
const INSPECT_GROUP_WARM_WINDOW_MS = 500;
const EXIT_MS = 90;

export type TooltipVariant = "label" | "card";
export type TooltipSide = "top" | "bottom" | "left" | "right";
export type TooltipTier = "chrome" | "inspect";
export type TooltipTone = "default" | "amber" | "cyan";

export interface HoverTooltipOptions {
  variant?: TooltipVariant;
  width?: number | "content";
  side?: TooltipSide;
  offset?: number;
  tier?: TooltipTier;
  delay?: number;
  group?: string;
  shortcut?: string;
  tone?: TooltipTone;
  className?: string;
  style?: CSSProperties;
}

export interface HoverTooltipBinding {
  "aria-describedby"?: string;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

interface ActiveTooltip {
  anchor: HTMLElement;
  content: ReactNode;
  options: HoverTooltipOptions;
}

interface HoverTooltipController {
  showTooltip: (
    anchor: HTMLElement,
    content: ReactNode,
    options?: HoverTooltipOptions,
    fromKeyboard?: boolean
  ) => void;
  hideTooltip: (anchor?: HTMLElement) => void;
}

interface TooltipPosition {
  left: number;
  top: number;
  side: TooltipSide;
}

const SIDE_MOTION: Record<TooltipSide, { shiftX: string; shiftY: string; origin: string }> = {
  top: { shiftX: "0px", shiftY: "4px", origin: "50% 100%" },
  bottom: { shiftX: "0px", shiftY: "-4px", origin: "50% 0%" },
  right: { shiftX: "-5px", shiftY: "0px", origin: "0% 50%" },
  left: { shiftX: "5px", shiftY: "0px", origin: "100% 50%" },
};

const TONE_CLASS: Record<TooltipTone, string> = {
  default: "",
  amber: "glass-tooltip--amber",
  cyan: "glass-tooltip--cyan",
};

function resolveVariant(content: ReactNode, options: HoverTooltipOptions): TooltipVariant {
  if (options.variant) return options.variant;
  if (typeof content === "string" || options.width === "content" || options.shortcut !== undefined) {
    return "label";
  }
  return "card";
}

function computeTooltipPosition(
  anchorRect: DOMRect,
  tooltipRect: DOMRect,
  preferredSide: TooltipSide,
  offset: number
): TooltipPosition {
  const maxLeft = Math.max(VIEWPORT_PAD, window.innerWidth - tooltipRect.width - VIEWPORT_PAD);
  const maxTop = Math.max(VIEWPORT_PAD, window.innerHeight - tooltipRect.height - VIEWPORT_PAD);

  if (preferredSide === "left" || preferredSide === "right") {
    const spaceRight = window.innerWidth - anchorRect.right - VIEWPORT_PAD;
    const spaceLeft = anchorRect.left - VIEWPORT_PAD;
    const needed = tooltipRect.width + offset;

    let side: TooltipSide = preferredSide;
    if (preferredSide === "right" && spaceRight < needed && spaceLeft > spaceRight) {
      side = "left";
    } else if (preferredSide === "left" && spaceLeft < needed && spaceRight > spaceLeft) {
      side = "right";
    }

    const rawLeft =
      side === "right" ? anchorRect.right + offset : anchorRect.left - tooltipRect.width - offset;
    const left = Math.max(VIEWPORT_PAD, Math.min(rawLeft, maxLeft));
    const centeredTop = anchorRect.top + anchorRect.height / 2 - tooltipRect.height / 2;
    const top = Math.max(VIEWPORT_PAD, Math.min(centeredTop, maxTop));
    return { left, top, side };
  }

  const spaceAbove = anchorRect.top - VIEWPORT_PAD;
  const spaceBelow = window.innerHeight - anchorRect.bottom - VIEWPORT_PAD;
  const needed = tooltipRect.height + offset;

  let side: TooltipSide = preferredSide;
  if (preferredSide === "top" && spaceAbove < needed && spaceBelow > spaceAbove) {
    side = "bottom";
  } else if (preferredSide === "bottom" && spaceBelow < needed && spaceAbove > spaceBelow) {
    side = "top";
  }

  const rawTop =
    side === "bottom" ? anchorRect.bottom + offset : anchorRect.top - tooltipRect.height - offset;
  const top = Math.max(VIEWPORT_PAD, Math.min(rawTop, maxTop));
  const centeredLeft = anchorRect.left + anchorRect.width / 2 - tooltipRect.width / 2;
  const left = Math.max(VIEWPORT_PAD, Math.min(centeredLeft, maxLeft));
  return { left, top, side };
}

const HoverTooltipContext = createContext<HoverTooltipController | null>(null);

function TooltipBubble({ active, closing }: { active: ActiveTooltip; closing: boolean }) {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const variant = resolveVariant(active.content, active.options);
  const width = active.options.width ?? (variant === "label" ? "content" : DEFAULT_CARD_WIDTH);
  const preferredSide = active.options.side ?? "top";
  const offset =
    active.options.offset ??
    (preferredSide === "left" || preferredSide === "right"
      ? DEFAULT_HORIZONTAL_OFFSET
      : DEFAULT_VERTICAL_OFFSET);
  const tone = active.options.tone ?? "default";

  useLayoutEffect(() => {
    setPosition(null);
    const tooltip = tooltipRef.current;
    if (!tooltip || !active.anchor.isConnected) return;

    const anchorRect = active.anchor.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    setPosition(computeTooltipPosition(anchorRect, tooltipRect, preferredSide, offset));
  }, [active, preferredSide, offset]);

  const motion = SIDE_MOTION[position?.side ?? preferredSide];
  const variantClass = variant === "label" ? "hover-tooltip--label" : "hover-tooltip--card";
  const toneClass = TONE_CLASS[tone];
  const shortcut = active.options.shortcut;

  return createPortal(
    <div
      id={TOOLTIP_ID}
      ref={tooltipRef}
      role="tooltip"
      className={`hover-tooltip glass-tooltip pointer-events-none fixed z-[9999] ${variantClass} ${toneClass} ${closing ? "is-closing" : ""} ${active.options.className ?? ""}`}
      style={
        {
          left: position?.left ?? 0,
          top: position?.top ?? 0,
          width: width === "content" ? "max-content" : width,
          visibility: position ? "visible" : "hidden",
          "--tooltip-shift-x": motion.shiftX,
          "--tooltip-shift-y": motion.shiftY,
          "--tooltip-origin": motion.origin,
          ...active.options.style,
        } as CSSProperties
      }
    >
      {shortcut ? (
        <span className="inline-flex items-center gap-2">
          <span>{active.content}</span>
          <TooltipShortcut>{shortcut}</TooltipShortcut>
        </span>
      ) : (
        active.content
      )}
    </div>,
    document.body
  );
}

export function HoverTooltipProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);

  const activeRef = useRef<ActiveTooltip | null>(null);
  const pendingAnchorRef = useRef<HTMLElement | null>(null);
  const suppressedAnchorRef = useRef<HTMLElement | null>(null);
  const lastGroupRef = useRef<{ group: string; shownAt: number } | null>(null);
  const showTimer = useRef<number | null>(null);
  const exitTimer = useRef<number | null>(null);

  const clearShowTimer = useCallback(() => {
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    if (pendingAnchorRef.current !== null) {
      pendingAnchorRef.current = null;
      setPending(false);
    }
  }, []);

  const clearExitTimer = useCallback(() => {
    if (exitTimer.current !== null) {
      window.clearTimeout(exitTimer.current);
      exitTimer.current = null;
    }
  }, []);

  const showNow = useCallback(
    (tooltip: ActiveTooltip) => {
      clearShowTimer();
      clearExitTimer();
      activeRef.current = tooltip;
      if (tooltip.options.group) {
        lastGroupRef.current = { group: tooltip.options.group, shownAt: Date.now() };
      } else {
        lastGroupRef.current = null;
      }
      setClosing(false);
      setActive(tooltip);
    },
    [clearExitTimer, clearShowTimer]
  );

  const dismissNow = useCallback(() => {
    clearShowTimer();
    clearExitTimer();
    activeRef.current = null;
    setClosing(false);
    setActive(null);
  }, [clearExitTimer, clearShowTimer]);

  const showTooltip = useCallback(
    (
      anchor: HTMLElement,
      content: ReactNode,
      options: HoverTooltipOptions = {},
      fromKeyboard = false
    ) => {
      if (content === null || content === undefined || content === false) return;
      if (!fromKeyboard && suppressedAnchorRef.current === anchor) return;

      clearShowTimer();
      const tooltip: ActiveTooltip = { anchor, content, options };

      if (fromKeyboard) {
        showNow(tooltip);
        return;
      }

      const tier: TooltipTier = options.tier ?? "chrome";
      const group = options.group;
      const warmWindow =
        tier === "inspect" ? INSPECT_GROUP_WARM_WINDOW_MS : CHROME_GROUP_WARM_WINDOW_MS;
      const sameActiveGroup = Boolean(group && activeRef.current?.options.group === group);
      const withinWarmWindow = Boolean(
        group &&
          lastGroupRef.current &&
          lastGroupRef.current.group === group &&
          Date.now() - lastGroupRef.current.shownAt < warmWindow
      );
      const groupWarm = sameActiveGroup || withinWarmWindow;

      let delayMs: number;
      if (groupWarm) {
        delayMs = tier === "inspect" ? 0 : CHROME_GROUP_WARM_DELAY_MS;
      } else {
        delayMs =
          options.delay ?? (tier === "inspect" ? INSPECT_SHOW_DELAY_MS : CHROME_SHOW_DELAY_MS);
      }

      if (delayMs <= 0) {
        showNow(tooltip);
        return;
      }

      pendingAnchorRef.current = anchor;
      setPending(true);
      showTimer.current = window.setTimeout(() => {
        showTimer.current = null;
        pendingAnchorRef.current = null;
        setPending(false);
        if (!anchor.isConnected) return;
        showNow(tooltip);
      }, delayMs);
    },
    [clearShowTimer, showNow]
  );

  const hideTooltip = useCallback(
    (anchor?: HTMLElement) => {
      if (anchor && suppressedAnchorRef.current === anchor) {
        suppressedAnchorRef.current = null;
      }

      if (!anchor || pendingAnchorRef.current === anchor) {
        clearShowTimer();
      }

      const current = activeRef.current;
      if (!current || (anchor && current.anchor !== anchor)) return;

      if (current.options.group) {
        lastGroupRef.current = { group: current.options.group, shownAt: Date.now() };
      }

      // A detached anchor never animates out — it simply goes.
      if (!current.anchor.isConnected) {
        dismissNow();
        return;
      }

      clearExitTimer();
      setClosing(true);
      exitTimer.current = window.setTimeout(() => {
        exitTimer.current = null;
        activeRef.current = null;
        setClosing(false);
        setActive(null);
      }, EXIT_MS);
    },
    [clearExitTimer, clearShowTimer, dismissNow]
  );

  useEffect(
    () => () => {
      if (showTimer.current !== null) window.clearTimeout(showTimer.current);
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    },
    []
  );

  const hasActivity = active !== null || pending;

  useEffect(() => {
    if (!hasActivity) return;

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      // Pressing a hovered control should kill its tooltip immediately and keep it
      // suppressed until the pointer leaves, so opened menus/dialogs stay clear.
      const currentAnchor = activeRef.current?.anchor ?? pendingAnchorRef.current;
      if (currentAnchor && event.target instanceof Node && currentAnchor.contains(event.target)) {
        suppressedAnchorRef.current = currentAnchor;
      }
      dismissNow();
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === "Shift" ||
        event.key === "Control" ||
        event.key === "Alt" ||
        event.key === "Meta"
      ) {
        return;
      }
      dismissNow();
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", dismissNow, true);
    window.addEventListener("wheel", dismissNow, { passive: true });
    window.addEventListener("resize", dismissNow);
    window.addEventListener("blur", dismissNow);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", dismissNow, true);
      window.removeEventListener("wheel", dismissNow);
      window.removeEventListener("resize", dismissNow);
      window.removeEventListener("blur", dismissNow);
    };
  }, [hasActivity, dismissNow]);

  useEffect(() => {
    if (!active) return;

    // The anchor can be unmounted while its tooltip is open — stepping to
    // another award year remounts the view the button sits in — and a node
    // that no longer exists never fires pointerleave, which left the bubble
    // stranded until the next scroll. Dismiss it as soon as the anchor goes.
    const observer = new MutationObserver(() => {
      if (!active.anchor.isConnected) dismissNow();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [active, dismissNow]);

  const controller = useMemo(
    () => ({ showTooltip, hideTooltip }),
    [showTooltip, hideTooltip]
  );

  return (
    <HoverTooltipContext.Provider value={controller}>
      {children}
      {active && <TooltipBubble active={active} closing={closing} />}
    </HoverTooltipContext.Provider>
  );
}

export function useHoverTooltip() {
  const controller = useContext(HoverTooltipContext);
  if (!controller) {
    throw new Error("useHoverTooltip must be used within HoverTooltipProvider");
  }

  const bindTooltip = useCallback(
    (content: ReactNode, options?: HoverTooltipOptions): HoverTooltipBinding => {
      if (content === null || content === undefined || content === false) {
        return {
          onPointerEnter: () => {},
          onPointerLeave: (event: PointerEvent<HTMLElement>) => {
            controller.hideTooltip(event.currentTarget);
          },
          onFocus: () => {},
          onBlur: (event: FocusEvent<HTMLElement>) => {
            controller.hideTooltip(event.currentTarget);
          },
        };
      }

      return {
        "aria-describedby": TOOLTIP_ID,
        onPointerEnter: (event: PointerEvent<HTMLElement>) => {
          controller.showTooltip(event.currentTarget, content, options);
        },
        onPointerLeave: (event: PointerEvent<HTMLElement>) => {
          controller.hideTooltip(event.currentTarget);
        },
        onFocus: (event: FocusEvent<HTMLElement>) => {
          // Keyboard focus only: a click that happens to focus a button already
          // showed (or explained) it, and shouldn't pop a label over the control.
          if (!event.currentTarget.matches(":focus-visible")) return;
          controller.showTooltip(event.currentTarget, content, options, true);
        },
        onBlur: (event: FocusEvent<HTMLElement>) => {
          controller.hideTooltip(event.currentTarget);
        },
      };
    },
    [controller]
  );

  const hideTooltip = useCallback(() => controller.hideTooltip(), [controller]);

  return {
    bindTooltip,
    hideTooltip,
  };
}

export function TooltipTitle({ children }: { children: ReactNode }) {
  return <div className="text-[12.5px] font-semibold leading-tight text-white">{children}</div>;
}

export function TooltipDetail({ children }: { children: ReactNode }) {
  return <div className="mt-0.5 text-[11.5px] leading-snug text-white/60">{children}</div>;
}

export function TooltipShortcut({ children }: { children: ReactNode }) {
  return <kbd className="hover-tooltip-kbd">{children}</kbd>;
}
