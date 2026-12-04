import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Activity, ArrowDownUp, ChevronDown, ChevronLeft, Clock, Crop, ImagePlus, LayoutGrid, MoreHorizontal } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { open } from '@tauri-apps/plugin-dialog';
import type { MediaEntry } from '../../lib/db';
import { castsCardLight } from '../../lib/card-light';
import { getRatingHex } from '../../lib/media-config';
import type { CropData, ProfileSummary } from '../../lib/profiles-logic';
import { useOptionalMainScrollContainer } from '../../lib/scroll-container';
import { cn } from '../../lib/utils_ui';
import { CoverFramingDialog } from '../CoverFramingDialog';
import { MediaCard, type MediaAward } from '../MediaCard';
import { POSTER_MAX_ITEM_WIDTH, VirtualizedCardGrid } from '../VirtualizedCardGrid';
import { ProfileAwardsDialog } from './ProfileAwardsDialog';
import { ProfileMenu, useMenuAnchor, type ProfileMenuItem } from './ProfileCards';
import { ProfileEmblem, ProfileStage } from './ProfileStage';
import { ProfileTimeline } from './ProfileTimeline';
import { getTypeConfig, type ProfileSortOrder } from './profile-config';
import { useProfileArt } from './profile-art';
import { SELECTION_SPRING } from './profile-motion';
import type { ProfileAwardYearGroup } from './useProfilesPageData';

type ViewMode = 'collection' | 'timeline';

const getMediaEntryKey = (entry: MediaEntry) => entry.id;
const COLLECTION_COLUMNS = { base: 2, md: 3, lg: 4, xl: 5, '2xl': 6 } as const;
/** The index card's art shape, which the framing previews. */
const PROFILE_FRAME = { width: 472, height: 250 };
const SORT_LABEL: Record<ProfileSortOrder, string> = { newest: 'Newest first', oldest: 'Oldest first' };
/** The pinned bar's height, plus breathing room, when a switch scrolls to the new view. */
const BAR_CLEARANCE = 64 + 16;
const VIEW_ORDER: ViewMode[] = ['collection', 'timeline'];

interface ProfileDetailViewProps {
  profile: ProfileSummary;
  allEntries: MediaEntry[];
  /** In the profile's chosen order: drives both views. */
  collectionEntries: MediaEntry[];
  /** Oldest first: the stage's dates and wall, and which entry is the latest. */
  timelineEntries: MediaEntry[];
  awardsMap: Map<number, MediaAward[]>;
  awardsByYear: ProfileAwardYearGroup[];
  sortOrder: ProfileSortOrder;
  onSortOrderChange: (order: ProfileSortOrder) => void;
  onBack: () => void;
  onEntryClick: (entry: MediaEntry) => void;
  onEdit?: (entry: MediaEntry) => void;
  onDelete?: (id: number) => void;
  onDuplicate?: (entry: MediaEntry) => void;
  onUpdateImage: (profile: ProfileSummary, sysPath: string) => Promise<string | null>;
  onUpdateCrop: (profile: ProfileSummary, crop: CropData) => Promise<void>;
  onSetAvgHistoryTracking: (profile: ProfileSummary, enabled: boolean) => Promise<void>;
}

function MenuButton({
  items,
  label,
  className,
  children,
}: {
  items: ProfileMenuItem[];
  label: string;
  className: string;
  children: ReactNode;
}) {
  const menu = useMenuAnchor();
  return (
    <>
      <button
        ref={menu.anchorRef}
        type="button"
        onClick={menu.toggle}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        className={className}
      >
        {children}
      </button>
      <ProfileMenu position={menu.position} anchorRef={menu.anchorRef} items={items} onClose={menu.close} />
    </>
  );
}

