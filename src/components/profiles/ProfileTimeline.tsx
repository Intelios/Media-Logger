import { useMemo } from 'react';
import { RotateCcw, Trophy } from 'lucide-react';
import type { MediaEntry } from '../../lib/db';
import { formatDate } from '../../lib/dates';
import { getRatingHex, getReplayTerm, getTypeAccentClass, parseGenres } from '../../lib/media-config';
import { cn } from '../../lib/utils_ui';
import { CoverImage } from '../CoverImage';
import { useHoverTooltip } from '../HoverTooltip';
import type { MediaAward } from '../MediaCard';
import { VirtualizedCardGrid } from '../VirtualizedCardGrid';
import { ScoreArc, riseStyle } from './profile-motion';

// The profile's entries as one vertical list, grouped under their year. Each
// row hangs off a rail whose node takes the entry's score colour. Year headers
// are rows of their own so one virtualizer covers the whole history.

type TimelineRow =
  | { kind: 'year'; year: string; first: boolean }
  | { kind: 'entry'; entry: MediaEntry; firstInYear: boolean; lastInYear: boolean };

const SINGLE_COLUMN = { base: 1 } as const;
const ROW_GAP = 10;
const TOOLTIP = { width: 'content', className: 'rounded-lg px-3 py-1.5 whitespace-nowrap' } as const;

const yearOf = (entry: MediaEntry) => entry.completion_date?.slice(0, 4) || 'Undated';
const getRowKey = (row: TimelineRow) => (row.kind === 'year' ? `year:${row.year}` : `entry:${row.entry.id}`);
/** The first screen of rows rises in one after another; rows scrolled to later just rise. */
const enterDelay = (index: number) => (index < 12 ? index * 35 : 0);

function TimelineEntry({
  row,
  index,
  awards,
  latest,
  onOpen,
}: {
  row: Extract<TimelineRow, { kind: 'entry' }>;
  index: number;
  awards: MediaAward[] | undefined;
  latest: boolean;
  onOpen: (entry: MediaEntry) => void;
}) {
  const { bindTooltip } = useHoverTooltip();
  const { entry } = row;
  const score = entry.review_score;
  const scored = score != null;
  const genres = parseGenres(entry.genre).join(' · ');
  const award = awards?.[0];
  const extraAwards = (awards?.length ?? 0) - 1;

  return (
    <div className="profile-rise relative pl-11" style={riseStyle(enterDelay(index))}>
      <span
        aria-hidden
        className="profile-tl-rail"
        style={{ top: row.firstInYear ? '50%' : -ROW_GAP / 2, bottom: row.lastInYear ? '50%' : -ROW_GAP / 2 }}
      />
      <span aria-hidden className="profile-tl-node" style={{ backgroundColor: scored ? getRatingHex(score) : '#636366' }} />
      <button type="button" onClick={() => onOpen(entry)} className="profile-tl-row">
        <CoverImage
          path={entry.image_url}
          variant="small"
          alt=""
          containerClassName="h-[72px] w-32 shrink-0 overflow-hidden rounded-[10px] bg-white/5"
          imageClassName="h-full w-full object-cover"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-left">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-base font-bold text-white">{entry.name}</span>
            {entry.is_rewatch === 1 && (
              <span
                role="img"
                aria-label={getReplayTerm(entry.entry_type).label}
                {...bindTooltip(<span>{getReplayTerm(entry.entry_type).label}</span>, TOOLTIP)}
                className="shrink-0 text-amber-400"
              >
                <RotateCcw size={15} />
              </span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap text-[12.5px] text-gray-400">
            <span className={cn('shrink-0 text-[10.5px] font-bold uppercase tracking-[0.09em]', getTypeAccentClass(entry.entry_type))}>
              {entry.entry_type}
            </span>
            {genres && <span className="truncate">{genres}</span>}
            {award && (
              <span className="profile-tl-award">
                <Trophy size={12} className="shrink-0" />
                <span className="truncate">{award.categoryName}</span>
                {extraAwards > 0 && <span className="opacity-75">+{extraAwards}</span>}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {latest && <span className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-primary">Latest</span>}
          <span className="whitespace-nowrap text-[13px] font-medium text-gray-300">{formatDate(entry.completion_date) || 'No date'}</span>
        </div>
        {scored ? (
          <ScoreArc score={score} size={38} delay={enterDelay(index) + 120} className="rounded-full">
            <span role="img" aria-label={`Score ${score} out of 10`} className="absolute inset-[3px] flex items-center justify-center rounded-full bg-[#1a1a1c] text-sm font-extrabold tabular-nums text-white">
              {Math.round(score)}
            </span>
          </ScoreArc>
        ) : (
          <div role="img" aria-label="Not scored" className="h-[38px] w-[38px] shrink-0 rounded-full bg-white/[0.12] p-[3px]">
            <div className="flex h-full w-full items-center justify-center rounded-full bg-[#1a1a1c] text-sm font-extrabold text-gray-500">–</div>
          </div>
        )}
      </button>
    </div>
  );
}

export function ProfileTimeline({
  entries,
  awardsMap,
  latestId,
  ariaLabel,
  onOpen,
}: {
  /** Already in display order. */
  entries: MediaEntry[];
  awardsMap: Map<number, MediaAward[]>;
  /** The most recently logged entry, marked Latest. */
  latestId: number | null;
  ariaLabel: string;
  onOpen: (entry: MediaEntry) => void;
}) {
  const rows = useMemo<TimelineRow[]>(() => {
    const result: TimelineRow[] = [];
    entries.forEach((entry, index) => {
      const year = yearOf(entry);
      const firstInYear = index === 0 || yearOf(entries[index - 1]) !== year;
      const lastInYear = index === entries.length - 1 || yearOf(entries[index + 1]) !== year;
      if (firstInYear) result.push({ kind: 'year', year, first: result.length === 0 });
      result.push({ kind: 'entry', entry, firstInYear, lastInYear });
    });
    return result;
  }, [entries]);

  return (
    <VirtualizedCardGrid
      items={rows}
      getItemKey={getRowKey}
      columns={SINGLE_COLUMN}
      gap={ROW_GAP}
      estimatedRowHeight={88}
      ariaLabel={ariaLabel}
      renderItem={(row, index) =>
        row.kind === 'year' ? (
          <h3 className={cn('profile-tl-year profile-rise', !row.first && 'pt-5')} style={riseStyle(enterDelay(index))}>
            {row.year}
            <span aria-hidden className="profile-tl-year-rule" />
          </h3>
        ) : (
          <TimelineEntry row={row} index={index} awards={awardsMap.get(row.entry.id)} latest={row.entry.id === latestId} onOpen={onOpen} />
        )
      }
    />
  );
}
