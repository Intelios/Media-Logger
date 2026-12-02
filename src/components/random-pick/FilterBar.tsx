import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, RotateCcw, Search as SearchIcon, X } from "lucide-react";
import type { RandomPickFilterOptions, RandomPickFilters } from "../../lib/db";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { clearChipField, cycleChip, type ChipField } from "../../lib/random-pick/filters";
import { useEscapeToClose } from "../../lib/useEscapeToClose";
import { cn } from "../../lib/utils_ui";
import { ScoreRangeSlider, formatScoreRange } from "../ScoreRangeSlider";
import { TriStateChips } from "./TriStateChips";

type FiltersUpdater = (update: (current: RandomPickFilters) => RandomPickFilters) => void;

type SegmentId =
  | "type"
  | "rating"
  | "year"
  | "replay"
  | "local"
  | "duplicates"
  | "genre"
  | "platform"
  | "franchise"
  | "series"
  | "people";

interface Segment {
  id: SegmentId;
  label: string;
  value: string;
  set: boolean;
  /** Share of the bar's width. */
  flex: number;
  dot?: string;
}

const PEOPLE_FIELDS = [
  { key: "actresses", label: "Actress" },
  { key: "directors", label: "Director" },
  { key: "authors", label: "Author" },
] as const;

/** "Action", "Action +2", "Not RPG", "2 in · 1 out". */
function chipSummary(include: string[], exclude: string[]): string {
  if (include.length === 0 && exclude.length === 0) return "Any";
  if (exclude.length === 0) return include.length === 1 ? include[0] : `${include[0]} +${include.length - 1}`;
  if (include.length === 0) return exclude.length === 1 ? `Not ${exclude[0]}` : `Not ${exclude[0]} +${exclude.length - 1}`;
  return `${include.length} in · ${exclude.length} out`;
}

function yearSummary(filters: RandomPickFilters): string {
  if (filters.yearMode === "exact" && filters.yearExact != null) return String(filters.yearExact);
  if (filters.yearMode === "range") {
    const { yearFrom: from, yearTo: to } = filters;
    if (from != null && to != null) return from === to ? String(from) : `${from} – ${to}`;
    if (from != null) return `From ${from}`;
    if (to != null) return `Up to ${to}`;
  }
  return "Any";
}

const TRI_LABEL = { any: "Any", yes: "Yes", no: "No" } as const;
const REPLAY_LABEL = { any: "Any", never: "Never", has: "Has" } as const;

function buildSegments(filters: RandomPickFilters): Segment[] {
  const people = PEOPLE_FIELDS.flatMap(({ key }) => filters[key]);
  const segments: Segment[] = [
    {
      id: "type",
      label: "Type",
      value: chipSummary(filters.entryTypes, filters.excludedEntryTypes),
      set: filters.entryTypes.length + filters.excludedEntryTypes.length > 0,
      flex: 1.1,
      dot: filters.entryTypes.length === 1 && filters.excludedEntryTypes.length === 0
        ? getTypeAccentHex(filters.entryTypes[0])
        : undefined,
    },
    {
      id: "rating",
      label: "Rating",
      value: filters.scoreRange ? formatScoreRange(filters.scoreRange) : "Any",
      set: filters.scoreRange !== null,
      flex: 1,
    },
    { id: "year", label: "Year Completed", value: yearSummary(filters), set: yearSummary(filters) !== "Any", flex: 1.25 },
    { id: "replay", label: "Replay", value: REPLAY_LABEL[filters.rewatchStatus], set: filters.rewatchStatus !== "any", flex: 0.9 },
    { id: "local", label: "Local Copy", value: TRI_LABEL[filters.localCopy], set: filters.localCopy !== "any", flex: 1 },
    { id: "duplicates", label: "Duplicates", value: TRI_LABEL[filters.duplicates], set: filters.duplicates !== "any", flex: 1 },
    {
      id: "genre",
      label: "Genre",
      value: chipSummary(filters.genres, filters.excludedGenres),
      set: filters.genres.length + filters.excludedGenres.length > 0,
      flex: 0.9,
    },
    {
      id: "platform",
      label: "Platform",
      value: chipSummary(filters.platforms, filters.excludedPlatforms),
      set: filters.platforms.length + filters.excludedPlatforms.length > 0,
      flex: 0.95,
    },
    {
      id: "franchise",
      label: "Franchise",
      value: chipSummary(filters.franchises, filters.excludedFranchises),
      set: filters.franchises.length + filters.excludedFranchises.length > 0,
      flex: 1,
    },
    {
      id: "series",
      label: "Series",
      value: chipSummary(filters.series, filters.excludedSeries),
      set: filters.series.length + filters.excludedSeries.length > 0,
      flex: 0.9,
    },
  ];
  if (people.length > 0) {
    segments.push({
      id: "people",
      label: "From Search",
      value: people.length === 1 ? people[0] : `${people.length} people`,
      set: true,
      flex: 1,
    });
  }
  return segments;
}

