import config from '../../config.js';
import { getClassName, resolveClassId } from '../../models/Class.js';
import { mapWithConcurrency } from '../../utils/async.js';
import { normalizeCharacterName, normalizeNameKey } from '../../utils/names.js';
import { buildRosterCharacters } from '../roster/buildRosterCharacters.js';
import { normalizeCombatScore } from '../roster/parsers.js';
import {
  createNameSuggestionContext,
  fetchNameSuggestions,
} from '../roster/search.js';
import { higherItemLevel, saveRosterSnapshotsBestEffort } from '../roster/rosterSnapshots.js';
import { getWorkerHealth } from '../worker/heartbeat.js';
import {
  asciiFoldName,
  buildDiaeresisDigraphVariants,
  chooseCanonicalSuggestion,
  recoverViaPrefixIndel,
  recoverViaPrefixTransposition,
  recoverViaVisualSubstitution,
} from './nameRecovery.js';
import { applyMarkedSiblingLevelCorrections } from './partyCorrections.js';

const LOOKUP_RESOLVED = 'resolved';
const LOOKUP_UNRESOLVED = 'unresolved';
const LOOKUP_UNAVAILABLE = 'unavailable';
// A snapshot older than this is looked up again when its name is checked, so
// names that keep showing up in checks refresh without a background job.
const STALE_SNAPSHOT_MS = 7 * 24 * 60 * 60 * 1000;
// A thin snapshot (missing CP or server, e.g. from offline search-direct)
// upgrades sooner when the worker is back online, while still waiting 24h so
// hidden-roster characters do not retry on every check.
const THIN_SNAPSHOT_REFRESH_MS = 24 * 60 * 60 * 1000;
// Stale names refreshed per check, oldest first, in one parallel round.
const STALE_REFRESH_LIMIT = 3;

const SUGGESTION_MATCH_LOGGERS = {
  diacritic: ({ originalName, chosenName }) =>
    `[listcheck] Diacritic-tolerant match: OCR'd "${originalName}" -> canonical "${chosenName}"`,
  fuzzy: ({ originalName, chosenName, distance, maxDistance }) =>
    `[listcheck] Fuzzy match (edit dist ${distance} <= ${maxDistance}): OCR'd "${originalName}" -> canonical "${chosenName}"`,
  lookalike: ({ originalName, chosenName }) =>
    `[listcheck] Look-alike match: OCR'd "${originalName}" -> canonical "${chosenName}"`,
  default: ({ originalName, chosenName }) =>
    `[listcheck] Search canonical match: OCR'd "${originalName}" -> canonical "${chosenName}"`,
};

function formatSuggestionMatchLog(reason, context) {
  return (SUGGESTION_MATCH_LOGGERS[reason] || SUGGESTION_MATCH_LOGGERS.default)(context);
}

// Typo recovery in the order it is tried. The first strategy that finds a
// match decides, and the later ones never run, so they spend none of the
// request budget the deep phase shares.
const DEEP_RECOVERY_STRATEGIES = Object.freeze([
  { label: 'Visual-substitution recovery', recover: recoverViaVisualSubstitution },
  { label: 'Prefix-transposition recovery', recover: recoverViaPrefixTransposition },
  { label: 'Prefix-indel recovery', recover: recoverViaPrefixIndel },
]);

function isThinSnapshot(item) {
  return !normalizeCombatScore(item?.snapCombatScore) || !String(item?.snapWorld || '').trim();
}

/**
 * Checked names whose snapshot should be refreshed, oldest first: any snapshot
 * older than a week, plus thin snapshots (missing CP or server) older than 24h
 * when the worker is online. A result without a snapshot date is left alone.
 * @param {object[]} results - list-check results
 * @param {{now?: number, workerOnline?: boolean}} [options]
 * @returns {object[]} at most STALE_REFRESH_LIMIT results
 */
function selectStaleSnapshotItems(results, { now = Date.now(), workerOnline = false } = {}) {
  return results
    .map((item) => ({ item, updatedAt: new Date(item.snapUpdatedAt ?? NaN).getTime() }))
    .filter(({ item, updatedAt }) => {
      if (!item.snapClassId || !item.snapItemLevel || !Number.isFinite(updatedAt)) return false;
      const ageMs = now - updatedAt;
      if (ageMs > STALE_SNAPSHOT_MS) return true;
      return workerOnline && isThinSnapshot(item) && ageMs > THIN_SNAPSHOT_REFRESH_MS;
    })
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(0, STALE_REFRESH_LIMIT)
    .map(({ item }) => item);
}

