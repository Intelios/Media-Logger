import type { SearchFacet } from "../../lib/db";
import { getEntryTypeIcon, getTypeAccentHex } from "../../lib/media-config";
import { CoverImage } from "../CoverImage";

interface LandingTypeChipsProps {
  types: SearchFacet[];
  onPick: (type: string) => void;
}

/**
 * The landing's way in without typing: one picture chip per type in the log,
 * each showing its newest cover. Picking one opens the wall on that type.
 */
export function LandingTypeChips({ types, onPick }: LandingTypeChipsProps) {
  return (
    <div role="group" aria-label="Browse by type" className="sr-landing-types">
      {types.map((facet) => {
        const Icon = getEntryTypeIcon(facet.value);
        return (
          <button key={facet.value} type="button" onClick={() => onPick(facet.value)} className="sr-chip">
            <span className="sr-chip-pic" style={{ color: getTypeAccentHex(facet.value) }}>
              {facet.image ? (
                <CoverImage
                  path={facet.image}
                  variant="small"
                  sizes="32px"
                  alt=""
                  showSkeleton={false}
                  containerClassName="absolute inset-0"
                  imageClassName="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <Icon size={15} />
              )}
            </span>
            {facet.value}
          </button>
        );
      })}
    </div>
  );
}
