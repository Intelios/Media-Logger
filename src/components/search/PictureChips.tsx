import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Layers, Monitor, RotateCcw, SlidersHorizontal, Star, User } from "lucide-react";
import type { SearchFacet, SearchFacets, SearchFilterOptions } from "../../lib/db";
import {
  getEntryTypeIcon,
  getTypeAccentHex,
  getVisibleEntryTypes,
  REPLAY_UMBRELLA_TERM,
} from "../../lib/media-config";
import { countSearchFilters, type SearchFilters, type SearchListField } from "../../lib/search/filters";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { cn } from "../../lib/utils_ui";
import { CoverImage } from "../CoverImage";
import { useHoverTooltip } from "../HoverTooltip";
import { MultiSelectFilter } from "../MultiSelectFilter";
import { ScoreRangeSlider, formatScoreRange } from "../ScoreRangeSlider";

/** How many of a group's values earn a chip; the rest stay in All filters. */
const CHIP_LIMITS: Record<SearchListField | "years", number> = {
  entryTypes: 12,
  platforms: 6,
  years: 6,
  franchises: 4,
  series: 4,
  authors: 4,
  directors: 3,
  actresses: 4,
};

const TYPE_PLURALS: Record<string, string> = {
  Movie: "Movies",
  Show: "Shows",
  Book: "Books",
  Album: "Albums",
  "K-Drama": "K-Dramas",
  Game: "Games",
  "Adult Visual Novel": "Visual Novels",
};

type ChipGroup = SearchListField | "years" | "replays";

interface Chip {
  group: ChipGroup;
  value: string;
  label: string;
  /** What the value is, for its tooltip ("Franchise"). */
  kind: string;
  image: string | null;
  icon: ReactNode;
  tint: string;
  on: boolean;
}

const GROUP_META: Record<Exclude<ChipGroup, "entryTypes" | "replays">, { kind: string; icon: ReactNode }> = {
  platforms: { kind: "Platform", icon: <Monitor size={15} /> },
  years: { kind: "Year completed", icon: <CalendarDays size={15} /> },
  franchises: { kind: "Franchise", icon: <Layers size={15} /> },
  series: { kind: "Series", icon: <Layers size={15} /> },
  authors: { kind: "Author", icon: <User size={15} /> },
  directors: { kind: "Director", icon: <User size={15} /> },
  actresses: { kind: "Actress", icon: <User size={15} /> },
};

const CHIP_ORDER: Exclude<ChipGroup, "entryTypes" | "replays" | "years">[] = [
  "franchises",
  "series",
  "authors",
  "directors",
  "actresses",
];

function typeIcon(type: string) {
  const Icon = getEntryTypeIcon(type);
  return <Icon size={15} />;
}

/**
 * The chips for a search: its own types, platforms, replays and years, then
 * the franchises, series and people it turns up, each with the cover of its
 * newest match. Values already chosen always keep a chip so they can be turned
 * off, even when the current text no longer finds them. A value every match
 * shares narrows nothing and gets no chip.
 */
