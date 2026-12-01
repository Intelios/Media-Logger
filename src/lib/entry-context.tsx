import type { ReactNode } from "react";
import { BookOpen, Check, Disc3, Film, Gamepad2, Heart, Monitor } from "lucide-react";
import type { EntryCardSummary, MediaEntry } from "./db";

/** One byline or status line on a card ("by Author", "on Platform"). */
export interface MediaCardContextItem {
  label: string;
  value: string;
  icon: ReactNode;
  /** The profile system's type key; null means no profile page is possible. */
  profileType: string | null;
  badgeClass?: string;
  /** Lead word for the card's byline ("by", "on"); omitted for status items. */
  lead?: string;
}

/** Bylines and status for an entry, by type; an entry can carry several. */
export const getContextInfo = (entry: MediaEntry | EntryCardSummary): MediaCardContextItem[] => {
  const type = (entry.entry_type || "").toLowerCase();
  const items: MediaCardContextItem[] = [];

  if (type.includes("album") && entry.artist) {
    items.push({ label: "Artist", value: entry.artist, icon: <Disc3 size={12} />, profileType: "artist", lead: "by" });
  }
  if (type.includes("book") && entry.author) {
    items.push({ label: "Author", value: entry.author, icon: <BookOpen size={12} />, profileType: "author", lead: "by" });
  }
  if (type.includes("game") && entry.platform) {
    items.push({ label: "Platform", value: entry.platform, icon: <Gamepad2 size={12} />, profileType: "platform", lead: "on" });
  }
  if (type.includes("jav") || type.includes("hentai")) {
    if (entry.actress) {
      items.push({ label: "Actress", value: entry.actress, icon: <Heart size={12} />, profileType: "actress", lead: "with" });
    }
    if (entry.director) {
      items.push({ label: "Director/Studio", value: entry.director, icon: <Film size={12} />, profileType: "director", lead: "from" });
    }
  }
  if (type.includes("visual novel")) {
    if (entry.is_completed === 1) {
      items.push({ label: "Status", value: "Completed", icon: <Check size={12} className="text-emerald-400" />, profileType: null, badgeClass: "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" });
    } else if (entry.update_version) {
      items.push({ label: "Version", value: entry.update_version, icon: <Monitor size={12} />, profileType: null, lead: "played to" });
    }
  }
  return items;
};

/**
 * Drops a profile's own name from the bylines, for cards shown on that
 * profile's page: "on PC" says nothing on PC's page. Other names in the same
 * byline stay; a byline left empty goes.
 */
export const omitProfileFromContext = (
  items: MediaCardContextItem[],
  profile: { type: string; name: string } | undefined,
): MediaCardContextItem[] => {
  if (!profile) return items;
  return items.flatMap((item) => {
    if (item.profileType !== profile.type) return [item];
    const names = item.value.split(",").map((name) => name.trim()).filter(Boolean);
    const remaining = names.filter((name) => name !== profile.name);
    if (remaining.length === names.length) return [item];
    return remaining.length > 0 ? [{ ...item, value: remaining.join(", ") }] : [];
  });
};
