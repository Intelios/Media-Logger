import { useCallback, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { MediaFilterPreset } from "../../../lib/media-config";
import type { FullStats, StatItem } from "../../../lib/stats-logic";
import { PLATE_EXPAND_TITLES, type PlateExpandTarget, type PlatePreferences } from "./plate-config";
import type { PlateComparison, PlateData, StatsRange } from "./plate-data";
import { PlateToolbar } from "./PlateToolbar";
import { PanelExpandOverlay } from "./PanelExpandOverlay";
import { DayHeatmap } from "./DayHeatmap";
import { ScoreTile } from "./ScoreTile";
import { CompletionsTile } from "./CompletionsTile";
import { ScoresTile } from "./ScoresTile";
import { CatalogueTile, GenresTile } from "./RankedTiles";
import { MultiLogTile } from "./MultiLogTile";
import { CataloguePanel, type CatalogueKind } from "./panels/CataloguePanel";
import { GenresPanel } from "./panels/GenresPanel";
import { MultiLogDaysPanel } from "./panels/MultiLogDaysPanel";
import { bucketKeyForRange, describeRange, rangeForBucket } from "./plate-timeline";

interface StatsPlateProps {
  activeYear: string;
  displayedYear: string;
  yearOptions: string[];
  onActiveYearChange: (year: string) => void;
  entryTypes: string[];
  typeCounts: Map<string, number>;
  selectedTypes: string[];
  onSelectedTypesChange: (types: string[]) => void;
  presets: MediaFilterPreset[];
  activePreset: string | null;
  onPresetClick: (presetKey: string) => void;

  preferences: PlatePreferences;
  onToggleCompare: () => void;
  onCompareYearChange: (year: string) => void;
  comparisonYearOptions: string[];

  plate: PlateData;
  comparison: PlateComparison | null;
  range: StatsRange | null;
  onRangeChange: (range: StatsRange | null) => void;

  onGenreClick: (genre: string) => void;
  onPerfectClick: () => void;
  onDateClick: (date: string) => void;
}

function toCatalogueItems(stats: FullStats): Record<CatalogueKind, StatItem[]> {
  return {
    platforms: stats.platforms,
    franchises: stats.franchises,
    series: stats.series,
    studios: stats.studios,
    authors: stats.authors,
    actresses: stats.actresses,
  };
}

/** "everything", "gaming", "anime", "3 types" — what the figures are an average of. */
function describeScope(selectedTypes: string[], entryTypes: string[], presets: MediaFilterPreset[], activePreset: string | null) {
  const preset = presets.find((candidate) => candidate.key === activePreset);
  if (preset) return preset.label.toLowerCase();
  if (selectedTypes.length >= entryTypes.length) return "everything";
  if (selectedTypes.length === 1) return selectedTypes[0];
  return `${selectedTypes.length} types`;
}

export function StatsPlate({
  activeYear,
  displayedYear,
  yearOptions,
  onActiveYearChange,
  entryTypes,
  typeCounts,
  selectedTypes,
  onSelectedTypesChange,
  presets,
  activePreset,
  onPresetClick,
  preferences,
  onToggleCompare,
  onCompareYearChange,
  comparisonYearOptions,
  plate,
  comparison,
  range,
  onRangeChange,
  onGenreClick,
  onPerfectClick,
  onDateClick,
}: StatsPlateProps) {
  const [expanded, setExpanded] = useState<PlateExpandTarget | null>(null);
  // One hovered month for the whole page: hovering it in either chart, a fact
  // or a multiple-log day lights it up everywhere it appears.
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const { stats, timeline, granularity } = plate;
  const selectedKey = bucketKeyForRange(range, granularity);
  const rangeLabel = range ? describeRange(range, granularity, displayedYear) : null;
  const scope = describeScope(selectedTypes, entryTypes, presets, activePreset);
  const scopeLabel = `${scope}, ${rangeLabel ?? (granularity === "year" ? "all time" : displayedYear)}`;
  const ratedCount = stats.ratings.reduce((sum, rating) => sum + rating.count, 0);

  const pickKey = useCallback(
    (key: string) => {
      onRangeChange(key === selectedKey ? null : rangeForBucket(key, granularity, displayedYear));
    },
    [displayedYear, granularity, onRangeChange, selectedKey]
  );
  const clearRange = useCallback(() => onRangeChange(null), [onRangeChange]);
  const expandCompletions = useCallback(() => setExpanded("completions"), []);
  const expandGenres = useCallback(() => setExpanded("genres"), []);
  const expandCatalogue = useCallback(() => setExpanded("catalogue"), []);
  const expandMultiLog = useCallback(() => setExpanded("multi-log-days"), []);
  const catalogueItems = useMemo(() => toCatalogueItems(stats), [stats]);

  // Mount-only reveal. StatsPlate mounts once the first row set has loaded, so
  // this fires on page entry — never keyed to the range or the filters, or the
  // whole page would re-animate on every click.
  const reveal = (order: number) =>
    prefersReducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 12, scale: 0.985 },
          animate: { opacity: 1, y: 0, scale: 1 },
          transition: { duration: 0.42, delay: order * 0.06, ease: [0.22, 1, 0.36, 1] as const },
        };

  const overlaySubtitle = rangeLabel ?? `${displayedYear} · full range`;

  return (
    <div className="relative flex h-full min-h-[680px] flex-col gap-3.5">
      <motion.div className="shrink-0" {...reveal(0)}>
        <PlateToolbar
          activeYear={activeYear}
          yearOptions={yearOptions}
          onActiveYearChange={onActiveYearChange}
          entryTypes={entryTypes}
          typeCounts={typeCounts}
          selectedTypes={selectedTypes}
          onSelectedTypesChange={onSelectedTypesChange}
          presets={presets}
          activePreset={activePreset}
          onPresetClick={onPresetClick}
          compareEnabled={preferences.compareEnabled}
          compareYear={preferences.compareYear}
          comparisonYearOptions={comparisonYearOptions}
          onToggleCompare={onToggleCompare}
          onCompareYearChange={onCompareYearChange}
        />
      </motion.div>

      {/* Sized by how often a stat matters: average score largest, then
          completions and multiple-log days, then the occasional lists. */}
      <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-2 gap-2.5">
        <motion.div className="col-span-8 min-h-0 min-w-0" {...reveal(1)}>
          <ScoreTile
            timeline={timeline}
            comparisonTimeline={comparison?.timeline ?? null}
            comparisonYear={comparison?.year ?? null}
            granularity={granularity}
            activeYear={displayedYear}
            average={ratedCount > 0 ? stats.average_score : null}
            ratedCount={ratedCount}
            comparisonAverage={comparison && comparison.stats.average_score > 0 ? comparison.stats.average_score : null}
            scopeLabel={scopeLabel}
            rangeLabel={rangeLabel}
            selectedKey={selectedKey}
            hoveredKey={hoveredKey}
            onHoverKey={setHoveredKey}
            onPickKey={pickKey}
            onClearRange={clearRange}
          />
        </motion.div>

        <motion.div className="col-span-4 min-h-0 min-w-0" {...reveal(2)}>
          <CompletionsTile
            timeline={timeline}
            comparisonTimeline={comparison?.timeline ?? null}
            comparisonYear={comparison?.year ?? null}
            granularity={granularity}
            activeYear={displayedYear}
            total={stats.total}
            comparisonTotal={comparison?.stats.total ?? null}
            replays={stats.rewatch_count}
            mediaTypeBreakdown={stats.mediaTypeBreakdown}
            selectedKey={selectedKey}
            hoveredKey={hoveredKey}
            onHoverKey={setHoveredKey}
            onPickKey={pickKey}
            onExpand={expandCompletions}
          />
        </motion.div>

        <div className="col-span-8 grid min-h-0 min-w-0 grid-cols-3 gap-2.5">
          <motion.div className="min-h-0 min-w-0" {...reveal(3)}>
            <ScoresTile
              ratings={stats.ratings}
              average={ratedCount > 0 ? stats.average_score : null}
              comparisonAverage={comparison && comparison.stats.average_score > 0 ? comparison.stats.average_score : null}
              perfectCount={stats.perfectTenCount}
              onPerfectClick={onPerfectClick}
            />
          </motion.div>
          <motion.div className="min-h-0 min-w-0" {...reveal(4)}>
            <GenresTile
              genres={stats.genres}
              genreCount={plate.genreCount}
              total={stats.total}
              onGenreClick={onGenreClick}
              onExpand={expandGenres}
            />
          </motion.div>
          <motion.div className="min-h-0 min-w-0" {...reveal(5)}>
            <CatalogueTile items={catalogueItems} total={stats.total} onExpand={expandCatalogue} />
          </motion.div>
        </div>

        <motion.div className="col-span-4 min-h-0 min-w-0" {...reveal(6)}>
          <MultiLogTile
            multiLogDays={stats.multiLogDays}
            rangedEntries={plate.rangedEntries}
            granularity={granularity}
            hoveredKey={hoveredKey}
            onHoverKey={setHoveredKey}
            onDateClick={onDateClick}
            onExpand={expandMultiLog}
          />
        </motion.div>
      </div>

      <PanelExpandOverlay
        isOpen={expanded !== null}
        title={expanded ? PLATE_EXPAND_TITLES[expanded] : ""}
        subtitle={overlaySubtitle}
        onClose={() => setExpanded(null)}
      >
        {expanded === "completions" ? (
          <section className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.035] p-4">
            <div>
              <h3 className="text-sm font-bold text-white">Completion heatmap</h3>
              <p className="text-[12px] text-gray-500">Every logged day. Click a day to open its entries.</p>
            </div>
            <DayHeatmap
              dailyCompletions={stats.dailyCompletions}
              activeYear={displayedYear}
              onDateClick={(date) => {
                setExpanded(null);
                onDateClick(date);
              }}
            />
          </section>
        ) : null}
        {expanded === "genres" ? (
          <div className="flex h-full min-h-[60vh] flex-col">
            <GenresPanel
              genres={stats.genres}
              comparisonGenres={null}
              genreCount={plate.genreCount}
              total={stats.total}
              variant="expanded"
              onGenreClick={(genre) => {
                setExpanded(null);
                onGenreClick(genre);
              }}
            />
          </div>
        ) : null}
        {expanded === "catalogue" ? (
          <div className="flex h-full min-h-[60vh] flex-col">
            <CataloguePanel items={catalogueItems} comparisonItems={null} total={stats.total} variant="expanded" />
          </div>
        ) : null}
        {expanded === "multi-log-days" ? (
          // Renders unbounded sections, so the overlay body scrolls it as one page.
          <div className="flex min-h-[60vh] flex-col">
            <MultiLogDaysPanel
              multiLogDays={stats.multiLogDays}
              rangedEntries={plate.rangedEntries}
              dailyCompletions={stats.dailyCompletions}
              activeYear={displayedYear}
              variant="expanded"
              onDateClick={(date) => {
                setExpanded(null);
                onDateClick(date);
              }}
            />
          </div>
        ) : null}
      </PanelExpandOverlay>
    </div>
  );
}