function buildChips(facets: SearchFacets | undefined, filters: SearchFilters, visibleTypes: Set<string>): Chip[] {
  const chips: Chip[] = [];
  const total = facets?.total ?? 0;

  const addGroup = (
    group: SearchListField | "years",
    list: SearchFacet[],
    selected: string[],
    make: (facet: SearchFacet) => Omit<Chip, "group" | "value" | "image" | "on">,
    sortShown?: (a: SearchFacet, b: SearchFacet) => number,
  ) => {
    const chosen = new Set(selected);
    const offered = list
      .filter((facet) => chosen.has(facet.value) || facet.count < total)
      .slice(0, CHIP_LIMITS[group]);
    const shown = new Set(offered.map((facet) => facet.value));
    for (const value of selected) {
      if (!shown.has(value)) offered.push(list.find((facet) => facet.value === value) ?? { value, count: 0, image: null });
    }
    if (sortShown) offered.sort(sortShown);
    for (const facet of offered) {
      chips.push({ group, value: facet.value, image: facet.image, on: chosen.has(facet.value), ...make(facet) });
    }
  };

  addGroup(
    "entryTypes",
    (facets?.entryTypes ?? []).filter((facet) => visibleTypes.has(facet.value)),
    filters.entryTypes,
    (facet) => ({
      label: facet.count === 1 ? facet.value : TYPE_PLURALS[facet.value] ?? facet.value,
      kind: "Type",
      icon: typeIcon(facet.value),
      tint: getTypeAccentHex(facet.value),
    }),
  );
  addGroup("platforms", facets?.platforms ?? [], filters.platforms, (facet) => ({
    label: facet.value,
    kind: GROUP_META.platforms.kind,
    icon: GROUP_META.platforms.icon,
    tint: "#a1a1a6",
  }));

  const replays = facets?.replays;
  if (filters.replaysOnly || (replays && replays.count < total)) {
    chips.push({
      group: "replays",
      value: "replays",
      label: REPLAY_UMBRELLA_TERM.plural,
      kind: "Logged again",
      image: replays?.image ?? null,
      icon: <RotateCcw size={15} />,
      tint: "#fbbf24",
      on: filters.replaysOnly,
    });
  }

  addGroup(
    "years",
    // The years with the most matches earn chips, shown newest first.
    [...(facets?.years ?? [])].sort((a, b) => b.count - a.count || Number(b.value) - Number(a.value)),
    filters.years.map(String),
    (facet) => ({ label: facet.value, kind: GROUP_META.years.kind, icon: GROUP_META.years.icon, tint: "#a1a1a6" }),
    (a, b) => Number(b.value) - Number(a.value),
  );

  for (const group of CHIP_ORDER) {
    addGroup(group, facets?.[group] ?? [], filters[group], (facet) => ({
      label: facet.value,
      kind: GROUP_META[group].kind,
      icon: GROUP_META[group].icon,
      tint: "#a1a1a6",
    }));
  }
  return chips;
}

interface PictureChipsProps {
  facets: SearchFacets | undefined;
  filters: SearchFilters;
  /** The rating the results reflect, so the chip's label never shifts mid-drag. */
  settledFilters: SearchFilters;
  filterOptions: SearchFilterOptions;
  onToggle: (group: ChipGroup, value: string) => void;
  onChange: (update: (current: SearchFilters) => SearchFilters) => void;
  onClearAll: () => void;
}

/**
 * The row under the search field: picture chips that narrow the wall, then
 * Rating and All filters pinned at the end. The chips scroll sideways; a
 * vertical wheel over them scrolls them too, so a mouse can reach the last.
 */
export function PictureChips({
  facets,
  filters,
  settledFilters,
  filterOptions,
  onToggle,
  onChange,
  onClearAll,
}: PictureChipsProps) {
  const { bindTooltip } = useHoverTooltip();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const visibleTypes = useMemo(() => new Set(getVisibleEntryTypes()), []);
  const chips = useMemo(() => buildChips(facets, filters, visibleTypes), [facets, filters, visibleTypes]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => {
      const max = scroller.scrollWidth - scroller.clientWidth;
      setEdges((current) => {
        const next = { start: scroller.scrollLeft > 2, end: scroller.scrollLeft < max - 2 };
        return current.start === next.start && current.end === next.end ? current : next;
      });
    };
    const handleWheel = (event: WheelEvent) => {
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    scroller.addEventListener("wheel", handleWheel, { passive: false });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      scroller.removeEventListener("wheel", handleWheel);
      observer.disconnect();
    };
  }, [chips.length]);

  return (
    <div className="sr-chips-row">
      <div
        ref={scrollerRef}
        role="group"
        aria-label="Narrow the results"
        className={cn("sr-chips", edges.start && "fade-start", edges.end && "fade-end")}
      >
        {chips.map((chip) => (
          <button
            key={`${chip.group}:${chip.value}`}
            type="button"
            aria-pressed={chip.on}
            onClick={() => onToggle(chip.group, chip.value)}
            className={cn("sr-chip", chip.on && "is-on")}
            {...(chip.kind !== "Type" ? bindTooltip(chip.kind, { variant: "label" }) : {})}
          >
            <span className="sr-chip-pic" style={{ color: chip.tint }}>
              {chip.image ? (
                <CoverImage
                  path={chip.image}
                  variant="small"
                  sizes="32px"
                  alt=""
                  showSkeleton={false}
                  containerClassName="absolute inset-0"
                  imageClassName="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                chip.icon
              )}
            </span>
            {chip.label}
          </button>
        ))}
      </div>
      <div className="sr-tools">
        <RatingTool filters={filters} settledFilters={settledFilters} onChange={onChange} />
        <AllFiltersTool
          filters={filters}
          filterOptions={filterOptions}
          onChange={onChange}
          onClearAll={onClearAll}
        />
      </div>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  }, [open]);
  return { open, setOpen, ref };
}

