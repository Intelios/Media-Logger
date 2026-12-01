import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { NavLink, useLocation } from "react-router";
import { LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import {
  Award,
  BarChart3,
  Bookmark,
  Bug,
  ChevronDown,
  Home,
  Layers,
  PanelLeft,
  PanelLeftClose,
  PartyPopper,
  Plus,
  Search,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../lib/utils_ui";
import { useHoverTooltip, type HoverTooltipOptions } from "./HoverTooltip";
import { IS_MACOS } from "../lib/platform";
import { dbService } from "../lib/db";
import { mediaQueryKeys } from "../lib/query-client";
import { getCurrentYearString } from "../lib/navigation-years";
import { IS_DEBUG_BUILD } from "../lib/performance-mode";
import { isMacPlatform } from "../lib/overscroll-guard";

// The sidebar is a rounded pane floating 8px in from the window's edges. The
// pane itself paints nothing, so the native glass (Liquid Glass / Mica) shows
// straight through it; the page's own tint is painted around it instead (see
// `.sb-pane` in index.css). Styling lives in index.css under "Sidebar".

export function getShortcutLabel(key: string): string {
  return isMacPlatform() ? `⌘${key}` : `Ctrl+${key}`;
}

const TIP_OPTIONS: HoverTooltipOptions = {
  width: "content",
  className: "rounded-lg px-3 py-1.5 whitespace-nowrap",
};

const SELECTION_SPRING = { type: "spring", stiffness: 420, damping: 34 } as const;

function TipLabel({ label, shortcut }: { label: string; shortcut?: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {shortcut && <span className="text-[var(--color-text-muted)]">{shortcut}</span>}
    </span>
  );
}

interface SidebarProps {
  years: string[];
  isCompact: boolean;
  onToggleCompact: () => void;
  /** "Add Entry", or "Add to Backlog" on the Backlog page. */
  addLabel: string;
  /** ⌘N opens the entry form, so the hint is only true for Add Entry. */
  showAddShortcut: boolean;
  onAdd: () => void;
  debugErrorCount: number;
  onNavigationIntent: (event: SyntheticEvent<HTMLElement>) => void;
  onNavigationStart: (event: SyntheticEvent<HTMLElement>) => void;
}

export function Sidebar({
  years,
  isCompact,
  onToggleCompact,
  addLabel,
  showAddShortcut,
  onAdd,
  debugErrorCount,
  onNavigationIntent,
  onNavigationStart,
}: SidebarProps) {
  const { bindTooltip } = useHoverTooltip();

  const { data: yearCountRows } = useQuery({
    queryKey: mediaQueryKeys.yearEntryCounts(),
    queryFn: () => dbService.getYearEntryCounts(),
  });
  const { data: inProgressCount = 0 } = useQuery({
    queryKey: mediaQueryKeys.backlogInProgressCount(),
    queryFn: () => dbService.getInProgressBacklogCount(),
  });

  const yearCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of yearCountRows ?? []) counts.set(String(row.year), Number(row.total));
    return counts;
  }, [yearCountRows]);

  const toggleLabel = isCompact ? "Expand sidebar" : "Collapse sidebar";

  // While the width animates, the incoming layout is briefly wider than the
  // pane; clip it for just that long.
  const [resizing, setResizing] = useState(false);
  const settledRef = useRef(false);
  useEffect(() => {
    if (!settledRef.current) {
      settledRef.current = true;
      return;
    }
    setResizing(true);
    const timer = window.setTimeout(() => setResizing(false), 340);
    return () => window.clearTimeout(timer);
  }, [isCompact]);

  return (
    <aside className={cn("sb", isCompact && "sb--compact", IS_MACOS && "sb--mac")} aria-label="Sidebar">
      {/* macOS: the gutter above the pane drags the window. Collapsed, the
          traffic lights sit on the page above the pane and the whole strip
          they sit on drags it. */}
      {IS_MACOS && <div data-tauri-drag-region className="sb-drag" aria-hidden="true" />}

      <div className={cn("sb-pane", resizing && "is-resizing")}>
        {/* Keyed by mode, so the new layout fades in as the pane resizes. */}
        <div className="sb-pane-body" key={isCompact ? "compact" : "expanded"}>
        {/* Expanded on macOS this band shares its line with the traffic
            lights and is the drag region. Settings lives here, away from
            Add Entry. */}
        <div className="sb-band" data-tauri-drag-region={IS_MACOS && !isCompact ? true : undefined}>
          {IS_DEBUG_BUILD && (
            <BandLink
              to="/debug"
              icon={Bug}
              label={debugErrorCount > 0 ? `Debug · ${debugErrorCount} unread ${debugErrorCount === 1 ? "error" : "errors"}` : "Debug"}
              alert={debugErrorCount > 0}
            />
          )}
          <BandLink to="/settings" icon={Settings} label="Settings" shortcut={getShortcutLabel(",")} />
          <button
            type="button"
            className="sb-band-btn"
            onClick={onToggleCompact}
            aria-label={toggleLabel}
            {...bindTooltip(<TipLabel label={toggleLabel} />, TIP_OPTIONS)}
          >
            {isCompact ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        <nav
          className="sb-scroll custom-scrollbar"
          aria-label="Main"
          onPointerOver={onNavigationIntent}
          onFocus={onNavigationIntent}
          onClickCapture={onNavigationStart}
        >
          <LayoutGroup id="sidebar-links">
            <SidebarLink to="/" icon={Home} iconSize={17} label="Home" shortcut={getShortcutLabel("1")} compact={isCompact} />

            <SidebarSection label="Years" storageKey="years" compact={isCompact}>
              <YearRail years={years} counts={yearCounts} compact={isCompact} />
            </SidebarSection>

            <SidebarSection label="Library" storageKey="library" compact={isCompact}>
              <SidebarLink to="/stats" icon={BarChart3} label="Stats" shortcut={getShortcutLabel("4")} compact={isCompact} />
              <SidebarLink to="/search" icon={Search} label="Search" shortcut={getShortcutLabel("3")} compact={isCompact} />
              <SidebarLink
                to="/backlog"
                icon={Bookmark}
                label="Backlog"
                shortcut={getShortcutLabel("8")}
                compact={isCompact}
                inProgress={inProgressCount}
              />
              <SidebarLink to="/awards" icon={Award} label="Awards" shortcut={getShortcutLabel("6")} compact={isCompact} />
              <SidebarLink to="/profiles" icon={Users} label="Profiles" shortcut={getShortcutLabel("5")} compact={isCompact} />
              <SidebarLink to="/collections" icon={Layers} label="Collections" shortcut={getShortcutLabel("7")} compact={isCompact} />
              <SidebarLink to="/review" icon={PartyPopper} label="Review" compact={isCompact} />
            </SidebarSection>
          </LayoutGroup>
        </nav>

        <div className="sb-foot">
          <SpotlightAddButton
            label={addLabel}
            shortcut={showAddShortcut ? getShortcutLabel("N") : undefined}
            compact={isCompact}
            onClick={onAdd}
          />
        </div>
        </div>
      </div>
    </aside>
  );
}

