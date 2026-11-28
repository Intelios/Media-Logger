import { dbService, type MediaEntry, adultExclusionSql } from "./db";
import { isDashboardListAdultAllowed, isFeaturedAdultAllowed } from "./settings";
import { ADULT_ENTRY_TYPES } from "./media-config";

const adultEntryTypesSql = ADULT_ENTRY_TYPES.map((type) => `'${type.replace(/'/g, "''")}'`).join(', ');

function dashboardListAdultExclusionSql(): string {
  return isDashboardListAdultAllowed()
    ? ''
    : ` AND (entry_type IS NULL OR entry_type NOT IN (${adultEntryTypesSql}))`;
}

export const dashboardLogic = {
  async getFeaturedEntry(excludeId?: number): Promise<MediaEntry | null> {
    const db = await dbService.connect();
    // Pick from all visible entries so every (shown) item can be featured.
    // Optionally also exclude adult entries from the featured pool, independent
    // of the global Adult Media setting (adult entries stay visible elsewhere).
    const featuredAdultExclusion =
      isFeaturedAdultAllowed() ? '' : ` AND entry_type NOT IN (${adultEntryTypesSql})`;
    const baseWhere = `WHERE 1=1${adultExclusionSql()}${featuredAdultExclusion}`;
    // On a reroll, skip the entry that's already showing so it never repeats
    // back-to-back — unless it's the only match, in which case we keep it.
    const exclusion =
      excludeId != null && Number.isFinite(excludeId) ? ` AND id != ${Math.trunc(excludeId)}` : '';

    let where = baseWhere + exclusion;
    let totalCount =
      (await db.select<{ count: number }[]>(`SELECT COUNT(*) as count FROM entries ${where}`))[0]
        ?.count || 0;

    if (totalCount === 0 && exclusion) {
      // Excluding the current entry left nothing — fall back to the full pool.
      where = baseWhere;
      totalCount =
        (await db.select<{ count: number }[]>(`SELECT COUNT(*) as count FROM entries ${where}`))[0]
          ?.count || 0;
    }
    if (totalCount === 0) return null;

    const randomOffset = Math.floor(Math.random() * totalCount);
    const result = await db.select<MediaEntry[]>(
      `SELECT * FROM entries ${where} ORDER BY id ASC LIMIT 1 OFFSET $1`,
      [randomOffset]
    );
    return result[0] || null;
  },

  async getRecentEntries(): Promise<MediaEntry[]> {
    const db = await dbService.connect();
    return await db.select<MediaEntry[]>(
      `SELECT * FROM entries WHERE completion_date IS NOT NULL${adultExclusionSql()}${dashboardListAdultExclusionSql()} ORDER BY completion_date DESC, id DESC LIMIT 15`
    );
  },

  async getOnThisDayEntries(): Promise<MediaEntry[]> {
    const db = await dbService.connect();
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    // substr(completion_date, 6, 5) extracts 'MM-DD' from 'YYYY-MM-DD'
    return await db.select<MediaEntry[]>(
      `SELECT * FROM entries WHERE completion_date IS NOT NULL AND substr(completion_date, 6, 5) = $1${adultExclusionSql()}${dashboardListAdultExclusionSql()} ORDER BY completion_date DESC, id DESC LIMIT 12`,
      [`${month}-${day}`]
    );
  }
};
