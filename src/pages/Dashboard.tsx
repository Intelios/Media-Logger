import { useEffect, useState, useRef, useCallback } from "react";
import { Link, useNavigate } from "react-router";
import { motion, AnimatePresence, useReducedMotion, type Variants } from "framer-motion";
import { ArrowRight, Hourglass, Shuffle } from "lucide-react";
import { dashboardLogic } from "../lib/dashboard-stats";
import { awardsLogic } from "../lib/awards-logic";
import { FeaturedDetails, MarqueeArt } from "../components/home/Marquee";
import { HomePosterCard } from "../components/home/HomePosterCard";
import { OnThisDayCard } from "../components/home/OnThisDayCard";
import type { MediaAward } from "../components/MediaCard";
import type { MediaEntry } from "../lib/db";
import {
  getDisplayName,
  isDashboardListAdultAllowed,
  DASHBOARD_LIST_ADULT_VISIBILITY_CHANGED_EVENT,
  FEATURED_ADULT_VISIBILITY_CHANGED_EVENT,
} from "../lib/settings";
import { formatTodayDayMonth, getLocalTodayDate } from "../lib/dates";
import { getAvailableNavigationYears, getCurrentYearString } from "../lib/navigation-years";
import { mediaQueryKeys, queryClient } from "../lib/query-client";

/** The shelf renders this many; container queries show as many as fit. */
const SHELF_SIZE = 8;
const ON_THIS_DAY_LIMIT = 6;

const greetingContainerVariants: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.14,
    },
  },
};

const greetingWordVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.35,
      ease: "easeOut",
    },
  },
};