interface FilterBarProps {
  filters: RandomPickFilters;
  filterOptions: RandomPickFilterOptions | null;
  onChange: FiltersUpdater;
  dimmed: boolean;
}

/**
 * Every Random Pick filter in one bar: each segment reads label over value and
 * opens its own editor underneath. The editors are the ones the old console
 * used (tri-state chips, the score range, pill toggles), so nothing a filter
 * could do before is lost.
 */
export function FilterBar({ filters, filterOptions, onChange, dimmed }: FilterBarProps) {
  const [openId, setOpenId] = useState<SegmentId | null>(null);
  const [popLeft, setPopLeft] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const segmentRefs = useRef(new Map<SegmentId, HTMLButtonElement>());
  const segments = buildSegments(filters);

  useEscapeToClose(openId !== null, () => setOpenId(null));

  useEffect(() => {
    if (!openId) return;
    const handlePointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpenId(null);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  }, [openId]);

  // Anchor the editor under its segment, kept inside the bar's width.
  useLayoutEffect(() => {
    if (!openId) return;
    const segment = segmentRefs.current.get(openId);
    const root = rootRef.current;
    const pop = popRef.current;
    if (!segment || !root || !pop) return;
    const max = root.clientWidth - pop.offsetWidth;
    setPopLeft(Math.max(0, Math.min(segment.offsetLeft, max)));
  }, [openId]);

  // A segment that disappears (From Search emptied) takes its editor with it.
  useEffect(() => {
    if (openId && !segments.some((segment) => segment.id === openId)) setOpenId(null);
  }, [openId, segments]);

  return (
    <div ref={rootRef} className={cn("rp-bar-wrap", dimmed && "is-dimmed")}>
      <div role="group" aria-label="Filters" className="rp-bar">
        {segments.map((segment) => (
          <button
            key={segment.id}
            ref={(element) => {
              if (element) segmentRefs.current.set(segment.id, element);
              else segmentRefs.current.delete(segment.id);
            }}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={openId === segment.id}
            onClick={() => setOpenId((current) => (current === segment.id ? null : segment.id))}
            className={cn("rp-seg", openId === segment.id && "is-open")}
            style={{ flex: segment.flex }}
          >
            <span className="rp-seg-label">{segment.label}</span>
            <span className={cn("rp-seg-value", segment.set && "is-set")}>
              {segment.dot && <span className="rp-seg-dot" style={{ background: segment.dot }} />}
              <span className="truncate">{segment.value}</span>
            </span>
          </button>
        ))}
      </div>
      {openId && (
        <div
          ref={popRef}
          role="dialog"
          aria-label={segments.find((segment) => segment.id === openId)?.label}
          className="rp-pop"
          style={{ left: popLeft }}
        >
          <SegmentEditor id={openId} filters={filters} filterOptions={filterOptions} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function SegmentEditor({
  id,
  filters,
  filterOptions,
  onChange,
}: {
  id: SegmentId;
  filters: RandomPickFilters;
  filterOptions: RandomPickFilterOptions | null;
  onChange: FiltersUpdater;
}) {
  const update = <K extends keyof RandomPickFilters>(key: K, value: RandomPickFilters[K]) =>
    onChange((current) => ({ ...current, [key]: value }));
  const cycle = (field: ChipField) => (value: string) => onChange((current) => cycleChip(current, field, value));
  const clear = (field: ChipField) => () => onChange((current) => clearChipField(current, field));

  if (!filterOptions && ["type", "genre", "platform", "franchise", "series", "year"].includes(id)) {
    return <div className="h-16 w-64 animate-pulse rounded-xl bg-white/5" />;
  }
  const options = filterOptions as RandomPickFilterOptions;

  switch (id) {
    case "type":
      return (
        <ChipEditor
          title="Type"
          options={options.entryTypes}
          include={filters.entryTypes}
          exclude={filters.excludedEntryTypes}
          onCycle={cycle("entryTypes")}
          onClear={clear("entryTypes")}
          renderIcon={(type) => {
            const Icon = getEntryTypeIcon(type);
            return <Icon size={12} className="opacity-70" />;
          }}
        />
      );
    case "genre":
      return (
        <ChipEditor title="Genre" options={options.genres} include={filters.genres} exclude={filters.excludedGenres} onCycle={cycle("genres")} onClear={clear("genres")} />
      );
    case "platform":
      return (
        <ChipEditor title="Platform" options={options.platforms} include={filters.platforms} exclude={filters.excludedPlatforms} onCycle={cycle("platforms")} onClear={clear("platforms")} />
      );
    case "franchise":
      return (
        <ChipEditor title="Franchise" options={options.franchises} include={filters.franchises} exclude={filters.excludedFranchises} onCycle={cycle("franchises")} onClear={clear("franchises")} />
      );
    case "series":
      return (
        <ChipEditor title="Series" options={options.series} include={filters.series} exclude={filters.excludedSeries} onCycle={cycle("series")} onClear={clear("series")} />
      );
    case "rating":
      return (
        <div className="w-[320px]">
          <EditorHead
            title="Rating"
            onReset={filters.scoreRange ? () => update("scoreRange", null) : undefined}
            resetLabel="Any rating"
          />
          <ScoreRangeSlider
            value={filters.scoreRange ?? { min: 0, max: 10 }}
            onChange={(range) => update("scoreRange", range)}
            className="mt-3"
          />
          <p className="mt-1 text-xs text-[#8e8e93]">
            {filters.scoreRange
              ? "Only scored entries in this range are included."
              : "Any score, including unscored entries."}
          </p>
        </div>
      );
    case "year": {
      const yearOptions = options.years.map((year) => ({ value: String(year), label: String(year) }));
      return (
        <div className="w-[300px] space-y-3">
          <EditorHead title="Year Completed" />
          <PillToggle
            ariaLabel="Year mode"
            value={filters.yearMode}
            onChange={(value) => update("yearMode", value as RandomPickFilters["yearMode"])}
            options={[
              { value: "any", label: "Any" },
              { value: "exact", label: "Exact" },
              { value: "range", label: "Range" },
            ]}
          />
          {filters.yearMode === "exact" && (
            <CustomSelect
              ariaLabel="Year"
              value={filters.yearExact != null ? String(filters.yearExact) : ""}
              onChange={(value) => update("yearExact", value ? parseInt(value, 10) : null)}
              options={yearOptions}
              placeholder="Select year"
            />
          )}
          {filters.yearMode === "range" && (
            <div className="flex items-center gap-2">
              <CustomSelect
                ariaLabel="From year"
                value={filters.yearFrom != null ? String(filters.yearFrom) : ""}
                onChange={(value) => update("yearFrom", value ? parseInt(value, 10) : null)}
                options={[...yearOptions].reverse()}
                placeholder="From"
              />
              <span className="text-xs text-[#8e8e93]">to</span>
              <CustomSelect
                ariaLabel="To year"
                value={filters.yearTo != null ? String(filters.yearTo) : ""}
                onChange={(value) => update("yearTo", value ? parseInt(value, 10) : null)}
                options={yearOptions}
                placeholder="To"
              />
            </div>
          )}
        </div>
      );
    }
    case "replay":
      return (
        <ToggleEditor
          title="Replay"
          ariaLabel="Replay status"
          value={filters.rewatchStatus}
          onChange={(value) => update("rewatchStatus", value as RandomPickFilters["rewatchStatus"])}
          options={[
            { value: "any", label: "Any" },
            { value: "never", label: "Never" },
            { value: "has", label: "Has" },
          ]}
        />
      );
    case "local":
      return (
        <ToggleEditor
          title="Local Copy"
          ariaLabel="Local copy"
          value={filters.localCopy}
          onChange={(value) => update("localCopy", value as RandomPickFilters["localCopy"])}
          options={[
            { value: "any", label: "Any" },
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
        />
      );
    case "duplicates":
      return (
        <ToggleEditor
          title="Duplicates"
          ariaLabel="Duplicates filter"
          value={filters.duplicates}
          onChange={(value) => update("duplicates", value as RandomPickFilters["duplicates"])}
          options={[
            { value: "any", label: "Any" },
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
        />
      );
    case "people":
      return (
        <div className="w-[320px]">
          <EditorHead title="From Search" />
          <div className="mt-3 flex flex-wrap gap-1.5">
            {PEOPLE_FIELDS.flatMap(({ key, label }) =>
              filters[key].map((value) => (
                <span key={`${key}:${value}`} className="rp-person">
                  <span className="text-[#8e8e93]">{label}</span>
                  <span>{value}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChange((current) => ({ ...current, [key]: current[key].filter((item) => item !== value) }))
                    }
                    className="rounded-full p-0.5 text-[#8e8e93] hover:bg-white/10 hover:text-white"
                    aria-label={`Remove ${label} ${value}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              )),
            )}
          </div>
        </div>
      );
  }
}

function EditorHead({ title, onReset, resetLabel = "Clear" }: { title: string; onReset?: () => void; resetLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="rp-pop-title">{title}</span>
      {onReset && (
        <button type="button" onClick={onReset} className="rp-pop-link">
          <RotateCcw size={11} />
          {resetLabel}
        </button>
      )}
    </div>
  );
}

/** Lists longer than this get a filter field above the chips. */
const FINDABLE_AT = 24;

function ChipEditor({
  title,
  options,
  include,
  exclude,
  onCycle,
  onClear,
  renderIcon,
}: {
  title: string;
  options: string[];
  include: string[];
  exclude: string[];
  onCycle: (value: string) => void;
  onClear: () => void;
  renderIcon?: (value: string) => ReactNode;
}) {
  const [find, setFind] = useState("");
  const shown = useMemo(() => {
    const needle = find.trim().toLowerCase();
    return needle ? options.filter((option) => option.toLowerCase().includes(needle)) : options;
  }, [find, options]);
  return (
    <div className="w-[420px]">
      <EditorHead title={title} onReset={include.length + exclude.length > 0 ? onClear : undefined} />
      <p className="mt-1 text-[11.5px] text-[#8e8e93]">Click to include, again to exclude.</p>
      {options.length > FINDABLE_AT && (
        <label className="rp-find">
          <SearchIcon size={13} className="text-[#8e8e93]" aria-hidden="true" />
          <span className="sr-only">Find a {title.toLowerCase()}</span>
          <input
            value={find}
            onChange={(event) => setFind(event.target.value)}
            placeholder={`Find a ${title.toLowerCase()}`}
            spellCheck={false}
            autoFocus
          />
        </label>
      )}
      <div className="custom-scrollbar mt-3 max-h-[260px] overflow-y-auto pr-1">
        <TriStateChips
          options={shown}
          include={include}
          exclude={exclude}
          onCycle={onCycle}
          renderIcon={renderIcon}
          emptyHint={find ? "Nothing matches" : `No ${title.toLowerCase()} in your library`}
        />
      </div>
    </div>
  );
}

function ToggleEditor({
  title,
  ariaLabel,
  value,
  onChange,
  options,
}: {
  title: string;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="w-[240px] space-y-3">
      <EditorHead title={title} />
      <PillToggle ariaLabel={ariaLabel} value={value} onChange={onChange} options={options} />
    </div>
  );
}

function PillToggle({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  ariaLabel?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="inline-flex gap-1 rounded-xl bg-white/5 p-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={cn(
              "rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
              active ? "bg-white/15 text-white" : "text-[#a1a1a6] hover:text-white",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function CustomSelect({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  ariaLabel?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (!isOpen) return;
    const handlePointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    return () => document.removeEventListener("mousedown", handlePointer);
  }, [isOpen]);

  const selected = options.find((option) => option.value === value);

  return (
    <div className="relative flex-1" ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        className={cn(
          "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold transition-colors",
          value ? "bg-white/10 text-white" : "bg-white/5 text-[#a1a1a6] hover:bg-white/[0.08]",
        )}
      >
        <span className="flex-1 truncate text-left">{selected?.label || placeholder}</span>
        <ChevronDown size={14} className={cn("shrink-0 transition-transform", isOpen && "rotate-180")} />
      </button>
      {isOpen && (
        <div className="rp-select-list">
          <div role="listbox" className="custom-scrollbar max-h-48 space-y-0.5 overflow-y-auto">
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={option.value === value}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-[13px] transition-colors",
                  option.value === value ? "bg-white/10 font-semibold text-white" : "text-[#d1d1d6] hover:bg-white/5",
                )}
              >
                <span>{option.label}</span>
                {option.value === value && <Check size={13} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
