// The choices a collection's page remembers. Kept apart from deck.ts so
// settings.ts can read them without importing the layout code (which reaches
// back to settings through media-config).

/** What the divider cards stand for. */
export type DeckGrouping = "eras" | "score" | "year" | "off";
/** Vertical 2:3 cards, or horizontal ones that show wide art uncropped. */
export type DeckShape = "vertical" | "horizontal";

export function isDeckGrouping(value: unknown): value is DeckGrouping {
  return value === "eras" || value === "score" || value === "year" || value === "off";
}
