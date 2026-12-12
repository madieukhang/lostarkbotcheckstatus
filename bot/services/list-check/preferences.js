import UserPreference from '../../models/UserPreference.js';
import { createLruTtlCache } from '../../utils/cache/lruTtlCache.js';

const OCR_MODE_CACHE_TTL_MS = 60 * 60 * 1000;
const OCR_MODE_CACHE_MAX_SIZE = 2048;

let modelCaches = new WeakMap();

function getModelCacheState(Model) {
  let state = modelCaches.get(Model);
  if (!state) {
    state = {
      cache: createLruTtlCache({
        ttlMs: OCR_MODE_CACHE_TTL_MS,
        maxSize: OCR_MODE_CACHE_MAX_SIZE,
        now: () => Date.now(),
      }),
      pending: new Map(),
    };
    modelCaches.set(Model, state);
  }
  return state;
}

/**
 * Drop all cached OCR mode entries and detach in-flight reads. Used by tests
 * and explicit cache resets.
 * @returns {void}
 */
export function clearUserOcrModeCache() {
  modelCaches = new WeakMap();
}

/**
 * Read the sender's OCR mode once per image batch. Missing/legacy preferences
 * and read failures use Daily; never infer permission to spend analysis quota.
 * Successful reads are cached in memory and invalidated on write.
 * @param {string} discordId Sender identity.
 * @param {object} [dependencies] Optional preference model for isolated tests.
 * @returns {Promise<'daily'|'analysis'>}
 */
export async function getUserOcrMode(discordId, { UserPreferenceModel = UserPreference } = {}) {
  if (!discordId) return 'daily';
  const state = getModelCacheState(UserPreferenceModel);
  const cached = state.cache.get(discordId);
  if (cached) return cached;

  const existing = state.pending.get(discordId);
  if (existing) return existing.promise;

  const request = { promise: null, replacement: null };
  request.promise = Promise.resolve()
    .then(() => UserPreferenceModel.findOne({ discordId }, { ocrMode: 1 }).lean())
    .then((doc) => {
      const mode = request.replacement || (doc?.ocrMode === 'analysis' ? 'analysis' : 'daily');
      if (state.pending.get(discordId) === request) state.cache.set(discordId, mode);
      return mode;
    })
    .catch((error) => {
      console.warn(`[listcheck] OCR preference read failed; using daily: ${error.message}`);
      return request.replacement || 'daily';
    })
    .finally(() => {
      if (state.pending.get(discordId) === request) state.pending.delete(discordId);
    });
  state.pending.set(discordId, request);
  return request.promise;
}

/**
 * Persist only this user's OCR mode, leaving language and identity untouched.
 * @param {string} discordId Sender identity.
 * @param {'daily'|'analysis'} mode Explicitly selected mode.
 * @param {object} [dependencies] Optional preference model for isolated tests.
 * @returns {Promise<'daily'|'analysis'>} Mode after a successful write.
 */
export async function setUserOcrMode(discordId, mode, { UserPreferenceModel = UserPreference } = {}) {
  if (!discordId) throw new TypeError('OCR preferences require a Discord user ID.');
  if (!['daily', 'analysis'].includes(mode)) throw new RangeError(`Unknown OCR mode: ${mode}`);
  await UserPreferenceModel.updateOne(
    { discordId },
    { $set: { ocrMode: mode } },
    { upsert: true, runValidators: true },
  );
  const state = getModelCacheState(UserPreferenceModel);
  state.cache.set(discordId, mode);
  const inFlight = state.pending.get(discordId);
  if (inFlight) inFlight.replacement = mode;
  return mode;
}
