import TrustedUser from '../../models/TrustedUser.js';
import { buildRosterCharacters, saveRosterSnapshotsBestEffort } from '../roster/index.js';
import { normalizeRosterNames } from '../../utils/names.js';

const MISSING_TRUSTED_ROSTER_QUERY = {
  $or: [
    { allCharacters: { $exists: false } },
    { allCharacters: { $size: 0 } },
  ],
};

export async function backfillTrustedRosterLinks({
  TrustedUserModel = TrustedUser,
  buildRosterCharactersFn = buildRosterCharacters,
  saveSnapshotsFn = saveRosterSnapshotsBestEffort,
  limit = 25,
} = {}) {
  const legacyEntries = await TrustedUserModel.find(MISSING_TRUSTED_ROSTER_QUERY)
    .sort({ addedAt: 1 })
    .limit(limit)
    .lean();

  if (legacyEntries.length === 0) {
    console.log('[maintenance] trusted roster backfill: nothing to do');
    return { scanned: 0, updated: 0, failed: 0 };
  }

  const stats = { scanned: legacyEntries.length, updated: 0, failed: 0 };
  for (const entry of legacyEntries) {
    try {
      const roster = await buildRosterCharactersFn(entry.name, {
        hiddenRosterFallback: true,
        timeoutMs: 10000,
      });
      // A Bible failure (403, 429, timeout) says nothing about the roster,
      // and any write takes the entry out of MISSING_TRUSTED_ROSTER_QUERY for good.
      if (!roster?.hasValidRoster && roster?.failReason) {
        stats.failed += 1;
        console.warn(`[maintenance] trusted roster backfill skipped ${entry.name}: ${roster.failReason}`);
        continue;
      }
      const allCharacters = normalizeRosterNames(
        entry.name,
        roster?.hasValidRoster ? roster.allCharacters : []
      );
      await TrustedUserModel.updateOne(
        { _id: entry._id, ...MISSING_TRUSTED_ROSTER_QUERY },
        {
          $set: {
            allCharacters,
            enrichmentSource: roster?.hasValidRoster ? 'bible' : 'manual',
            enrichedAt: new Date(),
          },
        }
      );
      if (roster?.hasValidRoster && Array.isArray(roster.rosterCharacters) && roster.rosterCharacters.length > 0) {
        await saveSnapshotsFn(roster.rosterCharacters, entry.name, { label: '[maintenance]' });
      }
      stats.updated += 1;
    } catch (err) {
      stats.failed += 1;
      console.warn(`[maintenance] trusted roster backfill failed for ${entry.name}: ${err.message}`);
    }
  }

  console.log(
    `[maintenance] trusted roster backfill: scanned=${stats.scanned}, updated=${stats.updated}, failed=${stats.failed}`
  );
  return stats;
}
