import type { CSSProperties } from 'react';
import { useCoverPaletteResult, type CoverPalette } from '../../lib/cover-palette';
import { DEFAULT_CROP, type CropData, type ProfileSummary } from '../../lib/profiles-logic';

// How a profile's own image is staged. The image is always the hero; what
// changes is what it stands on:
//   logo   — cut out on a transparent background: it stands on a plate lit in
//            its own colours (a dark monochrome logo gets a light plate).
//   plate  — square art on a flat background (or a profile set to show its
//            whole image): the plate carries the edge colour on, so nothing
//            is cropped.
//   photo  — fills the frame with the saved framing.
//   covers — no image of its own: a strip of the profile's best covers.
//   pending— the palette that decides between them hasn't arrived yet.

export type ProfileArtMode = 'logo' | 'plate' | 'photo' | 'covers' | 'pending';

export interface ProfileArt {
  mode: ProfileArtMode;
  /** Background behind the art. */
  plate: string;
  /** True for a dark logo: on the stage it keeps its light plate instead of floating free. */
  lightPlate: boolean;
  /** The colour the stage light and card glow are tinted with. */
  light: string;
  /** A wash of the art's colour over the stage, or transparent for neutral art. */
  wash: string;
}

/** A logo has at least this much see-through background. */
const LOGO_TRANSPARENCY = 0.08;
/** A monochrome logo darker than this disappears on a dark plate. */
const DARK_LOGO_LIGHTNESS = 0.45;

const NEUTRAL_LIGHT = '#e6ecf7';
const EMPTY_PLATE = '#18181a';
const LIGHT_PLATE = 'radial-gradient(130% 110% at 50% 0%, #ffffff 0%, #e4e9f0 52%, #c3ccd9 100%)';
const DARK_NEUTRAL_PLATE = 'radial-gradient(130% 110% at 50% 0%, #3b3b42 0%, #222226 48%, #131315 100%)';

// Lit from the top but never brighter than the palette's base, so a logo in
// its own colour (a green Xbox on green) still stands off the plate.
function litPlate(palette: CoverPalette): string {
  return `radial-gradient(130% 110% at 50% 0%, ${palette.base} 0%, color-mix(in srgb, ${palette.base} 55%, ${palette.shadow}) 48%, ${palette.shadow} 100%)`;
}

export function resolveProfileArt(
  profile: Pick<ProfileSummary, 'image_url' | 'crop'>,
  palette: CoverPalette | null | undefined,
): ProfileArt {
  const neutral = { light: NEUTRAL_LIGHT, wash: 'transparent' };
  if (!profile.image_url) {
    return { mode: 'covers', plate: EMPTY_PLATE, lightPlate: false, ...neutral };
  }
  if (palette === undefined) {
    return { mode: 'pending', plate: EMPTY_PLATE, lightPlate: false, ...neutral };
  }

  const tinted = palette && !palette.monochrome
    ? { light: palette.accent, wash: palette.base }
    : neutral;

  if (palette && (palette.transparency ?? 0) >= LOGO_TRANSPARENCY) {
    if (palette.monochrome) {
      const dark = (palette.lightness ?? 0) < DARK_LOGO_LIGHTNESS;
      return { mode: 'logo', plate: dark ? LIGHT_PLATE : DARK_NEUTRAL_PLATE, lightPlate: dark, ...neutral };
    }
    return { mode: 'logo', plate: litPlate(palette), lightPlate: false, ...tinted };
  }

  // A fit saved in the framing dialog wins; without one, flat-edged art is
  // shown whole.
  const fit = profile.crop?.fit ?? (palette?.edge ? 'contain' : 'cover');
  if (fit === 'contain') {
    return {
      mode: 'plate',
      plate: palette?.edge ?? palette?.shadow ?? EMPTY_PLATE,
      lightPlate: false,
      ...tinted,
    };
  }

  return { mode: 'photo', plate: palette?.shadow ?? EMPTY_PLATE, lightPlate: false, ...tinted };
}

export function useProfileArt(profile: Pick<ProfileSummary, 'image_url' | 'crop'>): ProfileArt {
  return resolveProfileArt(profile, useCoverPaletteResult(profile.image_url));
}

/**
 * The saved framing for a photo: object-position plus a zoom about the same
 * point, so one framing reads the same in the wide card and the square emblem.
 */
export function profilePhotoStyle(crop: CropData | undefined): CSSProperties {
  const framing = crop ?? DEFAULT_CROP;
  const origin = `${framing.x}% ${framing.y}%`;
  return {
    objectFit: 'cover',
    objectPosition: origin,
    transformOrigin: origin,
    transform: framing.scale > 1 ? `scale(${framing.scale})` : undefined,
  };
}
