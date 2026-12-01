import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Camera, ChevronDown, ChevronLeft, MoreHorizontal, Trophy } from 'lucide-react';
import { useCoverPalette } from '../../lib/cover-palette';
import type { MediaEntry } from '../../lib/db';
import { formatDate } from '../../lib/dates';
import type { ProfileSummary } from '../../lib/profiles-logic';
import { cn } from '../../lib/utils_ui';
import { CoverImage } from '../CoverImage';
import { useHoverTooltip } from '../HoverTooltip';
import { ProfileAvgSpotlight } from './ProfileAvgSpotlight';
import { ProfileMenu, useMenuAnchor, type ProfileMenuItem } from './ProfileCards';
import { getTypeConfig } from './profile-config';
import { profilePhotoStyle, type ProfileArt } from './profile-art';
import { CountUp, ScoreArc, riseStyle } from './profile-motion';
import type { ProfileAwardYearGroup } from './useProfilesPageData';

export type ProfileAwardItem = ProfileAwardYearGroup['awards'][number];

/** Tiles in the cover wall: four rows of six, enough to fill the stage when tilted. */
const WALL_TILES = 24;
/** Past this many awards the last pill becomes "+N more". */
const MAX_AWARD_PILLS = 5;
const TOOLTIP = { width: 'content', className: 'rounded-lg px-3 py-1.5 whitespace-nowrap' } as const;
const UNFOLD_EASE = [0.16, 1, 0.3, 1] as const;

// ── Emblem ───────────────────────────────────────────────────────────────────

/**
 * The profile's own image at the head of its page (and, small, in the pinned
 * bar). A colourful logo floats free in the stage light; a dark logo keeps its
 * light plate; square art and photos sit in a rounded tile.
 */
export function ProfileEmblem({
  profile,
  art,
  size,
}: {
  profile: ProfileSummary;
  art: ProfileArt;
  size: 'stage' | 'bar';
}) {
  const typeConfig = getTypeConfig(profile.type);
  const stage = size === 'stage';
  const tile = stage ? 'h-32 w-32 rounded-[34px]' : 'h-[34px] w-[34px] rounded-[10px]';
  const variant = stage ? 'card' : 'small';

  if (art.mode === 'logo' && !art.lightPlate) {
    return (
      <CoverImage
        path={profile.image_url}
        variant={variant}
        alt=""
        showSkeleton={false}
        containerClassName={stage ? 'h-[132px] w-[132px]' : 'h-[38px] w-[38px]'}
        imageClassName={cn('h-full w-full object-contain', stage ? 'profile-emblem-float' : 'profile-emblem-float-sm')}
      />
    );
  }

  let inner: ReactNode = null;
  if (art.mode === 'logo' || art.mode === 'plate') {
    inner = (
      <CoverImage
        path={profile.image_url}
        variant={variant}
        alt=""
        showSkeleton={false}
        containerClassName={cn('absolute', art.mode === 'logo' ? 'inset-[14%]' : 'inset-0')}
        imageClassName="h-full w-full object-contain"
      />
    );
  } else if (art.mode === 'photo') {
    inner = (
      <CoverImage
        path={profile.image_url}
        variant={variant}
        alt=""
        containerClassName="absolute inset-0"
        imageClassName="h-full w-full"
        imageStyle={profilePhotoStyle(profile.crop)}
      />
    );
  } else if (art.mode === 'covers') {
    inner = (
      <div className={cn('absolute inset-0 flex items-center justify-center bg-gradient-to-br', typeConfig.placeholderGradient)}>
        <span className={cn('font-bold uppercase text-white/90', stage ? 'text-6xl' : 'text-base')}>{profile.name[0]}</span>
      </div>
    );
  }

  return (
    <div
      className={cn('relative overflow-hidden', tile, stage ? 'profile-emblem-tile' : 'profile-emblem-tile-sm')}
      style={{ background: art.plate }}
    >
      {inner}
    </div>
  );
}

// ── Award pills ──────────────────────────────────────────────────────────────

function AwardPill({ award, delay, onOpen }: { award: ProfileAwardItem; delay: number; onOpen: (entry: MediaEntry) => void }) {
  const { bindTooltip } = useHoverTooltip();
  const credit = award.creditedPerson ? ` · ${award.creditedPerson}` : '';
  return (
    <button
      type="button"
      onClick={() => onOpen(award.entry)}
      aria-label={`${award.categoryName} ${award.year}, ${award.entry.name}`}
      {...bindTooltip(<span>{award.entry.name}{credit} · {award.year}</span>, TOOLTIP)}
      className="profile-award-pill profile-pop"
      style={riseStyle(delay)}
    >
      <CoverImage
        path={award.entry.image_url}
        variant="small"
        alt=""
        showSkeleton={false}
        containerClassName="h-[26px] w-[26px] shrink-0 overflow-hidden rounded-full bg-black/40 ring-[1.5px] ring-amber-400/60"
        imageClassName="h-full w-full object-cover"
      />
      <Trophy size={13} className="shrink-0" />
      <span className="truncate">{award.categoryName}</span>
    </button>
  );
}