function extractExactHiddenMeta(roster, name) {
  const meta = roster?.targetMeta;
  if (!meta) return null;
  if (normalizeNameKey(meta.name) !== normalizeNameKey(name)) return null;
  const itemLevel = Number(meta.itemLevel) || 0;
  const classId = String(meta.classId || '').trim();
  if (!classId || !(itemLevel > 0)) return null;
  return {
    name: normalizeCharacterName(meta.name) || name,
    classId,
    itemLevel,
    combatScore: normalizeCombatScore(meta.combatScore),
    world: String(meta.world || '').trim(),
  };
}

function queueRosterSiblingSnapshots(targetMap, rosterCharacters, rosterName, { skipKey = '' } = {}) {
  for (const character of rosterCharacters || []) {
    const charName = String(character?.name || '').trim();
    const key = normalizeNameKey(charName);
    if (!key || key === skipKey || targetMap.has(key)) continue;
    targetMap.set(key, {
      name: charName,
      classId: String(character?.classId || '').trim(),
      itemLevel: character?.itemLevel,
      combatScore: normalizeCombatScore(character?.combatScore),
      world: String(character?.world || '').trim(),
      rosterName,
    });
  }
}

/**
 * Stats for one exact name: the roster page through the worker when it is
 * online, else Bible's name search. A near match is never taken. Visible
 * roster fetches also return sibling records so one lookup refreshes the whole
 * roster's snapshots without extra network requests.
 * @param {string} name - checked name
 * @param {{online: boolean, searchOptions: Function, lookupTimeoutMs: number}} route
 * @returns {Promise<{match: object, siblings: object[], rosterName: string}|null>}
 */
async function fetchExactStats(name, { online, searchOptions, lookupTimeoutMs }) {
  const isName = (candidate) => normalizeNameKey(candidate) === normalizeNameKey(name);
  if (online) {
    const roster = await buildRosterCharacters(name, {
      viaWorker: true,
      retryOnRateLimit: false,
      timeoutMs: lookupTimeoutMs,
    }).catch((err) => {
      console.warn(`[listcheck] Stale refresh worker lookup threw for ${name}, using search: ${err.message}`);
      return null;
    });
    if (roster?.hasValidRoster) {
      const record = roster.rosterCharacters?.find((c) => isName(c.name)) || null;
      if (record) {
        return {
          match: record,
          siblings: roster.rosterCharacters || [],
          rosterName: record.name || name,
        };
      }
    }
    const hiddenMeta = extractExactHiddenMeta(roster, name);
    if (hiddenMeta) {
      return { match: hiddenMeta, siblings: [], rosterName: '' };
    }
  }
  const suggestions = await fetchNameSuggestions(name, searchOptions());
  const match = suggestions?.find((suggestion) => isName(suggestion.name));
  return match
    ? { match: { classId: match.cls, itemLevel: match.itemLevel }, siblings: [], rosterName: '' }
    : null;
}

// Stats only: the name, how its identity was verified and its alts stay as the
// snapshot and the list lookups left them.
function applyStaleRefresh(item, { classId, itemLevel, combatScore, world }) {
  if (classId) Object.assign(item, { snapClassId: classId, snapClassName: getClassName(classId) });
  item.snapItemLevel = higherItemLevel(item.snapItemLevel, itemLevel);
  const cleanedCombatScore = normalizeCombatScore(combatScore);
  if (cleanedCombatScore) item.snapCombatScore = cleanedCombatScore;
  const normalizedWorld = String(world || '').trim();
  if (normalizedWorld) item.snapWorld = normalizedWorld;
  return {
    name: item.name,
    classId: item.snapClassId,
    itemLevel: item.snapItemLevel,
    combatScore: item.snapCombatScore,
    world: normalizedWorld,
  };
}