function RatingTool({
  filters,
  settledFilters,
  onChange,
}: Pick<PictureChipsProps, "filters" | "settledFilters" | "onChange">) {
  const { open, setOpen, ref } = usePopover();
  const range = settledFilters.scoreRange;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={cn("sr-tool", (range || open) && "is-on")}
      >
        <Star size={15} />
        {range ? formatScoreRange(range) : "Rating"}
      </button>
      {open && (
        <div role="dialog" aria-label="Rating" className="sr-pop w-[320px]">
          <div className="flex items-center justify-between">
            <span className="sr-pop-title">Rating</span>
            {filters.scoreRange && (
              <button
                type="button"
                onClick={() => onChange((current) => ({ ...current, scoreRange: null }))}
                className="sr-pop-link"
              >
                <RotateCcw size={11} />
                Any rating
              </button>
            )}
          </div>
          <ScoreRangeSlider
            value={filters.scoreRange ?? { min: 0, max: 10 }}
            onChange={(next) => onChange((current) => ({ ...current, scoreRange: next }))}
            className="mt-3"
          />
          <p className="mt-1 text-xs text-[#8e8e93]">
            Only scored entries in this range; unscored entries are left out.
          </p>
        </div>
      )}
    </div>
  );
}

const ALL_FILTER_FIELDS: { field: Exclude<SearchListField, "entryTypes">; label: string }[] = [
  { field: "platforms", label: "Platform" },
  { field: "franchises", label: "Franchise" },
  { field: "series", label: "Series" },
  { field: "authors", label: "Author" },
  { field: "directors", label: "Director" },
  { field: "actresses", label: "Actress" },
];

function AllFiltersTool({
  filters,
  filterOptions,
  onChange,
  onClearAll,
}: Pick<PictureChipsProps, "filters" | "filterOptions" | "onChange" | "onClearAll">) {
  const { open, setOpen, ref } = usePopover();
  const count = countSearchFilters(filters);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={cn("sr-tool", (count > 0 || open) && "is-on")}
      >
        <SlidersHorizontal size={15} />
        All filters
        {count > 0 && <span className="sr-tool-count">{count}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="All filters" className="sr-pop w-[440px]">
          <div className="flex items-center justify-between">
            <span className="sr-pop-title">All filters</span>
            {count > 0 && (
              <button type="button" onClick={onClearAll} className="sr-pop-link">
                <RotateCcw size={11} />
                Clear all
              </button>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <MultiSelectFilter
              options={getVisibleEntryTypes()}
              selected={filters.entryTypes}
              onChange={(value) => onChange((current) => ({ ...current, entryTypes: value }))}
              label="Type"
            />
            {ALL_FILTER_FIELDS.filter(({ field }) => filterOptions[field].length > 0).map(({ field, label }) => (
              <MultiSelectFilter
                key={field}
                options={filterOptions[field]}
                selected={filters[field]}
                onChange={(value) => onChange((current) => ({ ...current, [field]: value }))}
                label={label}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export type { ChipGroup };