function BandLink({
  to,
  icon: Icon,
  label,
  shortcut,
  alert,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  alert?: boolean;
}) {
  const { bindTooltip } = useHoverTooltip();
  return (
    <NavLink
      to={to}
      aria-label={label}
      className={({ isActive }) => cn("sb-band-btn", isActive && "is-active")}
      {...bindTooltip(<TipLabel label={label} shortcut={shortcut} />, TIP_OPTIONS)}
    >
      <Icon size={16} />
      {alert && <span className="sb-band-alert" aria-hidden="true" />}
    </NavLink>
  );
}

function SidebarLink({
  to,
  icon: Icon,
  iconSize = 16,
  label,
  shortcut,
  compact,
  inProgress = 0,
}: {
  to: string;
  icon: LucideIcon;
  iconSize?: number;
  label: string;
  shortcut?: string;
  compact: boolean;
  /** Backlog only: a quiet amber count of what's in progress. */
  inProgress?: number;
}) {
  const { bindTooltip } = useHoverTooltip();
  const reduceMotion = useReducedMotion();
  const progressLabel = inProgress > 0 ? `${inProgress} in progress` : undefined;
  const tooltip = compact
    ? bindTooltip(<TipLabel label={progressLabel ? `${label} · ${progressLabel}` : label} shortcut={shortcut} />, TIP_OPTIONS)
    : {};

  return (
    <NavLink
      to={to}
      aria-label={compact ? (progressLabel ? `${label}, ${progressLabel}` : label) : undefined}
      className={({ isActive }) => cn("sb-link", isActive && "is-active")}
      {...tooltip}
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <motion.span
              layoutId="sb-link-active"
              className="sb-link-highlight"
              transition={reduceMotion ? { duration: 0 } : SELECTION_SPRING}
              aria-hidden="true"
            />
          )}
          <span className="sb-link-icon">
            <Icon size={iconSize} />
          </span>
          {!compact && <span className="sb-link-label">{label}</span>}
          {!compact && shortcut && (
            <span className="sb-kbd" aria-hidden="true">
              {shortcut}
            </span>
          )}
          {inProgress > 0 &&
            (compact ? (
              <span className="sb-progress-dot" aria-hidden="true" />
            ) : (
              <span className="sb-progress" role="img" aria-label={progressLabel}>
                {inProgress}
              </span>
            ))}
        </>
      )}
    </NavLink>
  );
}

