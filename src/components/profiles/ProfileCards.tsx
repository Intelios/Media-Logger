import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Activity, Check, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { getRatingHex, getRatingTextColor } from '../../lib/media-config';
import type { ProfileSummary } from '../../lib/profiles-logic';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { cn } from '../../lib/utils_ui';
import { CoverImage } from '../CoverImage';
import { getTypeConfig } from './profile-config';
import { profilePhotoStyle, useProfileArt, type ProfileArt } from './profile-art';

// ── Glass dropdown ───────────────────────────────────────────────────────────

export interface ProfileMenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  tone?: 'default' | 'danger' | 'positive';
  checked?: boolean;
  disabled?: boolean;
}

interface MenuPosition {
  top: number;
  right: number;
}

/** Open state and placement for a menu hung off a button. */
export function useMenuAnchor<T extends HTMLElement = HTMLButtonElement>() {
  const anchorRef = useRef<T>(null);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const close = useCallback(() => setPosition(null), []);
  const toggle = useCallback((event: ReactMouseEvent) => {
    event.stopPropagation();
    setPosition((current) => {
      if (current) return null;
      const rect = anchorRef.current?.getBoundingClientRect();
      return rect ? { top: rect.bottom + 6, right: window.innerWidth - rect.right } : null;
    });
  }, []);
  return { anchorRef, position, open: position !== null, toggle, close };
}

const MENU_TONE: Record<NonNullable<ProfileMenuItem['tone']>, string> = {
  default: 'text-gray-200 hover:bg-white/10 hover:text-white',
  danger: 'text-red-400 hover:bg-red-500/15',
  positive: 'text-green-400 hover:bg-green-500/15',
};

export function ProfileMenu({
  position,
  anchorRef,
  items,
  onClose,
}: {
  position: MenuPosition | null;
  anchorRef: React.RefObject<HTMLElement | null>;
  items: ProfileMenuItem[];
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const open = position !== null;
  useEscapeToClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    // The menu is fixed to the viewport; once the page moves it would float
    // away from its button, so a scroll closes it.
    const handleScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [anchorRef, onClose, open]);

  if (!position) return null;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="profile-menu fixed z-[200] w-52 overflow-hidden rounded-xl border border-white/20 py-1 shadow-2xl shadow-black/45 animate-in fade-in slide-in-from-top-2 duration-200"
      style={{ top: position.top, right: position.right }}
      onClick={(event) => event.stopPropagation()}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={cn(
              'flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition-colors disabled:opacity-50',
              MENU_TONE[item.tone ?? 'default'],
            )}
          >
            <Icon size={14} className="shrink-0" />
            <span className="flex-1">{item.label}</span>
            {item.checked && <Check size={14} className="text-primary" />}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

// ── Index card ───────────────────────────────────────────────────────────────

/** The card's art: the profile's own image on its plate, or its covers. */
export function ProfileCardArt({ profile, art }: { profile: ProfileSummary; art: ProfileArt }) {
  const typeConfig = getTypeConfig(profile.type);
  let content: React.ReactNode = null;

  if (art.mode === 'logo') {
    content = (
      <>
        <div aria-hidden className="profile-art-glow" />
        <div aria-hidden className="profile-art-floor" />
        <CoverImage
          path={profile.image_url}
          variant="card"
          alt=""
          showSkeleton={false}
          containerClassName="profile-art-logo"
          imageClassName="h-full w-full object-contain"
        />
      </>
    );
  } else if (art.mode === 'plate') {
    content = (
      <CoverImage
        path={profile.image_url}
        variant="card"
        alt=""
        showSkeleton={false}
        containerClassName="profile-art-fill"
        imageClassName="h-full w-full object-contain"
      />
    );
  } else if (art.mode === 'photo') {
    content = (
      <CoverImage
        path={profile.image_url}
        variant="card"
        alt=""
        containerClassName="profile-art-fill profile-art-photo"
        imageClassName="h-full w-full"
        imageStyle={profilePhotoStyle(profile.crop)}
      />
    );
  } else if (art.mode === 'covers') {
    const covers = profile.covers ?? [];
    content = covers.length > 0 ? (
      <div className="profile-art-slices">
        {covers.map((path) => (
          <CoverImage
            key={path}
            path={path}
            variant="card"
            alt=""
            containerClassName="profile-art-slice"
            imageClassName="h-full w-full object-cover"
          />
        ))}
      </div>
    ) : (
      <div className={cn('profile-art-fill flex items-center justify-center bg-gradient-to-br', typeConfig.placeholderGradient)}>
        <span className="text-6xl font-bold uppercase text-white/85">{profile.name[0]}</span>
      </div>
    );
  }

  return (
    <div className="profile-art" style={{ background: art.plate }}>
      {content}
    </div>
  );
}

export function ProfileCard({
  profile,
  onOpen,
  menuItems,
}: {
  profile: ProfileSummary;
  /** Omitted for hidden profiles, which only offer Unhide. */
  onOpen?: (profile: ProfileSummary) => void;
  menuItems: ProfileMenuItem[];
}) {
  const art = useProfileArt(profile);
  const typeConfig = getTypeConfig(profile.type);
  const menu = useMenuAnchor();
  const hasAverage = profile.average_score > 0;

  return (
    <article className={cn('profile-card group', menu.open && 'is-menu-open')}>
      <button
        type="button"
        onClick={() => onOpen?.(profile)}
        disabled={!onOpen}
        aria-label={onOpen ? `Open ${profile.name}` : profile.name}
        className="profile-card-hit"
      >
        <ProfileCardArt profile={profile} art={art} />
        <div className="flex flex-col gap-1.5 px-[18px] pb-[18px] pt-3">
          <div className="flex items-center justify-between gap-2.5">
            <span className="truncate text-[17px] font-semibold text-white">{profile.name}</span>
            {hasAverage && (
              <span
                className={cn('profile-rating-pill', getRatingTextColor(profile.average_score))}
                style={{ backgroundColor: `color-mix(in srgb, ${getRatingHex(profile.average_score)} 17%, transparent)` }}
              >
                {profile.average_score.toFixed(1)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-[12.5px] text-gray-400">
            <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ backgroundColor: typeConfig.hex }} />
            <span className="font-semibold" style={{ color: typeConfig.hex }}>{typeConfig.label}</span>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{profile.count} {profile.count === 1 ? 'entry' : 'entries'}</span>
            {profile.track_avg_history && <Activity size={12} className="ml-0.5 text-yellow-400/70" aria-label="Tracking AVG history" />}
          </div>
        </div>
      </button>
      <button
        ref={menu.anchorRef}
        type="button"
        onClick={menu.toggle}
        aria-label={`${profile.name} options`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        className="profile-card-more"
      >
        <MoreHorizontal size={16} />
      </button>
      <ProfileMenu position={menu.position} anchorRef={menu.anchorRef} items={menuItems} onClose={menu.close} />
    </article>
  );
}