function ViewSwitch({
  mode,
  count,
  compact,
  onChange,
}: {
  mode: ViewMode;
  count: number;
  compact?: boolean;
  onChange: (mode: ViewMode) => void;
}) {
  const reduceMotion = useReducedMotion();
  const options = [
    { key: 'collection', label: 'Collection', icon: LayoutGrid, count },
    { key: 'timeline', label: 'Timeline', icon: Clock, count: null },
  ] as const;
  return (
    <div role="tablist" aria-label="Profile view" className={cn('profile-seg-group', compact && 'is-compact')}>
      {options.map((option) => {
        const Icon = option.icon;
        const active = option.key === mode;
        return (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.key)}
            className={cn('profile-seg', active && 'is-active')}
          >
            {active && (
              // One highlight per switch (the toolbar's and the pinned bar's),
              // so each slides on its own.
              <motion.span
                layoutId={compact ? 'profile-view-active-bar' : 'profile-view-active'}
                className="profile-seg-highlight"
                transition={reduceMotion ? { duration: 0 } : SELECTION_SPRING}
                aria-hidden
              />
            )}
            <span className="relative flex items-center gap-[inherit]">
              <Icon size={compact ? 14 : 15} />
              {option.label}
              {option.count != null && <span className="profile-seg-count">{option.count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ProfileDetailView({
  profile,
  allEntries,
  collectionEntries,
  timelineEntries,
  awardsMap,
  awardsByYear,
  sortOrder,
  onSortOrderChange,
  onBack,
  onEntryClick,
  onEdit,
  onDelete,
  onDuplicate,
  onUpdateImage,
  onUpdateCrop,
  onSetAvgHistoryTracking,
}: ProfileDetailViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('collection');
  /** Which side the new view slides in from; none on first open. */
  const [viewEnter, setViewEnter] = useState<'next' | 'prev' | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const [framingOpen, setFramingOpen] = useState(false);
  const [awardsOpen, setAwardsOpen] = useState(false);
  const [avgHistoryOpen, setAvgHistoryOpen] = useState(false);
  const [avgTrackingBusy, setAvgTrackingBusy] = useState(false);
  const [barVisible, setBarVisible] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const scrollContainer = useOptionalMainScrollContainer();
  const art = useProfileArt(profile);
  const typeConfig = getTypeConfig(profile.type);

  const omitProfile = useMemo(() => ({ type: profile.type, name: profile.name }), [profile.type, profile.name]);
  const awards = useMemo(() => awardsByYear.flatMap((group) => group.awards), [awardsByYear]);
  const latestId = timelineEntries[timelineEntries.length - 1]?.id ?? null;
  const canFrame = Boolean(profile.image_url) && art.mode !== 'logo';
  const artStyle = { '--art-light': art.light, '--art-wash': art.wash } as CSSProperties;

  // Opening a profile starts at the top of its page, not where the index was.
  useLayoutEffect(() => {
    scrollContainer?.scrollToTop();
    // Only on open; the key on this view remounts it for another profile.
  }, []);

  // The pinned bar shows once the view switch has scrolled up out of sight.
  useEffect(() => {
    const target = toolbarRef.current;
    const root = scrollContainer?.getScrollElement();
    if (!target || !root) return;
    const observer = new IntersectionObserver(([entry]) => {
      const rootTop = entry.rootBounds?.top ?? 0;
      setBarVisible(!entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop);
    }, { root, threshold: 0 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [scrollContainer]);

  const changeView = (next: ViewMode) => {
    if (next === viewMode) return;
    setViewEnter(VIEW_ORDER.indexOf(next) > VIEW_ORDER.indexOf(viewMode) ? 'next' : 'prev');
    setViewMode(next);
    // Switching from the pinned bar lands at the top of the new view rather
    // than somewhere in the middle of a list that's a different length.
    const root = scrollContainer?.getScrollElement();
    const content = contentRef.current;
    if (barVisible && root && content) {
      const top = content.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - BAR_CLEARANCE;
      root.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  };

  const handlePickImage = async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      if (typeof file === 'string' && file) await onUpdateImage(profile, file);
    } catch (error) {
      console.error('Failed to update profile image', error);
    }
  };

  const handleToggleAvgTracking = async () => {
    setAvgTrackingBusy(true);
    try {
      if (profile.track_avg_history) setAvgHistoryOpen(false);
      await onSetAvgHistoryTracking(profile, !profile.track_avg_history);
    } finally {
      setAvgTrackingBusy(false);
    }
  };

  const imageItems: ProfileMenuItem[] = [
    { key: 'image', label: profile.image_url ? 'Replace image' : 'Add image', icon: ImagePlus, onSelect: () => void handlePickImage() },
    ...(canFrame ? [{ key: 'framing', label: 'Adjust framing', icon: Crop, onSelect: () => setFramingOpen(true) }] : []),
  ];
  const optionItems: ProfileMenuItem[] = [
    {
      key: 'avg',
      label: profile.track_avg_history ? 'Tracking AVG history' : 'Track AVG history',
      icon: Activity,
      checked: profile.track_avg_history,
      disabled: avgTrackingBusy,
      onSelect: () => void handleToggleAvgTracking(),
    },
    ...imageItems,
  ];
  const sortItems: ProfileMenuItem[] = (['newest', 'oldest'] as const).map((order) => ({
    key: order,
    label: SORT_LABEL[order],
    icon: ArrowDownUp,
    checked: order === sortOrder,
    onSelect: () => onSortOrderChange(order),
  }));
  const average = profile.average_score;

  return (
    <>
      <div className="-mx-6 -mt-6 animate-in fade-in duration-500" style={artStyle}>
        <div className="profile-bar-anchor">
          <div className={cn('profile-bar', barVisible && 'is-visible')} inert={!barVisible} aria-hidden={!barVisible}>
            <div aria-hidden className="profile-bar-glow" />
            <div className="relative flex min-w-0 items-center gap-3">
              <button type="button" onClick={onBack} aria-label="Back" className="profile-bar-btn">
                <ChevronLeft size={18} />
              </button>
              <ProfileEmblem profile={profile} art={art} size="bar" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[17px] font-bold leading-5 tracking-[-0.01em] text-white">{profile.name}</span>
                <span className="flex items-center gap-1.5 text-[11.5px] text-gray-400">
                  <span className="font-semibold" style={{ color: typeConfig.hex }}>{typeConfig.label}</span>
                  {average > 0 && (
                    <>
                      <span aria-hidden>·</span>
                      <span
                        aria-hidden
                        className="h-[11px] w-[11px] rounded-full p-[2px]"
                        style={{ background: `conic-gradient(${getRatingHex(average)} 0 ${average * 10}%, rgba(255, 255, 255, 0.2) ${average * 10}% 100%)` }}
                      >
                        <span className="block h-full w-full rounded-full bg-[#18191c]" />
                      </span>
                      <span className="font-semibold tabular-nums text-gray-200">{average.toFixed(1)}</span>
                    </>
                  )}
                </span>
              </div>
            </div>
            <ViewSwitch mode={viewMode} count={profile.count} compact onChange={changeView} />
            <div className="relative flex items-center justify-end gap-1">
              <MenuButton items={sortItems} label="Sort" className="profile-sort-btn">
                {SORT_LABEL[sortOrder]}
                <ChevronDown size={14} />
              </MenuButton>
              <MenuButton items={optionItems} label="Profile options" className="profile-bar-btn">
                <MoreHorizontal size={16} />
              </MenuButton>
            </div>
          </div>
        </div>

        <ProfileStage
          profile={profile}
          art={art}
          entries={timelineEntries}
          historyEntries={allEntries}
          historyOpen={avgHistoryOpen && Boolean(profile.track_avg_history)}
          awards={awards}
          menuItems={optionItems}
          imageItems={imageItems}
          onBack={onBack}
          onAddImage={() => void handlePickImage()}
          onToggleHistory={() => setAvgHistoryOpen((open) => !open)}
          onOpenAwards={() => setAwardsOpen(true)}
          onOpenEntry={onEntryClick}
        />

        <div ref={toolbarRef} className="relative mx-6 mt-2 flex h-11 items-center justify-center">
          <ViewSwitch mode={viewMode} count={profile.count} onChange={changeView} />
          <div className="absolute right-0">
            <MenuButton items={sortItems} label="Sort" className="profile-sort-btn">
              {SORT_LABEL[sortOrder]}
              <ChevronDown size={14} />
            </MenuButton>
          </div>
        </div>

        <div ref={contentRef} className="px-6 pb-10 pt-5">
          <div key={viewMode} className={cn(viewEnter && `profile-view-in-${viewEnter}`)}>
          {viewMode === 'collection' ? (
            <VirtualizedCardGrid
              items={collectionEntries}
              getItemKey={getMediaEntryKey}
              columns={COLLECTION_COLUMNS}
              gap={16}
              maxItemWidth={POSTER_MAX_ITEM_WIDTH}
              estimatedRowHeight={420}
              ariaLabel={`${profile.name} collection`}
              lightSource={castsCardLight}
              renderItem={(entry, index) => (
                <div className="profile-card-enter h-full" style={{ animationDelay: `${Math.min(index * 40, 280)}ms` }}>
                  <MediaCard
                    entry={entry}
                    imagePriority="auto"
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onDuplicate={onDuplicate}
                    awards={awardsMap.get(entry.id)}
                    dateEmphasis="prominent"
                    omitProfile={omitProfile}
                  />
                </div>
              )}
            />
          ) : collectionEntries.length > 0 ? (
            <ProfileTimeline
              entries={collectionEntries}
              awardsMap={awardsMap}
              latestId={latestId}
              ariaLabel={`${profile.name} timeline`}
              onOpen={onEntryClick}
            />
          ) : null}
          </div>
        </div>
      </div>

      {awardsOpen && (
        <ProfileAwardsDialog
          name={profile.name}
          awardsByYear={awardsByYear}
          onOpenEntry={onEntryClick}
          onClose={() => setAwardsOpen(false)}
        />
      )}
      {framingOpen && profile.image_url && art.mode !== 'pending' && (
        <CoverFramingDialog
          name={profile.name}
          path={profile.image_url}
          initial={profile.crop ? { x: profile.crop.x, y: profile.crop.y, scale: profile.crop.scale } : null}
          frame={PROFILE_FRAME}
          tab="Adjust Image"
          initialFit={profile.crop?.fit ?? (art.mode === 'plate' ? 'contain' : 'cover')}
          onCancel={() => setFramingOpen(false)}
          onSave={async (framing, fit) => {
            await onUpdateCrop(profile, { ...framing, fit });
            setFramingOpen(false);
          }}
        />
      )}
    </>
  );
}
