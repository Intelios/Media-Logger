import { useEffect, useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ChevronDown, Eye, EyeOff, Search, Users } from 'lucide-react';
import { getProfileKey, type ProfileSummary, type ProfileType } from '../../lib/profiles-logic';
import { cn } from '../../lib/utils_ui';
import { useHoverTooltip } from '../HoverTooltip';
import { VirtualizedCardGrid } from '../VirtualizedCardGrid';
import { ProfileCard, ProfileMenu, useMenuAnchor, type ProfileMenuItem } from './ProfileCards';
import {
  PROFILE_FILTER_STORAGE_KEY,
  PROFILE_INDEX_SORTS,
  PROFILE_INDEX_SORT_KEY,
  PROFILE_TYPE_CONFIGS,
  loadPersistedProfileFilters,
  loadProfileIndexSort,
  type ProfileIndexSort,
} from './profile-config';

interface ProfileIndexViewProps {
  profiles: ProfileSummary[];
  hiddenProfiles: ProfileSummary[];
  onOpenProfile: (profile: ProfileSummary) => void;
  onHideProfile: (profile: ProfileSummary) => Promise<void>;
  onUnhideProfile: (profile: ProfileSummary) => Promise<void>;
}

const GRID_COLUMNS = { base: 1, sm: 2, lg: 3, '2xl': 4 } as const;
const TOOLTIP = { width: 'content', className: 'rounded-lg px-3 py-1.5 whitespace-nowrap' } as const;

