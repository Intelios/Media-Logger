import { dbService, adultExclusionSql, type MediaEntry } from "./db";
import { invoke } from "@tauri-apps/api/core";

export interface Collection {
  id: number;
  name: string;
  description: string | null;
  created_date: string;
  sort_order: number; // Position under the Custom sort on the Collections screen
  item_count?: number; // Calculated field
  /** Mean score of its scored titles; null when none are. */
  average_score?: number | null;
  /** The first DECK_LIMIT covers in collection order, for the index's row. */
  deck?: CollectionDeckCover[];
}

export interface CollectionDeckCover {
  media_id: number;
  image_url: string;
  name: string;
  review_score: number | null;
  era_name: string | null;
  era_color: string | null;
}

/** How many covers the Collections index stands in a row per collection. */
export const DECK_LIMIT = 40;

// A named, colored sub-grouping within a collection. Eras are a pure overlay:
// they never reorder items, they only let the UI draw a bracket around the
// items that share an era. Items keep their sort_order.
export interface Era {
  id: number;
  collection_id: number;
  name: string;
  color: string; // hex, e.g. '#0EA5E9'
  sort_order: number;
  created_date: string;
}

// A MediaEntry as rendered inside a collection detail view, augmented with the
// era it belongs to (null when the item is ungrouped).
export interface CollectionItemView extends MediaEntry {
  era_id: number | null;
  era_name: string | null;
  era_color: string | null;
}