/**
 * Refresh and save the stats of stale checked names. A name Bible no longer
 * lists keeps its old stats, and a later check tries it again. When a visible
 * roster is fetched via the worker, all sibling snapshots are saved together
 * and reused for other results from the same roster in this batch.
 * @param {object[]} items - from selectStaleSnapshotItems
 * @param {{online: boolean, searchOptions: Function, lookupTimeoutMs: number, concurrency: number}} route
 * @param {{allResults?: object[], prefetchedByKey?: Map<string, object>}} [options]
 * @returns {Promise<void>}
 */
async function refreshStaleSnapshots(items, route, { allResults = [], prefetchedByKey = new Map() } = {}) {
  if (items.length === 0) return;
  const fetchedByKey = new Map(prefetchedByKey);
  const toSaveByKey = new Map();
  const refreshedKeys = new Set();

  await mapWithConcurrency(items, route.concurrency, async (item) => {
    try {
      const itemKey = normalizeNameKey(item.name);
      const cached = fetchedByKey.get(itemKey);
      if (cached) {
        const merged = applyStaleRefresh(item, cached);
        toSaveByKey.set(itemKey, cached.rosterName ? { ...merged, rosterName: cached.rosterName } : merged);
        refreshedKeys.add(itemKey);
        return;
      }
      const fetched = await fetchExactStats(item.name, route);
      if (!fetched?.match) return;
      if (fetched.siblings.length > 0) {
        for (const sibling of fetched.siblings) {
          const sibKey = normalizeNameKey(sibling?.name);
          if (sibKey && !fetchedByKey.has(sibKey)) {
            fetchedByKey.set(sibKey, { ...sibling, rosterName: fetched.rosterName });
          }
        }
        queueRosterSiblingSnapshots(toSaveByKey, fetched.siblings, fetched.rosterName, { skipKey: itemKey });
      }
      const merged = applyStaleRefresh(item, fetched.match);
      toSaveByKey.set(itemKey, fetched.rosterName ? { ...merged, rosterName: fetched.rosterName } : merged);
      refreshedKeys.add(itemKey);
    } catch (err) {
      console.warn(`[listcheck] Stale snapshot refresh skipped for ${item.name}: ${err.message}`);
    }
  });

  // Propagate freshly fetched sibling stats to other already-resolved items in
  // the same check batch so the rendered card matches what was just persisted.
  for (const other of allResults) {
    const key = normalizeNameKey(other?.name);
    if (!key || refreshedKeys.has(key) || !other.snapClassId || !other.snapItemLevel) continue;
    const sibling = fetchedByKey.get(key);
    if (!sibling) continue;
    const existingSave = toSaveByKey.get(key);
    const merged = applyStaleRefresh(other, sibling);
    if (existingSave) {
      toSaveByKey.set(key, {
        ...existingSave,
        ...merged,
        rosterName: existingSave.rosterName || '',
      });
    }
  }

  await saveRosterSnapshotsBestEffort([...toSaveByKey.values()], '', { label: '[listcheck]' });
}