function compareProfiles(sort: ProfileIndexSort): (left: ProfileSummary, right: ProfileSummary) => number {
  switch (sort) {
    case 'rating':
      return (left, right) => right.average_score - left.average_score || right.count - left.count;
    case 'recent':
      return (left, right) => (right.latest_date ?? '').localeCompare(left.latest_date ?? '') || right.count - left.count;
    case 'name':
      return (left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
    default:
      return (left, right) => right.count - left.count;
  }
}

export function ProfileIndexView({
  profiles,
  hiddenProfiles,
  onOpenProfile,
  onHideProfile,
  onUnhideProfile,
}: ProfileIndexViewProps) {
  const [showHidden, setShowHidden] = useState(false);
  const [selectedTypes, setSelectedTypes] = useState<ProfileType[]>(loadPersistedProfileFilters);
  const [searchQuery, setSearchQuery] = useState('');
  const [sort, setSort] = useState<ProfileIndexSort>(loadProfileIndexSort);
  const sortMenu = useMenuAnchor();
  const { bindTooltip } = useHoverTooltip();

  useEffect(() => {
    localStorage.setItem(PROFILE_FILTER_STORAGE_KEY, JSON.stringify(selectedTypes));
  }, [selectedTypes]);
  useEffect(() => {
    localStorage.setItem(PROFILE_INDEX_SORT_KEY, sort);
  }, [sort]);

  const source = showHidden ? hiddenProfiles : profiles;
  const allSelected = selectedTypes.length === PROFILE_TYPE_CONFIGS.length;

  const countsByType = useMemo(() => {
    const counts = new Map<ProfileType, number>();
    for (const profile of source) counts.set(profile.type, (counts.get(profile.type) ?? 0) + 1);
    return counts;
  }, [source]);

  const filteredProfiles = useMemo(() => {
    let result = allSelected ? source : source.filter((profile) => selectedTypes.includes(profile.type));
    const query = searchQuery.trim().toLowerCase();
    if (query) result = result.filter((profile) => profile.name.toLowerCase().includes(query));
    return sort === 'entries' ? result : [...result].sort(compareProfiles(sort));
  }, [allSelected, searchQuery, selectedTypes, sort, source]);

  const toggleType = (type: ProfileType) => {
    setSelectedTypes((current) => {
      if (!current.includes(type)) return [...current, type];
      return current.length === 1 ? current : current.filter((candidate) => candidate !== type);
    });
  };
  const showAllTypes = () => setSelectedTypes(PROFILE_TYPE_CONFIGS.map((config) => config.key));

  const sortItems: ProfileMenuItem[] = PROFILE_INDEX_SORTS.map((option) => ({
    key: option.key,
    label: option.label,
    icon: ArrowDownWideNarrow,
    checked: option.key === sort,
    onSelect: () => setSort(option.key),
  }));
  const sortLabel = PROFILE_INDEX_SORTS.find((option) => option.key === sort)?.label ?? '';

  return (
    <div className="pb-10">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 profile-header-enter">
        <div>
          <h1 className="text-[30px] font-extrabold leading-[38px] tracking-[-0.025em] text-white">
            {showHidden ? 'Hidden profiles' : 'Profiles'}
          </h1>
          {showHidden && (
            <p className="mt-1 text-sm text-gray-400">Hidden profiles stay out of the index. Unhide one to bring it back.</p>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <label className="profile-search">
            <Search size={15} aria-hidden className="shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={showHidden ? 'Search hidden profiles' : 'Search profiles'}
              aria-label="Search profiles"
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-white outline-none placeholder:text-gray-500"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowHidden((current) => !current)}
            aria-pressed={showHidden}
            aria-label={showHidden ? 'Back to profiles' : 'Show hidden profiles'}
            {...bindTooltip(<span>{showHidden ? 'Back to profiles' : 'Hidden profiles'}</span>, TOOLTIP)}
            className={cn('profile-round-btn', showHidden && 'is-active')}
          >
            {showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
        </div>
      </header>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {PROFILE_TYPE_CONFIGS.map((type) => {
          const isActive = selectedTypes.includes(type.key);
          const count = countsByType.get(type.key) ?? 0;
          return (
            <button
              key={type.key}
              type="button"
              onClick={() => toggleType(type.key)}
              onDoubleClick={() => setSelectedTypes([type.key])}
              aria-pressed={isActive}
              {...bindTooltip(<span>Double-click to show only {type.label}</span>, TOOLTIP)}
              className={cn('profile-chip', isActive && 'is-active')}
              style={isActive ? {
                backgroundColor: `color-mix(in srgb, ${type.hex} 14%, transparent)`,
                boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${type.hex} 42%, transparent)`,
              } : undefined}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: type.hex }} />
              {type.label}
              {isActive && <span className="text-xs font-semibold tabular-nums opacity-75">{count}</span>}
            </button>
          );
        })}
        {!allSelected && (
          <button type="button" onClick={showAllTypes} className="px-2 text-sm text-gray-400 transition-colors hover:text-white">
            Show all
          </button>
        )}
        <button
          ref={sortMenu.anchorRef}
          type="button"
          onClick={sortMenu.toggle}
          aria-haspopup="menu"
          aria-expanded={sortMenu.open}
          className="ml-auto flex h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-[13.5px] font-medium text-gray-300 transition-colors hover:text-white"
        >
          <span className="text-gray-500">Sort</span>
          {sortLabel}
          <ChevronDown size={14} />
        </button>
        <ProfileMenu position={sortMenu.position} anchorRef={sortMenu.anchorRef} items={sortItems} onClose={sortMenu.close} />
      </div>

      {filteredProfiles.length > 0 ? (
        <VirtualizedCardGrid
          key={showHidden ? 'hidden' : 'visible'}
          items={filteredProfiles}
          getItemKey={getProfileKey}
          columns={GRID_COLUMNS}
          gap={20}
          estimatedRowHeight={290}
          className="mt-6"
          ariaLabel={showHidden ? 'Hidden profiles' : 'Profiles'}
          renderItem={(profile, index) => (
            <div className="profile-card-enter h-full" style={{ animationDelay: `${Math.min(index * 40, 280)}ms` }}>
              <ProfileCard
                profile={profile}
                onOpen={showHidden ? undefined : onOpenProfile}
                menuItems={showHidden
                  ? [{ key: 'unhide', label: 'Unhide profile', icon: Eye, tone: 'positive', onSelect: () => void onUnhideProfile(profile) }]
                  : [{ key: 'hide', label: 'Hide profile', icon: EyeOff, tone: 'danger', onSelect: () => void onHideProfile(profile) }]}
              />
            </div>
          )}
        />
      ) : (
        <div className="flex flex-col items-center justify-center py-24 text-center text-gray-500">
          <Users size={44} className="mb-4 opacity-30" />
          <p className="text-lg">
            {source.length === 0
              ? (showHidden ? 'No hidden profiles.' : 'No profiles yet. A profile appears once three entries share a name.')
              : 'No profiles match.'}
          </p>
          {source.length > 0 && (
            <button
              type="button"
              onClick={() => {
                showAllTypes();
                setSearchQuery('');
              }}
              className="mt-4 text-primary hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
