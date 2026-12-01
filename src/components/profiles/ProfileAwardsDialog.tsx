import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trophy } from 'lucide-react';
import type { MediaEntry } from '../../lib/db';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { CoverImage } from '../CoverImage';
import { IndexTabPanel } from '../IndexTabPanel';
import type { ProfileAwardYearGroup } from './useProfilesPageData';

/** Every award a profile's entries have won, by year. Opened from the stage. */
export function ProfileAwardsDialog({
  name,
  awardsByYear,
  onOpenEntry,
  onClose,
}: {
  name: string;
  awardsByYear: ProfileAwardYearGroup[];
  onOpenEntry: (entry: MediaEntry) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(true, onClose);
  useFocusTrap(true, panelRef);
  const total = awardsByYear.reduce((sum, group) => sum + group.awards.length, 0);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <IndexTabPanel
        ref={panelRef}
        tab="Awards"
        tone="amber"
        title={name}
        meta={`${total} ${total === 1 ? 'award' : 'awards'}`}
        onClose={onClose}
        className="w-full max-w-lg animate-in fade-in zoom-in-95 duration-200"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="custom-scrollbar max-h-[60vh] space-y-5 overflow-y-auto p-4">
          {awardsByYear.map((group) => (
            <section key={group.year} aria-label={String(group.year)}>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-amber-300/80">{group.year}</h3>
              <ul className="space-y-1.5">
                {group.awards.map((award, index) => (
                  <li key={`${award.entry.id}:${award.categoryName}:${index}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenEntry(award.entry);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-white/5"
                    >
                      <CoverImage
                        path={award.entry.image_url}
                        variant="small"
                        alt=""
                        containerClassName="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5"
                        imageClassName="h-full w-full object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-300">
                          <Trophy size={13} className="shrink-0" />
                          <span className="truncate">{award.categoryName}</span>
                        </div>
                        <div className="truncate text-sm text-gray-300">
                          {award.entry.name}
                          {award.creditedPerson && <span className="text-gray-500"> · {award.creditedPerson}</span>}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </IndexTabPanel>
    </div>,
    document.body,
  );
}
