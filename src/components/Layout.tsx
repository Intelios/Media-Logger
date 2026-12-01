import { useState, useEffect, useCallback, useLayoutEffect, useRef, type SyntheticEvent } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { Database, X, RefreshCw } from "lucide-react";
import { cn } from "../lib/utils_ui";
import { EntryForm } from "./EntryForm";
import { WelcomeScreen } from "./WelcomeScreen";
import { useHoverTooltip } from "./HoverTooltip";
import { Sidebar } from "./Sidebar";
import { dbService, type MediaEntry, DB_FILENAME, DB_MIGRATED_FLAG_KEY } from "../lib/db";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { shouldShowWelcome } from "../lib/onboarding-logic";
import { getNavigationYears } from "../lib/settings";
import { getAvailableNavigationYears, getCurrentYearString, NAVIGATION_YEARS_UPDATED_EVENT } from "../lib/navigation-years";
import { IS_DEBUG_BUILD } from "../lib/performance-mode";
import { MainScrollContainerProvider } from "../lib/scroll-container";
import { isMacPlatform } from "../lib/overscroll-guard";
import { recordRouteCommit } from "../lib/performance-diagnostics";
import { toggleDebugHud, useDebugStore } from "../lib/debug-store";
import { RouteErrorBoundary } from "./RouteErrorBoundary";

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

interface LayoutProps {
  onPrefetchRoute?: (pathname: string) => void;
}