export const collectionsLogic = {
  // 1. Get All Collections with stats
  async getAllCollections(): Promise<Collection[]> {
    const db = await dbService.connect();

    // Fetch collections with item counts in one query (avoids per-collection COUNT queries).
    // Join through to entries so item_count reflects only entries that resolve and pass the
    // adult filter — the exclusion goes in the ON clause (not WHERE) so empty collections
    // still count 0. COUNT(m.id) then only tallies rows where the entries join succeeded.
    // Returned in the Custom order; the Collections screen re-sorts in memory
    // when another sort mode is active (see `src/lib/collections/sorting.ts`).
    const cols = await db.select<(Collection & { item_count: number })[]>(
      `SELECT c.id, c.name, c.description, c.created_date, c.sort_order, COUNT(m.id) as item_count,
              AVG(m.review_score) AS average_score
       FROM collections c
       LEFT JOIN collection_items ci ON ci.collection_id = c.id
       LEFT JOIN entries m ON ci.media_id = m.id${adultExclusionSql()}
       GROUP BY c.id, c.name, c.description, c.created_date, c.sort_order
       ORDER BY c.sort_order ASC, c.name ASC`
    );

    // The deck: the first DECK_LIMIT covers per collection, in collection
    // order, with each one's era for the dividers between them. A window
    // function ranks each collection's candidates in the DB so at most
    // DECK_LIMIT rows per collection cross the bridge, never every item.
    // Adult entries are excluded when the Adult Media setting is off
    // (m.entry_type resolves unambiguously — neither collection_items nor
    // collection_eras has an entry_type column).
    const deckRows = await db.select<({ collection_id: number } & CollectionDeckCover)[]>(
      `SELECT collection_id, media_id, image_url, name, review_score, era_name, era_color
       FROM (
         SELECT ci.collection_id AS collection_id, m.id AS media_id, m.image_url AS image_url,
                m.name AS name, m.review_score AS review_score,
                ce.name AS era_name, ce.color AS era_color,
                ROW_NUMBER() OVER (
                  PARTITION BY ci.collection_id
                  ORDER BY ci.sort_order ASC, ci.id ASC
                ) AS rn
         FROM collection_items ci
         JOIN entries m ON ci.media_id = m.id
         LEFT JOIN collection_eras ce ON ce.id = ci.era_id
         WHERE m.image_url IS NOT NULL AND m.image_url <> ''${adultExclusionSql()}
       )
       WHERE rn <= ${DECK_LIMIT}
       ORDER BY collection_id ASC, rn ASC`
    );

    const deckByCollection = new Map<number, CollectionDeckCover[]>();
    for (const { collection_id, ...cover } of deckRows) {
      const existing = deckByCollection.get(collection_id) || [];
      existing.push(cover);
      deckByCollection.set(collection_id, existing);
    }

    for (const col of cols) {
      col.deck = deckByCollection.get(col.id) || [];
    }

    return cols;
  },

  // 2. Get Items in a Collection. Adult entries are left out when the Adult
  // Media setting is off, as on the index (m.entry_type resolves
  // unambiguously: neither collection_items nor collection_eras has one).
  async getCollectionItems(collectionId: number): Promise<CollectionItemView[]> {
    const db = await dbService.connect();
    return await db.select<CollectionItemView[]>(
        `SELECT m.*, ce.id AS era_id, ce.name AS era_name, ce.color AS era_color,
                (SELECT p.name FROM entries p WHERE p.id = m.parent_entry_id) AS parent_name,
                (SELECT COUNT(*) FROM entries c WHERE c.parent_entry_id = m.id) AS expansion_count
         FROM collection_items ci
         JOIN entries m ON ci.media_id = m.id
         LEFT JOIN collection_eras ce ON ce.id = ci.era_id
         WHERE ci.collection_id = $1${adultExclusionSql()}
         ORDER BY ci.sort_order ASC, ci.id ASC`,
        [collectionId]
    );
  },

  // 2b. Get all eras for a collection, ordered by their sort_order
  async getEras(collectionId: number): Promise<Era[]> {
    const db = await dbService.connect();
    return await db.select<Era[]>(
      `SELECT * FROM collection_eras
       WHERE collection_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [collectionId]
    );
  },

  // 2c. Persist a full era list for a collection (create/update/delete/reorder
  // reconciled in one pass — the modal edits a local copy and commits on save).
  async saveEras(collectionId: number, eras: Era[]) {
    const db = await dbService.connect();
    const existing = await this.getEras(collectionId);
    const existingById = new Map(existing.map(e => [e.id, e]));
    const incomingIds = new Set(eras.filter(e => e.id > 0).map(e => e.id));

    for (const era of existing) {
      if (!incomingIds.has(era.id)) {
        // Items referencing a removed era become ungrouped (no FK enforcement).
        await db.execute("UPDATE collection_items SET era_id = NULL WHERE era_id = $1", [era.id]);
        await db.execute("DELETE FROM collection_eras WHERE id = $1", [era.id]);
      }
    }

    for (let i = 0; i < eras.length; i++) {
      const era = eras[i];
      if (era.id > 0 && existingById.has(era.id)) {
        await db.execute(
          "UPDATE collection_eras SET name = $1, color = $2, sort_order = $3 WHERE id = $4",
          [era.name, era.color, i, era.id]
        );
      } else if (era.id <= 0) {
        await db.execute(
          "INSERT INTO collection_eras (collection_id, name, color, sort_order, created_date) VALUES ($1, $2, $3, $4, datetime('now'))",
          [collectionId, era.name, era.color, i]
        );
      }
    }
  },

  // 2d. Assign (or clear) an item's era. Eras never move the item — only the
  // era_id reference changes, so the item stays exactly where it was sorted.
  async setItemEra(collectionId: number, mediaId: number, eraId: number | null) {
    const db = await dbService.connect();
    await db.execute(
      "UPDATE collection_items SET era_id = $1 WHERE collection_id = $2 AND media_id = $3",
      [eraId, collectionId, mediaId]
    );
  },

  // 3. Create Collection. A new collection lands at the end of the Custom
  // order rather than sharing position 0 with whatever is already first.
  async createCollection(name: string, description: string) {
    const db = await dbService.connect();
    await db.execute(
        `INSERT INTO collections (name, description, created_date, sort_order)
         VALUES ($1, $2, datetime('now'), (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM collections))`,
        [name, description]
    );
  },

  // 4. Update Collection
  async updateCollection(id: number, name: string, description: string) {
    const db = await dbService.connect();
    await db.execute(
      "UPDATE collections SET name = $1, description = $2 WHERE id = $3",
      [name, description, id]
    );
  },

  // 5. Delete Collection
  async deleteCollection(id: number) {
    const db = await dbService.connect();
    await db.execute("DELETE FROM collection_items WHERE collection_id = $1", [id]);
    await db.execute("DELETE FROM collection_eras WHERE collection_id = $1", [id]);
    await db.execute("DELETE FROM collections WHERE id = $1", [id]);
  },

  // 5. Add Items to Collection
  async addItems(collectionId: number, mediaIds: number[]) {
    if (mediaIds.length === 0) return;
    const db = await dbService.connect();
    await invoke('database_add_collection_items', {
      databaseUrl: db.path,
      collectionId,
      mediaIds,
    });
  },

  // 6. Remove Item
  async removeItem(collectionId: number, mediaId: number) {
    const db = await dbService.connect();
    await db.execute("DELETE FROM collection_items WHERE collection_id = $1 AND media_id = $2", [collectionId, mediaId]);
  },

  // 7. Update Item Order. `mediaIds` is the order of the items on screen,
  // which leaves out adult entries while Adult Media is off. They fill the
  // positions the shown items held, so hidden items keep their own places
  // instead of colliding with the renumbered ones.
  async updateItemOrder(collectionId: number, mediaIds: number[]) {
    const db = await dbService.connect();
    const stored = await db.select<{ media_id: number }[]>(
      `SELECT media_id FROM collection_items WHERE collection_id = $1 ORDER BY sort_order ASC, id ASC`,
      [collectionId]
    );
    const shown = new Set(mediaIds);
    const next = mediaIds[Symbol.iterator]();
    const fullOrder = stored.map(({ media_id }) => (shown.has(media_id) ? next.next().value ?? media_id : media_id));
    await invoke('database_reorder_collection_items', {
      databaseUrl: db.path,
      collectionId,
      mediaIds: fullOrder,
    });
  },

  // 8. Update the Custom order of the collections themselves. Takes the full
  // list in its new order — positions are rewritten from the array index.
  async updateCollectionOrder(collectionIds: number[]) {
    const db = await dbService.connect();
    await invoke('database_reorder_collections', {
      databaseUrl: db.path,
      collectionIds,
    });
  }
};
