// Shading shared by the poster card, the Home page and the cover framing editor, so the
// editor previews exactly where a card's chips and details darken the art.

/** Stands in for the palette shadow until it arrives, and for coverless entries. */
export const FALLBACK_SHADOW = "#0c0c0e";

/** Accent partner for FALLBACK_SHADOW: the neutral a monochrome cover's palette
 *  lands on (same 0.62 lightness as every extracted accent). */
export const FALLBACK_ACCENT = "#9e9ea6";

/** Darkens the top edge so the corner chips and score ring read on any art. */
export const TOP_SCRIM = "linear-gradient(to bottom, rgba(0, 0, 0, 0.38) 0%, rgba(0, 0, 0, 0) 24%)";

/** Bottom-up fade into a solid colour. `color` must be #rrggbb so alpha can be appended. */
export const scrimGradient = (color: string) =>
  `linear-gradient(to top, ${color} 0%, ${color}f2 30%, ${color}a6 50%, ${color}00 72%)`;

/** Left-to-right fade from a solid colour, for wide art with text on its left. */
export const sideScrimGradient = (color: string) =>
  `linear-gradient(90deg, ${color} 0%, ${color}db 28%, ${color}40 62%, ${color}00 80%)`;

/** The same for a poster card on its side, whose details reach two thirds across. */
export const wideCardScrimGradient = (color: string) =>
  `linear-gradient(90deg, ${color} 0%, ${color}eb 34%, ${color}b8 56%, ${color}4d 74%, ${color}00 92%)`;

/** Frame of a Platinum poster. Polished silver: the holo sweep reads best against a neutral metal. */
export const PLATINUM_FRAME = "linear-gradient(135deg, #f8fafc 0%, #a5b4c8 22%, #f1f5f9 40%, #7c8aa0 58%, #e2e8f0 76%, #b8c4d6 100%)";

/** Frame of a 10/10 poster. */
export const PERFECT_FRAME = "linear-gradient(135deg, #34d399, #a7f3d0 50%, #10b981)";
