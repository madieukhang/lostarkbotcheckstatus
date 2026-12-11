/**
 * Snapshot data for /la-list view.
 *
 * Loads only the compact RosterSnapshot projection for the characters visible
 * on the active page (and their tracked alts), using the case-insensitive name
 * index instead of reading the entire roster_snapshots collection.
 */

import RosterSnapshot from '../../../models/RosterSnapshot.js';
import { CASE_INSENSITIVE_COLLATION } from '../../../models/collation.js';
import { buildNameKeyMap, normalizeNameKey } from '../../../utils/names.js';

export const LIST_VIEW_SNAPSHOT_PROJECTION = Object.freeze({
  _id: 0,
  name: 1,
  classId: 1,
  itemLevel: 1,
  combatScore: 1,
  world: 1,
});

/**
 * Collect unique character names (primary + tracked alts) across the visible
 * list entries so one indexed `$in` snapshot query decorates both the page and
 * any evidence card opened from it.
 * @param {Array<object>} entries
 * @returns {string[]}
 */
export function collectListViewSnapshotNames(entries = []) {
  const uniqueByKey = new Map();
  for (const entry of entries || []) {
    for (const rawName of [entry?.name, ...(entry?.allCharacters || [])]) {
      const trimmed = String(rawName || '').trim();
      const key = normalizeNameKey(trimmed);
      if (key && !uniqueByKey.has(key)) uniqueByKey.set(key, trimmed);
    }
  }
  return [...uniqueByKey.values()];
}

export async function loadListViewStatMap({
  RosterSnapshotModel = RosterSnapshot,
  names = null,
} = {}) {
  try {
    if (Array.isArray(names)) {
      const uniqueByKey = new Map();
      for (const raw of names) {
        const trimmed = String(raw || '').trim();
        const key = normalizeNameKey(trimmed);
        if (key && !uniqueByKey.has(key)) uniqueByKey.set(key, trimmed);
      }
      const uniqueNames = [...uniqueByKey.values()];
      if (uniqueNames.length === 0) return new Map();

      let query = RosterSnapshotModel.find(
        { name: { $in: uniqueNames } },
        LIST_VIEW_SNAPSHOT_PROJECTION,
      );
      if (typeof query?.collation === 'function') {
        query = query.collation(CASE_INSENSITIVE_COLLATION);
      }
      const snapshots = await query.lean();
      return buildNameKeyMap(snapshots);
    }

    const snapshots = await RosterSnapshotModel
      .find({}, LIST_VIEW_SNAPSHOT_PROJECTION)
      .lean();
    return buildNameKeyMap(snapshots);
  } catch (err) {
    // Class/stat decoration is useful but must not make the list unavailable.
    console.warn('[list-view] Snapshot preload failed:', err.message);
    return new Map();
  }
}