/** Year View, scrolled to and highlighting the entry; null without a year. */
function entryLink(entry: MediaEntry): string | null {
  if (!entry.year_completed) return null;
  return `/year/${entry.year_completed}?highlight=${entry.id}&type=${encodeURIComponent(entry.entry_type || "")}`;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [recent, setRecent] = useState<MediaEntry[]>([]);
  const [recentLoaded, setRecentLoaded] = useState(false);
  const [featured, setFeatured] = useState<MediaEntry | null>(null);
  const [featuredLoaded, setFeaturedLoaded] = useState(false);
  const [greeting, setGreeting] = useState("Hello");
  const [displayName, setDisplayName] = useState("Collector");
  const [recentYear, setRecentYear] = useState(getCurrentYearString());
  const [onThisDay, setOnThisDay] = useState<MediaEntry[]>([]);
  const [onThisDayAwards, setOnThisDayAwards] = useState<Map<number, MediaAward[]>>(new Map());
  const [onThisDayLoaded, setOnThisDayLoaded] = useState(false);
  const [dashboardListAdultAllowed, setDashboardListAdultAllowed] = useState(isDashboardListAdultAllowed);
  const [isRerolling, setIsRerolling] = useState(false);
  const [spinKey, setSpinKey] = useState(0);

  // Track the current load operation to prevent stale updates
  const loadIdRef = useRef(0);
  // Fetch a (possibly fresh) featured entry. Guarded by loadIdRef so stale
  // async results never win.
  const loadFeatured = useCallback(async (excludeId?: number) => {
    const id = ++loadIdRef.current;
    const feat = await dashboardLogic.getFeaturedEntry(excludeId);
    if (loadIdRef.current !== id) return;
    setFeatured(feat);
    setFeaturedLoaded(true);
  }, []);

  const handleReroll = useCallback(async () => {
    if (isRerolling) return;
    if (!reduceMotion) setSpinKey((k) => k + 1);
    setIsRerolling(true);
    try {
      await loadFeatured(featured?.id);
    } catch (error) {
      console.error('Failed to shuffle the featured entry:', error);
    } finally {
      setIsRerolling(false);
    }
  }, [isRerolling, featured?.id, loadFeatured, reduceMotion]);

  useEffect(() => {
    // Time based greeting
    const hour = new Date().getHours();
    if (hour < 12) setGreeting("Good Morning");
    else if (hour < 18) setGreeting("Good Afternoon");
    else setGreeting("Good Evening");

    // Load custom display name
    setDisplayName(getDisplayName());

    void loadFeatured().catch((error) => {
      console.error('Failed to load featured entry:', error);
      setFeaturedLoaded(true);
    });

    // Refresh the featured entry when its adult filter changes in Settings.
    const handleFeaturedAdultChange = () => void loadFeatured();
    window.addEventListener(FEATURED_ADULT_VISIBILITY_CHANGED_EVENT, handleFeaturedAdultChange);

    return () => {
      // Invalidate any in-flight featured load.
      loadIdRef.current++;
      window.removeEventListener(FEATURED_ADULT_VISIBILITY_CHANGED_EVENT, handleFeaturedAdultChange);
    };
  }, [loadFeatured]);

  useEffect(() => {
    const handleDashboardListAdultChange = () => {
      // Clear previously loaded cards immediately while the new queries run.
      setRecent([]);
      setRecentLoaded(false);
      setOnThisDay([]);
      setOnThisDayAwards(new Map());
      setOnThisDayLoaded(false);
      setDashboardListAdultAllowed(isDashboardListAdultAllowed());
    };
    window.addEventListener(DASHBOARD_LIST_ADULT_VISIBILITY_CHANGED_EVENT, handleDashboardListAdultChange);
    return () => window.removeEventListener(DASHBOARD_LIST_ADULT_VISIBILITY_CHANGED_EVENT, handleDashboardListAdultChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const scope = mediaQueryKeys.scope();
    const listAdultScope = dashboardListAdultAllowed ? 'list-adult:on' : 'list-adult:off';

    void Promise.all([
      queryClient.fetchQuery({
        queryKey: [...mediaQueryKeys.dashboard, ...scope, listAdultScope, 'recent'],
        queryFn: () => dashboardLogic.getRecentEntries(),
      }),
      queryClient.fetchQuery({
        queryKey: [...mediaQueryKeys.navigationYears, ...scope],
        queryFn: () => getAvailableNavigationYears(),
      }),
    ]).then(([recentEntries, availableYears]) => {
      if (cancelled) return;
      const fallbackYear = availableYears[availableYears.length - 1] || getCurrentYearString();
      const recentWithYear = recentEntries.find(entry => entry.year_completed);
      setRecent(recentEntries);
      setRecentLoaded(true);
      setRecentYear(recentWithYear?.year_completed ? String(recentWithYear.year_completed) : fallbackYear);
    }).catch((error) => {
      console.error('Failed to load recent dashboard entries:', error);
      if (!cancelled) setRecentLoaded(true);
    });

    void queryClient.fetchQuery({
      queryKey: [...mediaQueryKeys.dashboard, ...scope, listAdultScope, 'on-this-day', getLocalTodayDate().slice(5)],
      queryFn: () => dashboardLogic.getOnThisDayEntries(),
    }).then((entries) => {
      if (cancelled) return;
      setOnThisDay(entries);
      setOnThisDayLoaded(true);
      // Award badges ride along in component state (same pattern as YearView's
      // awards map) so the cached entry list stays the single query.
      const mediaIds = entries.map((entry) => entry.id).filter((id): id is number => id !== undefined);
      if (mediaIds.length === 0) {
        setOnThisDayAwards(new Map());
        return;
      }
      void awardsLogic.getAwardsForMediaBatch(mediaIds)
        .then((awards) => {
          if (!cancelled) setOnThisDayAwards(awards);
        })
        .catch((error) => console.error('Failed to load On This Day awards:', error));
    }).catch((error) => {
      console.error('Failed to load On This Day entries:', error);
      if (!cancelled) setOnThisDayLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [dashboardListAdultAllowed]);

  const greetingWords = greeting.split(" ");
  const featuredLink = featured ? entryLink(featured) : null;
  // An empty library has nothing to feature: the greeting stands alone.
  const bare = featuredLoaded && !featured;

  return (
    <div className="home-page">
      {/* Marquee: the featured entry is the page's backdrop */}
      <section className={bare ? "home-marquee home-marquee--bare" : "home-marquee"} aria-label="Featured">
        {!bare && (
          <div className="home-marquee-art">
            <AnimatePresence initial={false}>
              {featured && (
                <motion.div
                  key={featured.id}
                  className="absolute inset-0"
                  initial={reduceMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.6, ease: "easeOut" }}
                >
                  <MarqueeArt entry={featured} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        <header className="home-marquee-greeting">
          <motion.h1
            className="home-greeting-title"
            variants={greetingContainerVariants}
            initial={reduceMotion ? false : "hidden"}
            animate="visible"
          >
            {greetingWords.map((word, index) => (
              <motion.span
                key={`${word}-${index}`}
                variants={greetingWordVariants}
                className={`inline-block${index < greetingWords.length - 1 ? " mr-1.5" : ""}`}
              >
                {word}{index === greetingWords.length - 1 ? "," : ""}
              </motion.span>
            ))}{" "}
            <motion.span className="inline-block text-primary" variants={greetingWordVariants}>
              {displayName}
            </motion.span>
          </motion.h1>
        </header>

        {featured && (
          <div className="home-marquee-feature">
            <div className="home-marquee-feature-text">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={featured.id}
                  initial={reduceMotion ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
                  transition={{ duration: reduceMotion ? 0 : 0.35, ease: "easeOut" }}
                >
                  <FeaturedDetails entry={featured} />
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {featuredLink && (
                <button
                  type="button"
                  className="home-marquee-open"
                  onClick={() => navigate(featuredLink)}
                >
                  Open in Year View
                  <ArrowRight size={15} strokeWidth={2.4} />
                </button>
              )}
              <button
                type="button"
                className="home-marquee-shuffle"
                onClick={handleReroll}
                disabled={isRerolling}
              >
                <motion.span
                  className="inline-flex"
                  animate={{ rotate: spinKey * 180 }}
                  transition={{ type: "spring", stiffness: 260, damping: 20 }}
                >
                  <Shuffle size={17} strokeWidth={2.2} />
                </motion.span>
                Shuffle
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Recent completions: a poster shelf riding up over the backdrop */}
      <section className="home-section home-shelf-section" aria-labelledby="home-recent-title">
        <div className="home-section-header">
          <h2 id="home-recent-title" className="home-section-title">Recent completions</h2>
          <Link to={`/year/${recentYear}`} className="home-section-link">
            View all in {recentYear}
            <ArrowRight size={14} strokeWidth={2.2} />
          </Link>
        </div>
        <div className="home-shelf-wrap">
          {!recentLoaded ? (
            <div className="home-shelf" aria-hidden>
              {Array.from({ length: SHELF_SIZE }, (_, i) => (
                <div key={i} className="home-skeleton aspect-[2/3] animate-pulse rounded-2xl" />
              ))}
            </div>
          ) : recent.length > 0 ? (
            <div className="home-shelf">
              {recent.slice(0, SHELF_SIZE).map((entry, i) => (
                <HomePosterCard
                  key={entry.id}
                  entry={entry}
                  to={entryLink(entry)}
                  index={i}
                  priority={i < 6 ? "high" : "auto"}
                />
              ))}
            </div>
          ) : (
            <div className="home-empty">No recent completions</div>
          )}
        </div>
      </section>

      {/* On this day: wide memory cards with the gap in years up front */}
      <section className="home-section home-otd-section" aria-labelledby="home-otd-title">
        <div className="home-section-header">
          <h2 id="home-otd-title" className="home-section-title">
            On this day <span className="home-section-title-muted">· {formatTodayDayMonth()}</span>
          </h2>
        </div>
        {!onThisDayLoaded ? (
          <div className="home-otd-grid" aria-hidden>
            <div className="home-skeleton h-[13.5rem] animate-pulse rounded-[18px]" />
            <div className="home-skeleton h-[13.5rem] animate-pulse rounded-[18px]" />
          </div>
        ) : onThisDay.length > 0 ? (
          <div className="home-otd-grid">
            {onThisDay.slice(0, ON_THIS_DAY_LIMIT).map((entry, i) => (
              <OnThisDayCard
                key={entry.id}
                entry={entry}
                to={entryLink(entry)}
                index={i}
                awards={entry.id !== undefined ? onThisDayAwards.get(entry.id) : undefined}
              />
            ))}
          </div>
        ) : (
          <div className="home-empty">
            <Hourglass size={18} />
            <span>Nothing completed on {formatTodayDayMonth()} in past years</span>
          </div>
        )}
      </section>
    </div>
  );
}