// A titled group whose header folds it away (remembered per section).
// Collapsed sidebars drop the titles for a hairline between groups.
function SidebarSection({
  label,
  storageKey,
  compact,
  children,
}: {
  label: string;
  storageKey: string;
  compact: boolean;
  children: ReactNode;
}) {
  const persistKey = `sidebar-section-${storageKey}`;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(persistKey) === "true");
  const hidden = collapsed && !compact;

  useEffect(() => {
    localStorage.setItem(persistKey, String(collapsed));
  }, [persistKey, collapsed]);

  return (
    <section className="sb-section" aria-label={label}>
      {!compact && (
        <button
          type="button"
          className="sb-section-head"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          {label}
          <ChevronDown size={13} strokeWidth={2.4} className={cn("sb-section-chevron", collapsed && "is-collapsed")} aria-hidden="true" />
        </button>
      )}
      <div className={cn("sb-section-body", hidden && "is-collapsed")}>
        <div className="sb-section-inner" inert={hidden || undefined}>
          {children}
        </div>
      </div>
    </section>
  );
}

// Years read downward, oldest first. The rail between this year and the year
// you're viewing lights up in the theme accent; this year's node carries a
// ring that pings a few times when it appears.
//
// The rail is drawn as one short segment per gap rather than a single line, so
// the hollow nodes never need a fill to hide the line behind them: the pane
// is real glass, and any fill colour would show as a blot on it.
function YearRail({
  years,
  counts,
  compact,
}: {
  years: string[];
  counts: Map<string, number>;
  compact: boolean;
}) {
  const { bindTooltip } = useHoverTooltip();
  const { pathname } = useLocation();
  const selectedYear = /^\/year\/(\d{4})(?:\/|$)/.exec(pathname)?.[1] ?? null;
  const currentYear = getCurrentYearString();
  const nowIndex = years.indexOf(currentYear);
  const selectedIndex = selectedYear ? years.indexOf(selectedYear) : -1;
  const hasPath = nowIndex >= 0 && selectedIndex >= 0 && nowIndex !== selectedIndex;
  const pathStart = hasPath ? Math.min(nowIndex, selectedIndex) : -1;
  const pathEnd = hasPath ? Math.max(nowIndex, selectedIndex) : -1;

  return (
    <ol className="sb-years">
      {years.map((year, index) => {
        const isSelected = index === selectedIndex;
        const isNow = index === nowIndex;
        const onPath = hasPath && index > pathStart && index < pathEnd;
        const segmentLit = hasPath && index >= pathStart && index < pathEnd;
        const count = counts.get(year);
        // The light runs out from this year, one gap after another.
        const distance = nowIndex >= 0 ? Math.min(Math.abs(index - nowIndex), Math.abs(index + 1 - nowIndex)) : 0;
        const name = `${year}${isNow ? ", this year" : ""}${count != null ? `, ${count} ${count === 1 ? "entry" : "entries"}` : ""}`;

        return (
          <li key={year} className="sb-year-item">
            <NavLink
              to={`/year/${year}`}
              aria-label={name}
              className={cn(
                "sb-year",
                isSelected && "is-selected",
                isNow && "is-now",
                onPath && "is-on-path"
              )}
              {...(compact
                ? bindTooltip(<TipLabel label={count != null ? `${year} · ${count}` : year} shortcut={isNow ? getShortcutLabel("2") : undefined} />, TIP_OPTIONS)
                : {})}
            >
              <span className="sb-year-slot" aria-hidden="true">
                {isNow && !isSelected && <span className="sb-year-ping" />}
                <span className="sb-year-node" />
              </span>
              <span className="sb-year-label">{compact ? `’${year.slice(2)}` : year}</span>
              {!compact && count != null && <span className="sb-year-count">{count}</span>}
            </NavLink>
            {index < years.length - 1 && (
              <span
                className={cn("sb-year-seg", segmentLit && "is-lit")}
                style={{ "--sb-seg-delay": `${distance * 45}ms` } as CSSProperties}
                aria-hidden="true"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

// Add Entry, "Spotlight": a dark capsule inside a rim of the theme accent. The
// rim is brightest where the pointer is, and a soft pool of the accent follows
// it across the face. At rest the light sits at the top-left. Nothing animates
// on its own: the pointer drives every change.
function SpotlightAddButton({
  label,
  shortcut,
  compact,
  onClick,
}: {
  label: string;
  shortcut?: string;
  compact: boolean;
  onClick: () => void;
}) {
  const { bindTooltip } = useHoverTooltip();
  const tooltip = compact ? bindTooltip(<TipLabel label={label} shortcut={shortcut} />, TIP_OPTIONS) : null;

  // The pointer's spot goes straight onto the button as two CSS variables, so
  // following it costs a style write per move and no React render.
  const handlePointerMove = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    const box = button.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    button.style.setProperty("--sb-mx", `${(((event.clientX - box.left) / box.width) * 100).toFixed(1)}%`);
    button.style.setProperty("--sb-my", `${(((event.clientY - box.top) / box.height) * 100).toFixed(1)}%`);
  }, []);

  const { onPointerLeave: tooltipPointerLeave, ...tooltipRest } = tooltip ?? {};
  const handlePointerLeave = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.style.removeProperty("--sb-mx");
    event.currentTarget.style.removeProperty("--sb-my");
    tooltipPointerLeave?.(event);
  };

  return (
    <button
      type="button"
      className={cn("sb-add", compact && "is-compact")}
      onClick={onClick}
      onPointerMove={handlePointerMove}
      aria-label={label}
      aria-keyshortcuts={shortcut ? (isMacPlatform() ? "Meta+N" : "Control+N") : undefined}
      {...tooltipRest}
      onPointerLeave={handlePointerLeave}
    >
      <span className="sb-add-face">
        <span className="sb-add-disc" aria-hidden="true">
          <Plus size={16} strokeWidth={2.8} />
        </span>
        {!compact && <span className="sb-add-label">{label}</span>}
        {!compact && shortcut && (
          <span className="sb-add-kbd" aria-hidden="true">
            {shortcut}
          </span>
        )}
      </span>
    </button>
  );
}