// ── Stage ────────────────────────────────────────────────────────────────────

interface ProfileStageProps {
  profile: ProfileSummary;
  art: ProfileArt;
  /** Every entry of the profile, oldest first. */
  entries: MediaEntry[];
  /** Every entry of the profile, for AVG history. */
  historyEntries: MediaEntry[];
  /** AVG history is unfolded inside the stage. */
  historyOpen: boolean;
  awards: ProfileAwardItem[];
  menuItems: ProfileMenuItem[];
  imageItems: ProfileMenuItem[];
  onBack: () => void;
  onAddImage: () => void;
  onToggleHistory: () => void;
  onOpenAwards: () => void;
  onOpenEntry: (entry: MediaEntry) => void;
}

export function ProfileStage({
  profile,
  art,
  entries,
  historyEntries,
  historyOpen,
  awards,
  menuItems,
  imageItems,
  onBack,
  onAddImage,
  onToggleHistory,
  onOpenAwards,
  onOpenEntry,
}: ProfileStageProps) {
  const { bindTooltip } = useHoverTooltip();
  const reduceMotion = useReducedMotion();
  /** The entry in AVG history's spotlight; its art lights the stage while history is open. */
  const [spotEntry, setSpotEntry] = useState<MediaEntry | null>(null);
  const spotPalette = useCoverPalette(historyOpen ? spotEntry?.image_url : null);
  const optionsMenu = useMenuAnchor();
  const imageMenu = useMenuAnchor();
  const typeConfig = getTypeConfig(profile.type);
  const TypeIcon = typeConfig.icon;

  // The wall is the profile's own covers, newest first, repeated to fill it.
  const wall = useMemo(() => {
    const covers: string[] = [];
    const seen = new Set<string>();
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const path = entries[index].image_url;
      if (path && !seen.has(path)) {
        seen.add(path);
        covers.push(path);
        if (covers.length === WALL_TILES) break;
      }
    }
    if (covers.length === 0) return [];
    return Array.from({ length: WALL_TILES }, (_, index) => covers[index % covers.length]);
  }, [entries]);

  const dates = useMemo(() => {
    const logged = entries.map((entry) => entry.completion_date).filter((date): date is string => Boolean(date)).sort();
    return logged.length > 0 ? { first: logged[0], latest: logged[logged.length - 1] } : null;
  }, [entries]);

  const average = profile.average_score;
  const pills = awards.length > MAX_AWARD_PILLS ? awards.slice(0, MAX_AWARD_PILLS - 1) : awards;
  const overflow = awards.length - pills.length;
  const stageStyle = { '--art-light': art.light, '--art-wash': art.wash } as CSSProperties;

  const averageBody = (
    <>
      <span className="flex items-center gap-[9px]">
        <ScoreArc score={average} size={21} delay={320} />
        <span className="profile-stat-value"><CountUp value={average} decimals={1} /></span>
      </span>
      <span className="profile-stat-label flex items-center gap-1">
        Average
        {profile.track_avg_history && <ChevronDown size={13} strokeWidth={2.6} className="profile-stat-chevron" />}
      </span>
    </>
  );

  return (
    <section aria-label={profile.name} className={cn('profile-stage', historyOpen && 'is-history')} style={stageStyle}>
      {wall.length > 0 && (
        <div aria-hidden className="profile-stage-wall">
          {wall.map((path, index) => (
            <CoverImage
              key={index}
              path={path}
              variant="small"
              alt=""
              showSkeleton={false}
              containerClassName="overflow-hidden rounded-[9px]"
              imageClassName="h-full w-full object-cover"
            />
          ))}
        </div>
      )}
      <AnimatePresence initial={false}>
        {historyOpen && spotEntry?.image_url && (
          <motion.div
            key={spotEntry.id}
            aria-hidden
            className="profile-spot-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.6, ease: 'easeOut' }}
          >
            <CoverImage
              path={spotEntry.image_url}
              variant="hero"
              alt=""
              showSkeleton={false}
              containerClassName="absolute inset-0"
              imageClassName="h-full w-full object-cover"
            />
          </motion.div>
        )}
      </AnimatePresence>
      <div aria-hidden className="profile-spot-tint" style={{ '--spot-shadow': spotPalette?.shadow ?? '#121212' } as CSSProperties} />
      <div aria-hidden className="profile-stage-dim" />
      <div aria-hidden className="profile-stage-wash" />
      <div aria-hidden className="profile-stage-cone" />
      <div aria-hidden className="profile-stage-floor" />
      <div aria-hidden className="profile-stage-fade" />

      <button type="button" onClick={onBack} aria-label="Back" className="profile-glass-btn absolute left-6 top-6 z-20">
        <ChevronLeft size={20} />
      </button>
      <button
        ref={optionsMenu.anchorRef}
        type="button"
        onClick={optionsMenu.toggle}
        aria-label="Profile options"
        aria-haspopup="menu"
        aria-expanded={optionsMenu.open}
        {...bindTooltip(<span>Profile options</span>, TOOLTIP)}
        className="profile-glass-btn absolute right-6 top-6 z-20"
      >
        <MoreHorizontal size={18} />
      </button>
      <ProfileMenu position={optionsMenu.position} anchorRef={optionsMenu.anchorRef} items={menuItems} onClose={optionsMenu.close} />

      <div className="relative z-10 flex flex-col items-center px-24 pb-7 pt-[26px] text-center">
        <div className="profile-emblem-in profile-emblem-slot relative">
          <ProfileEmblem profile={profile} art={art} size="stage" />
          <button
            ref={imageMenu.anchorRef}
            type="button"
            onClick={profile.image_url ? imageMenu.toggle : onAddImage}
            aria-label={profile.image_url ? 'Change image or framing' : 'Add an image'}
            {...bindTooltip(<span>{profile.image_url ? 'Change image or framing' : 'Add an image'}</span>, TOOLTIP)}
            className="profile-emblem-camera"
          >
            <Camera size={14} />
          </button>
          <ProfileMenu position={imageMenu.position} anchorRef={imageMenu.anchorRef} items={imageItems} onClose={imageMenu.close} />
        </div>

        <div className="profile-rise mt-[18px] flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em]" style={{ color: typeConfig.hex, ...riseStyle(140) }}>
          <TypeIcon size={15} />
          {typeConfig.label}
        </div>
        <h1 className="profile-stage-name profile-rise" style={riseStyle(190)}>{profile.name}</h1>
        {dates && (
          <div className="profile-collapse">
            <div>
              <p className="profile-rise pt-1.5 text-[13px] text-gray-400" style={riseStyle(240)}>
                First logged <span className="text-gray-200">{formatDate(dates.first)}</span>
                {dates.latest !== dates.first && (
                  <> · Latest <span className="text-gray-200">{formatDate(dates.latest)}</span></>
                )}
              </p>
            </div>
          </div>
        )}

        <div className="profile-rise mt-4 flex items-center" style={riseStyle(290)}>
          <div className="profile-stat">
            <span className="profile-stat-value"><CountUp value={profile.count} /></span>
            <span className="profile-stat-label">{profile.count === 1 ? 'Entry' : 'Entries'}</span>
          </div>
          {average > 0 && (
            <>
              <span aria-hidden className="profile-stat-rule" />
              {profile.track_avg_history ? (
                <button
                  type="button"
                  onClick={onToggleHistory}
                  aria-expanded={historyOpen}
                  aria-label={`Average ${average.toFixed(1)} out of 10. ${historyOpen ? 'Hide' : 'Show'} AVG history`}
                  {...bindTooltip(<span>{historyOpen ? 'Hide AVG history' : 'AVG history'}</span>, TOOLTIP)}
                  className={cn('profile-stat is-button', historyOpen && 'is-open')}
                >
                  {averageBody}
                </button>
              ) : (
                <div className="profile-stat">{averageBody}</div>
              )}
            </>
          )}
          {awards.length > 0 && (
            <>
              <span aria-hidden className="profile-stat-rule" />
              <button
                type="button"
                onClick={onOpenAwards}
                aria-label={`${awards.length} awards. Show all`}
                {...bindTooltip(<span>All awards</span>, TOOLTIP)}
                className="profile-stat is-button"
              >
                <span className="profile-stat-value"><CountUp value={awards.length} /></span>
                <span className="profile-stat-label">{awards.length === 1 ? 'Award' : 'Awards'}</span>
              </button>
            </>
          )}
        </div>

        <AnimatePresence initial={false}>
          {historyOpen && (
            <motion.div
              key="avg-history"
              className="profile-spot-wrap"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { height: { duration: 0.55, ease: UNFOLD_EASE }, opacity: { duration: 0.35, ease: 'easeOut' } }
              }
            >
              <ProfileAvgSpotlight profile={profile} entries={historyEntries} onSpotChange={setSpotEntry} onOpenEntry={onOpenEntry} />
            </motion.div>
          )}
        </AnimatePresence>

        {pills.length > 0 && (
          <div className="mt-[18px] flex max-w-full flex-wrap items-center justify-center gap-2.5">
            {pills.map((award, index) => (
              <AwardPill
                key={`${award.year}:${award.entry.id}:${award.categoryName}:${index}`}
                award={award}
                delay={360 + index * 60}
                onOpen={onOpenEntry}
              />
            ))}
            {overflow > 0 && (
              <button
                type="button"
                onClick={onOpenAwards}
                className="profile-award-pill profile-pop is-more"
                style={riseStyle(360 + pills.length * 60)}
              >
                +{overflow} more
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
