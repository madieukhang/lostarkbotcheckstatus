/**
 * services/roster/bibleFetch.js
 * Direct + ScraperAPI fallback transport for lostark.bible. Smart
 * fallback cache remembers a 403/503 block window (5 min) so the wasted
 * direct fetch is skipped during a CF squall. ScraperAPI keys are
 * rotated round-robin · per-key cooldown on 401/403/429 so quota
 * exhaustion doesn't burn the same key in a tight loop.
 */

import config from '../../config.js';
import { recordScraperApiRequest } from '../../utils/scraperApiUsage.js';
import { FETCH_HEADERS } from './bibleHeaders.js';
import { readBodyWithin } from '../../utils/responseBody.js';

const SCRAPER_ERROR_BODY_MAX_BYTES = 64 * 1024;

const SCRAPER_ATTEMPT_STATE_RULES = Object.freeze([
  { state: 'network-error', matches: ({ error }) => Boolean(error) },
  { state: 'dead-key', matches: ({ keyDead }) => keyDead },
  { state: 'success', matches: ({ res }) => res.ok },
]);

/**
 * Smart fallback cache - remembers when direct fetch is blocked by Cloudflare.
 * Skips the wasted direct request for BLOCK_CACHE_MS after a 403/503.
 */
let directBlockedUntil = 0;
const BLOCK_CACHE_MS = 5 * 60 * 1000;
// Direct responses that mark Bible as blocking this host: both fall back to
// ScraperAPI and start the direct-fetch block window.
const DIRECT_BLOCK_STATUSES = new Set([403, 503]);
// ScraperAPI answers that mean the key itself is refused or out of quota; the
// key cools down and the next one is tried.
const DEAD_KEY_STATUSES = new Set([401, 403, 429]);

/**
 * Exhausted/invalid key tracking - skip dead keys for KEY_COOLDOWN_MS.
 * Status 401/403 (invalid key) or 429 (quota exhausted) marks key as dead.
 */
const deadKeysUntil = new Map();
const KEY_COOLDOWN_MS = 10 * 60 * 1000;

export function buildBibleFetchOptions(options = {}) {
  const fetchOptions = {
    allowScraperApi: options.allowScraperApi !== false,
    preferScraperApi: options.preferScraperApi === true,
    fallbackOnRateLimit: options.fallbackOnRateLimit === true,
    // Forwarded to bibleClient so it can route this request through
    // the residential-IP worker sidecar instead of direct fetch. Only
    // honored when BIBLE_WORKER_ENABLED is on at the bot level. Heavy
    // fan-out callers (enrich, deep, hidden roster) opt in; everything
    // else leaves it falsy and stays on direct.
    viaWorker: options.viaWorker === true,
    timeoutMs: options.timeoutMs,
  };
  // A caller may provide one signal for an entire multi-request phase. Keep
  // that absolute deadline instead of silently restarting the timeout for
  // every direct/proxy attempt. Worker calls keep timeoutMs without a local
  // signal so workerBibleClient can add its Mongo round-trip buffer.
  if (options.signal) {
    fetchOptions.signal = options.signal;
  } else if (options.timeoutMs && !fetchOptions.viaWorker) {
    fetchOptions.signal = AbortSignal.timeout(options.timeoutMs);
  }
  return fetchOptions;
}