export function Layout({ onPrefetchRoute }: LayoutProps) {
  const [years, setYears] = useState<string[]>(() => getNavigationYears());
  const [isCompact, setIsCompact] = useState(() => {
    const saved = localStorage.getItem("sidebar-compact");
    return saved === "true";
  });
  const [showEntryForm, setShowEntryForm] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const [showDbMigratedBanner, setShowDbMigratedBanner] = useState(false);
  const [dbInitializationError, setDbInitializationError] = useState<string | null>(null);
  const [isRetryingDatabase, setIsRetryingDatabase] = useState(false);
  const debugSnapshot = useDebugStore();
  const debugErrorCount = debugSnapshot.unreadErrorCount;
  const navigate = useNavigate();
  const location = useLocation();
  const { bindTooltip } = useHoverTooltip();
  const mainScrollRef = useRef<HTMLElement>(null);
  const routeStartedAtRef = useRef<number | null>(null);
  const currentYear = getCurrentYearString();
  const onBacklog = location.pathname === "/backlog";
  const onDashboard = location.pathname === "/";

  const resetMainScroll = useCallback(() => {
    const scrollElement = mainScrollRef.current;
    if (!scrollElement) return;
    scrollElement.scrollTop = 0;
    scrollElement.scrollLeft = 0;
  }, []);

  useLayoutEffect(() => {
    resetMainScroll();
    let secondFrame: number | null = null;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        recordRouteCommit(location.pathname, routeStartedAtRef.current ?? undefined);
        routeStartedAtRef.current = null;
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame != null) window.cancelAnimationFrame(secondFrame);
    };
  }, [location.pathname, resetMainScroll]);

  const handleNavigationIntent = useCallback((event: SyntheticEvent<HTMLElement>) => {
    if (!onPrefetchRoute || !(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    const href = link?.getAttribute("href");
    if (!href?.startsWith("/")) return;
    const pathname = new URL(href, window.location.origin).pathname;
    onPrefetchRoute(pathname);
  }, [location.pathname, onPrefetchRoute]);

  const handleNavigationStart = useCallback((event: SyntheticEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a[href]")?.getAttribute("href");
    if (!href?.startsWith("/")) return;
    const pathname = new URL(href, window.location.origin).pathname;
    if (pathname !== location.pathname) {
      resetMainScroll();
      routeStartedAtRef.current = performance.now();
    }
  }, [location.pathname, resetMainScroll]);

  // Persist compact mode
  useEffect(() => {
    localStorage.setItem("sidebar-compact", String(isCompact));
  }, [isCompact]);

  const refreshYears = useCallback(async () => {
    try {
      const availableYears = await getAvailableNavigationYears();
      setYears(availableYears);
    } catch (error) {
      setDbInitializationError(String(error));
    }
  }, []);

  useEffect(() => {
    void refreshYears();

    const handleYearsChanged = () => {
      void refreshYears();
    };

    window.addEventListener(NAVIGATION_YEARS_UPDATED_EVENT, handleYearsChanged);
    window.addEventListener("entry-added", handleYearsChanged as EventListener);

    return () => {
      window.removeEventListener(NAVIGATION_YEARS_UPDATED_EVENT, handleYearsChanged);
      window.removeEventListener("entry-added", handleYearsChanged as EventListener);
    };
  }, [refreshYears]);

  // Listen for menu events from Tauri backend.
  // listen() resolves to its unlisten fn asynchronously; under React 19
  // StrictMode the effect mounts→unmounts→mounts in dev, so we guard with a
  // `cancelled` flag to unlisten as soon as the promise resolves if cleanup
  // already ran — preventing double-registration (menu events firing twice).
  useEffect(() => {
    let cancelled = false;
    let offNav: (() => void) | undefined;
    let offNewEntry: (() => void) | undefined;
    let offDebugHud: (() => void) | undefined;

    listen<string>("menu-navigate", (event) => {
      routeStartedAtRef.current = performance.now();
      navigate(event.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else offNav = fn;
    });

    listen("menu-new-entry", () => {
      setShowEntryForm(true);
    }).then((fn) => {
      if (cancelled) fn();
      else offNewEntry = fn;
    });

    if (IS_DEBUG_BUILD) {
      listen("menu-toggle-debug-hud", () => {
        toggleDebugHud();
      }).then((fn) => {
        if (cancelled) fn();
        else offDebugHud = fn;
      });
    }

    const handleCustomDebugNav = (event: Event) => {
      const custom = event as CustomEvent<{ path?: string }>;
      const target = custom.detail?.path ?? "/debug";
      routeStartedAtRef.current = performance.now();
      navigate(target);
    };
    if (IS_DEBUG_BUILD) {
      window.addEventListener("media-logger:debug-navigate", handleCustomDebugNav);
    }

    return () => {
      cancelled = true;
      offNav?.();
      offNewEntry?.();
      offDebugHud?.();
      if (IS_DEBUG_BUILD) {
        window.removeEventListener("media-logger:debug-navigate", handleCustomDebugNav);
      }
    };
  }, [navigate]);

  // Windows/Linux do not use the native macOS menu bar, so handle shortcuts here
  // (plus fallback debug shortcuts in browser preview / non-macOS builds).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (IS_DEBUG_BUILD && (event.metaKey || event.ctrlKey)) {
        const lower = event.key.toLowerCase();
        if (event.shiftKey && !event.altKey && lower === "d") {
          if (!isMacPlatform() || !("__TAURI_INTERNALS__" in window)) {
            event.preventDefault();
            toggleDebugHud();
          }
          return;
        }
        if (event.altKey && !event.shiftKey && lower === "d") {
          if (!isMacPlatform() || !("__TAURI_INTERNALS__" in window)) {
            event.preventDefault();
            routeStartedAtRef.current = performance.now();
            navigate("/debug");
          }
          return;
        }
        if (event.altKey && !event.shiftKey && lower === "i") {
          if (!isMacPlatform()) {
            event.preventDefault();
            void invoke("debug_open_devtools").catch(() => {});
          }
          return;
        }
      }

      if (isMacPlatform()) return;

      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || isEditableShortcutTarget(event.target)) {
        return;
      }

      const key = event.key.toLowerCase();
      const routes: Record<string, string> = {
        "1": "/",
        "2": `/year/${currentYear}`,
        "3": "/search",
        "4": "/stats",
        "5": "/profiles",
        "6": "/awards",
        "7": "/collections",
        "8": "/backlog",
        "9": "/review",
        ",": "/settings",
      };

      if (key === "n") {
        event.preventDefault();
        setShowEntryForm(true);
        return;
      }

      const route = routes[key];
      if (route) {
        event.preventDefault();
        navigate(route);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentYear, navigate]);

  // Check if we should show welcome screen. This awaits a DB query, which runs the
  // lazy connect() (and thus any one-time legacy DB migration) — so afterwards we can
  // reliably read the migration flag to decide whether to show the one-time banner.
  useEffect(() => {
    const checkWelcome = async () => {
      try {
        const show = await shouldShowWelcome();
        setShowWelcome(show);
        setDbInitializationError(null);
        if (localStorage.getItem(DB_MIGRATED_FLAG_KEY)) {
          setShowDbMigratedBanner(true);
        }
      } catch (error) {
        console.error('[DB] Initialization failed:', error);
        setDbInitializationError(String(error));
      }
    };
    void checkWelcome();
  }, []);

  const handleRetryDatabase = async () => {
    setIsRetryingDatabase(true);
    try {
      await dbService.reconnect();
      const [show] = await Promise.all([
        shouldShowWelcome(),
        refreshYears(),
      ]);
      setShowWelcome(show);
      setDbInitializationError(null);
      if (localStorage.getItem(DB_MIGRATED_FLAG_KEY)) {
        setShowDbMigratedBanner(true);
      }
    } catch (error) {
      console.error('[DB] Retry failed:', error);
      setDbInitializationError(String(error));
    } finally {
      setIsRetryingDatabase(false);
    }
  };

  const handleDismissDbMigratedBanner = () => {
    localStorage.removeItem(DB_MIGRATED_FLAG_KEY);
    setShowDbMigratedBanner(false);
  };

  const handleWelcomeComplete = (openEntryForm?: boolean) => {
    setShowWelcome(false);
    if (openEntryForm) {
      setShowEntryForm(true);
    }
  };


  const handleEntryCreated = async (entryData: Partial<MediaEntry>) => {
    try {
      // Save to database
      await dbService.addEntry(entryData as Omit<MediaEntry, "id">);
      setShowEntryForm(false);

      // Navigate to the year view for the new entry
      if (entryData.year_completed) {
        navigate(`/year/${entryData.year_completed}`);

        window.dispatchEvent(new CustomEvent('entry-added', { detail: { year: entryData.year_completed } }));
      }
    } catch (error) {
      console.error("Failed to save entry:", error);
      // Rethrow so EntryForm knows the save failed: it keeps the form open and
      // shows the shared mutation-error toast. Swallowing here would make
      // onSave resolve successfully and the form would close as if it saved.
      throw error;
    }
  };

  if (dbInitializationError) {
    return (
      <div className="flex h-screen items-center justify-center p-8" style={{ color: 'var(--color-text)' }}>
        <div className="modal-content" style={{ width: 'min(520px, 100%)', textAlign: 'center' }}>
          <Database size={34} style={{ margin: '0 auto 16px', color: '#EF4444' }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>Database could not be opened</h1>
          <p style={{ color: 'var(--color-text-muted)', lineHeight: 1.55, marginBottom: 14 }}>
            No failed migration changes were committed. You can retry after resolving the problem.
          </p>
          <div style={{ padding: 12, borderRadius: 8, background: 'rgba(239, 68, 68, 0.08)', color: '#EF4444', fontSize: 13, overflowWrap: 'anywhere', marginBottom: 18 }}>
            {dbInitializationError}
          </div>
          <button
            type="button"
            className="settings-btn settings-btn-primary"
            disabled={isRetryingDatabase}
            onClick={() => void handleRetryDatabase()}
            style={{ width: '100%' }}
          >
            <RefreshCw size={14} className={isRetryingDatabase ? 'animate-spin' : undefined} />
            {isRetryingDatabase ? 'Retrying…' : 'Retry database'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden" style={{ color: "var(--color-text)" }}>

      {/* On Backlog, Add Entry becomes "Add to Backlog" and asks that page to
          open its own form; the BacklogForm and its save/reload path live
          there, not in the layout. */}
      <Sidebar
        years={years}
        isCompact={isCompact}
        onToggleCompact={() => setIsCompact((value) => !value)}
        addLabel={onBacklog ? "Add to Backlog" : "Add Entry"}
        showAddShortcut={!onBacklog}
        onAdd={() => (onBacklog
          ? window.dispatchEvent(new CustomEvent("media:open-backlog-form"))
          : setShowEntryForm(true))}
        debugErrorCount={debugErrorCount}
        onNavigationIntent={handleNavigationIntent}
        onNavigationStart={handleNavigationStart}
      />

      {/* Main Content Area.
          The themed background tint lives on a non-scrolling, viewport-sized
          layer rather than on the scroll container itself. When a translucent
          background sits on an `overflow-y-auto` element whose content exceeds
          the viewport, WebKit promotes that element to its own compositing
          layer and the translucency stops reading through the native window
          backdrop (Clear glass / vibrancy) — so tall pages looked darkened
          while short ones stayed clear. Keeping the tint on a fixed-size layer
          composites it once over the backdrop regardless of scroll height. */}
      <div className="page-area relative flex-1 min-w-0">
        <div className="page-tint pointer-events-none absolute inset-0 z-0" />
        {/* Fades the page's left corners into the sidebar's notch (index.css
            "Corner blend"). */}
        <div aria-hidden className="page-corner page-corner--top" />
        <div aria-hidden className="page-corner page-corner--bottom" />
        <MainScrollContainerProvider scrollRef={mainScrollRef}>
        <main
          key={location.pathname}
          ref={mainScrollRef}
          className={cn(
            "relative z-[1] h-full overflow-y-auto",
            // Home's backdrop runs edge to edge, so Home sets its own padding.
            onDashboard ? "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden" : "p-6"
          )}
          style={{ overflowAnchor: "none" }}
        >
          {showDbMigratedBanner && (
          <div
            className={cn("mb-4 flex items-start gap-3 rounded-xl border px-4 py-3", onDashboard && "mx-6 mt-6")}
            style={{
              borderColor: "var(--color-border)",
              backgroundColor: "var(--color-surface, rgba(0,0,0,0.03))",
            }}
          >
            <Database size={18} className="mt-0.5 shrink-0 text-primary" />
            <div className="flex-1 text-sm text-[var(--color-text)]">
              Your library was upgraded to the new <code className="font-mono">{DB_FILENAME}</code> format.
              A backup of your old database file was kept and your data is fully intact.
            </div>
            <button
              onClick={handleDismissDbMigratedBanner}
              className="shrink-0 rounded-md p-1 text-[var(--color-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--color-text)]"
              {...bindTooltip(
                <span>Dismiss</span>,
                { width: "content", className: "rounded-lg px-3 py-1.5 whitespace-nowrap" }
              )}
              aria-label="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        )}
        <RouteErrorBoundary
          routeKey={location.pathname}
          onNavigateHome={() => navigate("/")}
          onNavigateDebug={IS_DEBUG_BUILD ? () => navigate("/debug?tab=console") : undefined}
        >
          <Outlet />
        </RouteErrorBoundary>
        </main>
        </MainScrollContainerProvider>
      </div>

      {showEntryForm && (
        <EntryForm
          isOpen={showEntryForm}
          onClose={() => setShowEntryForm(false)}
          onSave={handleEntryCreated}
        />
      )}

      {/* Welcome Screen for New Users */}
      {showWelcome && (
        <WelcomeScreen onComplete={handleWelcomeComplete} />
      )}
    </div>
  );
}