export async function enrichListCheckResults(
  results,
  { suggestionCache, suggestionContext } = {},
) {
  const itemsNeedingEnrichment = results.filter(
    (item) => !item.snapClassId || !item.snapItemLevel
  );
  const hasRefreshCandidates = selectStaleSnapshotItems(results, { workerOnline: true }).length > 0;
  if (itemsNeedingEnrichment.length === 0 && !hasRefreshCandidates) {
    return { correctionApplied: false, correctionMs: 0 };
  }

  // Worker health is checked once for the whole batch. A healthy worker gets
  // the richer roster-page route; every worker miss falls back to the direct
  // lightweight search endpoint.
  const health = await getWorkerHealth()
    .catch(() => ({ online: false, reason: 'health-check-threw' }));
  const staleItems = selectStaleSnapshotItems(results, { workerOnline: health.online });
  if (itemsNeedingEnrichment.length === 0 && staleItems.length === 0) {
    return { correctionApplied: false, correctionMs: 0 };
  }
  const concurrency = config.listcheckRosterLookupConcurrency;
  const lookupTimeoutMs = config.listcheckRosterLookupTimeoutMs;
  const deepLimit = config.listcheckSimilarLookupLimit;
  const enrichStartedAt = Date.now();
  const mode = health.online ? 'worker-meta' : 'search-direct';
  const pendingSnapshots = new Map();
  const prefetchedSiblingsByKey = new Map();
  const lookupContext = suggestionContext || createNameSuggestionContext({
    cache: suggestionCache,
    maxNetworkLookups: config.listcheckSuggestionLookupBudget,
  });
  let workerResolved = 0;

  function searchOptions(extra = {}) {
    return {
      timeoutMs: lookupTimeoutMs,
      suggestionCache,
      suggestionContext: lookupContext,
      ...extra,
    };
  }
  const staleRoute = { online: health.online, searchOptions, lookupTimeoutMs, concurrency };
  if (itemsNeedingEnrichment.length === 0) {
    // Only stale stats to refresh: no name gets resolved, so the party-level
    // corrections below stay as they were without this refresh.
    await refreshStaleSnapshots(staleItems, staleRoute, { allResults: results });
    return { correctionApplied: false, correctionMs: 0 };
  }

  function applyEnrichment(
    item,
    { classId, itemLevel, combatScore, world = '', rosterName = '' },
    verificationSource,
  ) {
    const cleanedCombatScore = normalizeCombatScore(combatScore);
    const normalizedWorld = String(world || '').trim();
    Object.assign(item, {
      identityVerified: true,
      identityVerificationSource: verificationSource,
      ...(classId ? {
        snapClassId: classId,
        snapClassName: getClassName(classId),
      } : {}),
      ...(typeof itemLevel === 'number' && itemLevel > 0 ? { snapItemLevel: itemLevel } : {}),
      ...(cleanedCombatScore ? { snapCombatScore: cleanedCombatScore } : {}),
      ...(normalizedWorld ? { snapWorld: normalizedWorld } : {}),
    });
    pendingSnapshots.set(normalizeNameKey(item.name), {
      name: item.name,
      itemLevel,
      classId,
      combatScore,
      // Only the roster-page route can report a server · the name-search
      // endpoint returns name/class/ilvl and nothing else. Passing '' is
      // safe either way: upsertRosterSnapshots skips empty values rather
      // than blanking a server an earlier scrape already stored.
      world,
      ...(rosterName ? { rosterName } : {}),
    });
  }

  function applySuggestionMatch(item, originalName, match) {
    const { chosen, reason, distance, maxDistance } = match;
    const chosenName = normalizeCharacterName(chosen.name);
    if (!chosenName) return LOOKUP_UNRESOLVED;

    if (chosenName !== originalName) {
      console.log(formatSuggestionMatchLog(reason, {
        originalName,
        chosenName,
        distance,
        maxDistance,
      }));
      item.name = chosenName;
    }

    applyEnrichment(item, {
      classId: chosen.cls || '',
      itemLevel: Number(chosen.itemLevel) || 0,
    }, 'bible-search');
    return LOOKUP_RESOLVED;
  }

  function applyRecoveredSuggestion(item, originalName, recovered, label) {
    const recoveredName = normalizeCharacterName(recovered?.name);
    if (!recoveredName) return LOOKUP_UNRESOLVED;
    console.log(
      `[listcheck] ${label}: OCR'd "${originalName}" -> canonical "${recoveredName}"`
    );
    if (recoveredName !== originalName) item.name = recoveredName;
    applyEnrichment(item, {
      classId: recovered.cls || '',
      itemLevel: Number(recovered.itemLevel) || 0,
    }, 'bible-search');
    return LOOKUP_RESOLVED;
  }

  /**
   * Fast phase: one exact query plus at most one ASCII-fold retry. This phase
   * runs for the full batch before any speculative recovery can occupy a lane.
   */
  async function applyPrimarySearchEnrichment(item) {
    const originalName = item.name;
    let suggestions = await fetchNameSuggestions(originalName, searchOptions());
    if (suggestions === null) return LOOKUP_UNAVAILABLE;

    if (suggestions.length === 0) {
      const folded = asciiFoldName(originalName);
      if (folded && folded !== normalizeNameKey(originalName)) {
        console.log(
          `[listcheck] Search empty for "${originalName}", retrying with ASCII fold "${folded}"`
        );
        suggestions = await fetchNameSuggestions(folded, searchOptions());
        if (suggestions === null) return LOOKUP_UNAVAILABLE;
      }
    }

    const match = chooseCanonicalSuggestion(originalName, suggestions);
    return match
      ? applySuggestionMatch(item, originalName, match)
      : LOOKUP_UNRESOLVED;
  }

  /**
   * Slow phase: typo/visual recovery. Only the first bounded set of unresolved
   * rows reaches this function, and all calls share the same request budget.
   */
  async function applyDeepSearchRecovery(item) {
    const originalName = item.name;
    for (const variant of buildDiaeresisDigraphVariants(originalName)) {
      const variantSuggestions = await fetchNameSuggestions(variant, searchOptions());
      if (variantSuggestions === null) return LOOKUP_UNAVAILABLE;
      const variantMatch = chooseCanonicalSuggestion(variant, variantSuggestions);
      if (variantMatch) {
        console.log(
          `[listcheck] Diaeresis-digraph recovery: OCR'd "${originalName}" -> query "${variant}"`
        );
        return applySuggestionMatch(item, originalName, variantMatch);
      }
    }

    const recoveryOptions = searchOptions({ recoveryCandidateLimit: deepLimit });
    for (const { label, recover } of DEEP_RECOVERY_STRATEGIES) {
      const recovered = await recover(originalName, recoveryOptions);
      if (recovered) return applyRecoveredSuggestion(item, originalName, recovered, label);
    }
    return LOOKUP_UNRESOLVED;
  }

  const primaryStatuses = await mapWithConcurrency(
    itemsNeedingEnrichment,
    concurrency,
    async (item) => {
      try {
        if (!health.online) {
          return applyPrimarySearchEnrichment(item);
        }

        let roster = null;
        try {
          roster = await buildRosterCharacters(item.name, {
            viaWorker: true,
            retryOnRateLimit: false,
            timeoutMs: lookupTimeoutMs,
          });
        } catch (workerErr) {
          console.warn(
            `[listcheck] Worker enrichment threw for ${item.name}, falling back to search-direct: ${workerErr.message}`
          );
        }

        // Important: this fallback is intentionally direct. Passing
        // viaWorker:true here would send the retry back through the route that
        // just failed. Hidden-roster pages still carry the queried character's
        // header stats (class, ilvl, CP, server), so reuse them before falling
        // back to search-direct.
        if (!roster || !roster.hasValidRoster) {
          const hiddenMeta = extractExactHiddenMeta(roster, item.name);
          if (hiddenMeta) {
            if (hiddenMeta.name !== item.name) item.name = hiddenMeta.name;
            applyEnrichment(item, hiddenMeta, 'bible-roster');
            workerResolved += 1;
            return LOOKUP_RESOLVED;
          }
          return applyPrimarySearchEnrichment(item);
        }

        const requestedItemKey = normalizeNameKey(item.name);
        const targetRecord = (roster.rosterCharacters || []).find(
          (character) => normalizeNameKey(character.name) === requestedItemKey
        );
        if (targetRecord?.name) {
          const canonical = normalizeCharacterName(targetRecord.name);
          if (canonical && canonical !== item.name) item.name = canonical;
        }

        const classId = targetRecord?.classId
          || (roster.targetClassName ? resolveClassId(roster.targetClassName) : '')
          || '';
        const rosterItemLevel = typeof roster.targetItemLevel === 'number'
          ? roster.targetItemLevel
          : 0;
        if (!classId && !rosterItemLevel) {
          return applyPrimarySearchEnrichment(item);
        }

        const itemKey = normalizeNameKey(item.name);
        applyEnrichment(item, {
          classId,
          itemLevel: rosterItemLevel,
          combatScore: roster.targetCombatScore || targetRecord?.combatScore || '',
          // Stamped identically on every record because the server
          // belongs to the roster · the first one answers when the
          // queried name is not itself in the parsed list.
          world: targetRecord?.world || roster.rosterCharacters?.[0]?.world || '',
          rosterName: item.name,
        }, 'bible-roster');
        if (roster.rosterVisibility === 'visible' && Array.isArray(roster.rosterCharacters)) {
          queueRosterSiblingSnapshots(pendingSnapshots, roster.rosterCharacters, item.name, { skipKey: itemKey });
          for (const sibling of roster.rosterCharacters) {
            const sibKey = normalizeNameKey(sibling?.name);
            if (sibKey && sibKey !== itemKey && !prefetchedSiblingsByKey.has(sibKey)) {
              prefetchedSiblingsByKey.set(sibKey, { ...sibling, rosterName: item.name });
            }
          }
        }
        if (roster.rosterVisibility === 'visible' && Array.isArray(roster.allCharacters)) {
          item.discoveredAlts = roster.allCharacters.filter(
            (name) => normalizeNameKey(name) !== itemKey
          );
        }
        workerResolved += 1;
        return LOOKUP_RESOLVED;
      } catch (err) {
        console.warn(`[listcheck] Enrichment (${mode}) skipped for ${item.name}: ${err.message}`);
        return LOOKUP_UNAVAILABLE;
      }
    },
  );

  const unresolvedItems = itemsNeedingEnrichment.filter(
    (_item, index) => primaryStatuses[index] === LOOKUP_UNRESOLVED
  );
  const deepCandidates = unresolvedItems.slice(0, deepLimit);
  const deepStatuses = await mapWithConcurrency(
    deepCandidates,
    concurrency,
    async (item) => {
      try {
        return await applyDeepSearchRecovery(item);
      } catch (err) {
        console.warn(`[listcheck] Deep recovery skipped for ${item.name}: ${err.message}`);
        return LOOKUP_UNAVAILABLE;
      }
    },
  );

  // Propagate freshly fetched visible-roster siblings to already-cached
  // items in this batch (excluding stale items, which refreshStaleSnapshots
  // merges below using the same prefetched map) while preserving higher ilvl.
  const staleItemSet = new Set(staleItems);
  const enrichedItemSet = new Set(itemsNeedingEnrichment);
  for (const other of results) {
    if (staleItemSet.has(other) || enrichedItemSet.has(other)) continue;
    if (!other.snapClassId || !other.snapItemLevel) continue;
    const key = normalizeNameKey(other.name);
    const sibling = prefetchedSiblingsByKey.get(key);
    if (!sibling) continue;
    const merged = applyStaleRefresh(other, sibling);
    pendingSnapshots.set(key, sibling.rosterName ? { ...merged, rosterName: sibling.rosterName } : merged);
  }
  // Drop stale keys from pendingSnapshots so refreshStaleSnapshots owns their
  // merged write (preserving higherItemLevel) without duplicate bulkWrite ops.
  for (const staleItem of staleItems) {
    pendingSnapshots.delete(normalizeNameKey(staleItem.name));
  }

  // Stale items are disjoint from newly enriched items, so persisting the fresh
  // snapshots overlaps safely with stale-snapshot refreshes.
  await Promise.all([
    refreshStaleSnapshots(staleItems, staleRoute, {
      allResults: results,
      prefetchedByKey: prefetchedSiblingsByKey,
    }),
    // The current response uses the in-memory metadata either way; a later
    // request retries a failed write.
    saveRosterSnapshotsBestEffort([...pendingSnapshots.values()], '', { label: '[listcheck]' }),
  ]);

  const primaryResolved = primaryStatuses.filter(
    (status) => status === LOOKUP_RESOLVED
  ).length;
  const deepResolved = deepStatuses.filter(
    (status) => status === LOOKUP_RESOLVED
  ).length;
  const lookupStats = lookupContext.stats || {};
  console.log([
    `[listcheck] Enrichment timing total=${Date.now() - enrichStartedAt}ms`,
    `mode=${mode}`,
    `resolved=${primaryResolved + deepResolved}/${itemsNeedingEnrichment.length}`,
    `primary=${primaryResolved}`,
    `worker=${workerResolved}`,
    `deep=${deepResolved}/${deepCandidates.length}`,
    `deepSkipped=${Math.max(0, unresolvedItems.length - deepCandidates.length)}`,
    `stale=${staleItems.length}`,
    `network=${lookupStats.networkLookups || 0}`,
    `requestCache=${lookupStats.requestCacheHits || 0}`,
    `sharedCache=${lookupStats.sharedCacheHits || 0}`,
    `budgetExhausted=${lookupStats.budgetExhaustions || 0}`,
  ].join(' '));

  const correctionStartedAt = Date.now();
  await applyMarkedSiblingLevelCorrections(results);
  return {
    correctionApplied: true,
    correctionMs: Date.now() - correctionStartedAt,
  };
}
