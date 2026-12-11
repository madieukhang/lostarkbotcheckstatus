/**
 * Idempotent startup backfill populating `nameKey` on existing list entries
 * that predate the field or were inserted without it.
 */

import Blacklist from '../../models/Blacklist.js';
import Whitelist from '../../models/Whitelist.js';
import Watchlist from '../../models/Watchlist.js';
import { normalizeNameKey } from '../../utils/names.js';

const DEFAULT_BATCH_SIZE = 500;

export const MISSING_NAME_KEY_QUERY = Object.freeze({
  $or: [
    { nameKey: { $exists: false } },
    { nameKey: null },
    { nameKey: '' },
  ],
});

async function backfillModelNameKeys(model, batchSize) {
  let scanned = 0;
  let updated = 0;
  let lastId = null;

  while (true) {
    const filter = lastId
      ? { _id: { $gt: lastId }, ...MISSING_NAME_KEY_QUERY }
      : MISSING_NAME_KEY_QUERY;
    const docs = await model
      .find(filter, { _id: 1, name: 1 })
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean();
    if (docs.length === 0) break;

    lastId = docs[docs.length - 1]._id;
    scanned += docs.length;

    const ops = [];
    for (const doc of docs) {
      const nameKey = normalizeNameKey(doc.name);
      if (!nameKey) continue;
      ops.push({
        updateOne: {
          filter: { _id: doc._id, ...MISSING_NAME_KEY_QUERY },
          update: { $set: { nameKey } },
        },
      });
    }
    if (ops.length > 0) {
      const res = await model.bulkWrite(ops, { ordered: false });
      updated += Number(res?.modifiedCount ?? res?.nModified ?? 0);
    }
    if (docs.length < batchSize) break;
  }

  return { scanned, updated };
}

/**
 * Backfill missing `nameKey` values across blacklist, whitelist, and watchlist.
 * Safe to run on every boot and across overlapping replicas.
 * @param {object} [options]
 * @param {Array<object>} [options.models] - Mongoose list models to backfill
 * @param {number} [options.batchSize=500] - rows processed per bulkWrite chunk
 * @returns {Promise<{scanned: number, updated: number, failed: number}>}
 */
export async function backfillListNameKeys({
  models = [Blacklist, Whitelist, Watchlist],
  batchSize = DEFAULT_BATCH_SIZE,
} = {}) {
  const safeBatchSize = Math.max(1, Math.floor(Number(batchSize) || DEFAULT_BATCH_SIZE));
  const stats = { scanned: 0, updated: 0, failed: 0 };

  for (const model of models) {
    try {
      const res = await backfillModelNameKeys(model, safeBatchSize);
      stats.scanned += res.scanned;
      stats.updated += res.updated;
    } catch (err) {
      stats.failed += 1;
      console.warn(
        `[maintenance] nameKey backfill failed for ${model?.modelName || 'list'}:`,
        err?.message || err,
      );
    }
  }

  if (stats.scanned === 0 && stats.failed === 0) {
    console.log('[maintenance] nameKey backfill: nothing to do');
  } else {
    console.log(
      `[maintenance] nameKey backfill: scanned=${stats.scanned}, updated=${stats.updated}, failed=${stats.failed}`,
    );
  }
  return stats;
}