async function tryScraperApi(url, key, keyIndex, signal) {
  const proxyUrl = `https://api.scraperapi.com/?api_key=${key}&url=${encodeURIComponent(url)}`;
  try {
    const res = await fetch(proxyUrl, {
      signal: signal || AbortSignal.timeout(30000),
    });
    recordScraperApiRequest({ keyIndex, status: res.status, ok: res.ok });
    if (DEAD_KEY_STATUSES.has(res.status)) {
      // Only the start is logged, so a larger error body is not read at all.
      const body = await readBodyWithin(res, SCRAPER_ERROR_BODY_MAX_BYTES)
        .then((bytes) => bytes.toString('utf8'))
        .catch(() => '');
      console.warn(`[scraperapi] Key #${keyIndex + 1} failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
      deadKeysUntil.set(key, Date.now() + KEY_COOLDOWN_MS);
      return { res, keyDead: true };
    }
    return { res, keyDead: false };
  } catch (err) {
    recordScraperApiRequest({ keyIndex, error: err });
    const callerAborted = signal?.aborted === true;
    const reason = callerAborted ? 'caller deadline reached' : `network error: ${err.message}`;
    console.warn(`[scraperapi] Key #${keyIndex + 1} ${reason}`);
    return { res: null, keyDead: false, error: err, callerAborted };
  }
}

function scraperAttemptState({ res, keyDead, error }) {
  const context = { res, keyDead, error };
  return SCRAPER_ATTEMPT_STATE_RULES.find(({ matches }) => matches(context))?.state || 'response';
}

async function fetchViaScraperApi(url, { signal } = {}) {
  const keys = config.scraperApiKeys;
  if (keys.length === 0) return null;

  const errors = [];
  let callerDeadlineReached = false;
  for (let i = 0; i < keys.length; i++) {
    if (signal?.aborted) {
      errors.push('caller deadline reached');
      callerDeadlineReached = true;
      break;
    }

    const key = keys[i];
    const deadUntil = deadKeysUntil.get(key) || 0;
    if (Date.now() < deadUntil) {
      errors.push(`Key #${i + 1}: skipped (cooling down)`);
      continue;
    }

    const { res, keyDead, error, callerAborted } = await tryScraperApi(url, key, i, signal);
    if (callerAborted) {
      errors.push(`Key #${i + 1}: caller deadline reached`);
      callerDeadlineReached = true;
      break;
    }
    switch (scraperAttemptState({ res, keyDead, error })) {
      case 'network-error':
        errors.push(`Key #${i + 1}: ${error.message}`);
        continue;
      case 'dead-key':
        errors.push(`Key #${i + 1}: HTTP ${res.status}`);
        continue;
      case 'success':
        console.log(`[scraperapi] Key #${i + 1} success`);
        return res;
      default:
        return res;
    }
  }

  const summary = errors.join(' | ');
  if (callerDeadlineReached) {
    console.warn(`[scraperapi] Stopped at caller deadline: ${summary}`);
  } else {
    console.error(`[scraperapi] All ${keys.length} key(s) failed: ${summary}`);
  }
  return null;
}

/**
 * Main bible fetch path. Tries direct first (unless preferScraperApi),
 * falls back to ScraperAPI on 403/503/network-error. 429 only falls
 * back when `fallbackOnRateLimit` is on (most callers avoid consuming quota
 * for a transient rate limit). When ScraperAPI fallback also
 * fails, returns the original direct response so the caller can read
 * its status code.
 * @param {string} url
 * @param {object} [options]
 * @param {boolean} [options.allowScraperApi=true]
 * @param {boolean} [options.preferScraperApi=false]
 * @param {boolean} [options.fallbackOnRateLimit=false]
 * @returns {Promise<Response>}
 */
export async function fetchWithFallback(url, options = {}) {
  const {
    allowScraperApi = true,
    preferScraperApi = false,
    fallbackOnRateLimit = false,
    viaWorker: _viaWorker,
    timeoutMs,
    ...fetchOptions
  } = options;
  if (!fetchOptions.signal && timeoutMs) {
    fetchOptions.signal = AbortSignal.timeout(timeoutMs);
  }
  const hasKey = allowScraperApi && config.scraperApiKeys?.length > 0;
  const proxyOptions = { signal: fetchOptions.signal };

  if (preferScraperApi && hasKey) {
    const proxyRes = await fetchViaScraperApi(url, proxyOptions);
    if (proxyRes) return proxyRes;
    console.warn(`[fetch] ScraperAPI preferred but unavailable, falling back to direct fetch: ${url}`);
  }

  if (Date.now() < directBlockedUntil && hasKey) {
    const res = await fetchViaScraperApi(url, proxyOptions);
    if (res) return res;
    console.warn(`[fetch] All ScraperAPI keys dead, attempting direct fetch despite cache: ${url}`);
  }

  let res;
  try {
    res = await fetch(url, {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(15000),
      ...fetchOptions,
    });
  } catch (err) {
    console.warn(`[fetch] Direct fetch failed: ${err.message}`);
    if (hasKey && !fetchOptions.signal?.aborted) {
      const proxyRes = await fetchViaScraperApi(url, proxyOptions);
      if (proxyRes) return proxyRes;
    }
    throw err;
  }

  const directBlocked = DIRECT_BLOCK_STATUSES.has(res.status);
  if ((directBlocked || (res.status === 429 && fallbackOnRateLimit)) && hasKey) {
    if (directBlocked) directBlockedUntil = Date.now() + BLOCK_CACHE_MS;
    console.warn(`[fetch] ${res.status} on direct fetch. Falling back to ScraperAPI: ${url}`);
    const proxyRes = await fetchViaScraperApi(url, proxyOptions);
    if (proxyRes) {
      // The direct answer is dropped unread; cancel it so its socket is freed.
      await res.body?.cancel().catch(() => {});
      return proxyRes;
    }
    const log = fetchOptions.signal?.aborted ? console.warn : console.error;
    log(`[fetch] ScraperAPI fallback unavailable for ${url}, returning original ${res.status}`);
  }

  return res;
}
