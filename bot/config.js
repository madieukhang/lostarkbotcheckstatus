/**
 * config.js
 * Loads and validates all environment variables from .env file.
 * Centralizes configuration so no sensitive data is hardcoded.
 */

// dotenv.config() is safe to call in all environments:
// - Locally: loads vars from .env file
// - On Railway: .env doesn't exist in the container, so this is a no-op.
//   Railway-injected vars in process.env are NEVER overridden by dotenv.
import dotenv from 'dotenv';
import {
  applyGeminiModelWaitlist,
  DEFAULT_GEMINI_MODEL_WAITLIST,
  resolveDefaultGeminiPrimaryTimeoutMs,
  resolveGeminiModelProfile,
} from './config/geminiModels.js';
dotenv.config();

/**
 * Validate all required environment variables up-front.
 * Logs every missing key and exits cleanly so Railway shows a clear error.
 * @param {string[]} keys
 */
function validateEnv(keys) {
  // Debug: print which vars are present (names only, never values)
  console.log('[config] NODE_ENV:', process.env.NODE_ENV ?? '(not set)');
  console.log('[config] Env vars present:', keys.map((k) => `${k}=${process.env[k] ? '✓' : '✗'}`).join(', '));

  const missing = keys.filter((k) => !process.env[k] || process.env[k].trim() === '');
  if (missing.length > 0) {
    console.error('[config] Missing required environment variables:');
    missing.forEach((k) => console.error(`  - ${k}`));
    console.error('[config] Set these in the Railway Variables tab and redeploy.');
    process.exit(1);
  }
}

/**
 * Get a required environment variable (assumed already validated).
 * @param {string} key
 * @returns {string}
 */
function requireEnv(key) {
  return process.env[key].trim();
}

validateEnv(['DISCORD_TOKEN', 'CHANNEL_ID', 'MONGODB_URI']);

/**
 * Parse CHECK_INTERVAL from env (in seconds), fallback to 30s.
 * Enforces a minimum of 10 seconds to avoid hammering the server.
 */
function parseInterval() {
  const raw = parseInt(process.env.CHECK_INTERVAL, 10);
  if (isNaN(raw) || raw < 10) {
    console.warn('[config] CHECK_INTERVAL not set or too low - defaulting to 30 seconds.');
    return 30_000;
  }
  return raw * 1000; // convert to milliseconds
}

function parseBooleanEnv(key, defaultValue = false) {
  const raw = process.env[key];
  if (!raw || raw.trim() === '') return defaultValue;
  return ['1', 'true', 'yes', 'y', 'on'].includes(raw.trim().toLowerCase());
}

function parsePositiveIntEnv(key, defaultValue) {
  const raw = parseInt(process.env[key], 10);
  return Number.isFinite(raw) && raw > 0 ? raw : defaultValue;
}

const DEFAULT_STATUS_URL = 'https://www.playlostark.com/en-gb/support/server-status';

function parseStatusUrlEnv(raw = process.env.STATUS_URL) {
  const value = String(raw || '').trim();
  if (!value) return DEFAULT_STATUS_URL;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // Fall through to default with a warning.
  }
  console.warn(`[config] Ignoring invalid STATUS_URL (${value}), defaulting to ${DEFAULT_STATUS_URL}.`);
  return DEFAULT_STATUS_URL;
}

function parseRatioEnv(key, defaultValue) {
  const raw = Number(process.env[key]);
  if (!Number.isFinite(raw) || raw <= 0) return defaultValue;
  if (raw > 1 && raw <= 100) return raw / 100;
  return raw <= 1 ? raw : defaultValue;
}

const legacyGeminiModels = process.env.GEMINI_MODELS || process.env.GEMINI_MODEL || '';
const geminiModelResolution = resolveGeminiModelProfile(
  process.env.GEMINI_DAILY_MODELS ?? legacyGeminiModels,
  'daily',
);
const geminiAnalysisResolution = resolveGeminiModelProfile(
  process.env.GEMINI_ANALYSIS_MODELS ?? legacyGeminiModels,
  'analysis',
);
const rejectedGeminiModels = [...new Set([
  ...geminiModelResolution.rejected, ...geminiAnalysisResolution.rejected,
])];
if (rejectedGeminiModels.length > 0) {
  console.warn(
    `[config] Ignoring non-3.x Gemini models: ${rejectedGeminiModels.join(', ')}`,
  );
}
const geminiModelWaitlistResolution = applyGeminiModelWaitlist(
  geminiModelResolution.models,
  process.env.GEMINI_MODEL_WAITLIST ?? DEFAULT_GEMINI_MODEL_WAITLIST.join(','),
);
const geminiAnalysisWaitlistResolution = applyGeminiModelWaitlist(
  geminiAnalysisResolution.models,
  process.env.GEMINI_MODEL_WAITLIST ?? DEFAULT_GEMINI_MODEL_WAITLIST.join(','),
);
if (geminiModelWaitlistResolution.rejected.length > 0) {
  console.warn(
    `[config] Ignoring non-3.x Gemini waitlist entries: ${geminiModelWaitlistResolution.rejected.join(', ')}`,
  );
}
if (geminiModelWaitlistResolution.models.length === 0) {
  throw new Error('[config] GEMINI_MODEL_WAITLIST excludes every daily Gemini model.');
}
const rawGeminiPrimaryTimeoutMs = parseInt(process.env.GEMINI_PRIMARY_TIMEOUT_MS, 10);
const geminiPrimaryTimeoutOverridden = Number.isFinite(rawGeminiPrimaryTimeoutMs)
  && rawGeminiPrimaryTimeoutMs > 0;
const geminiPrimaryTimeoutMs = geminiPrimaryTimeoutOverridden
  ? rawGeminiPrimaryTimeoutMs
  : resolveDefaultGeminiPrimaryTimeoutMs(geminiModelWaitlistResolution.models[0]);
const geminiMaxOutputTokens = parsePositiveIntEnv('GEMINI_MAX_OUTPUT_TOKENS', 768);
const geminiFallbackReserveMs = parsePositiveIntEnv('GEMINI_FALLBACK_RESERVE_MS', 10_000);
const geminiModelCooldownMs = parsePositiveIntEnv('GEMINI_MODEL_COOLDOWN_MS', 60_000);
console.log(
  `[config] Gemini OCR daily=${geminiModelWaitlistResolution.models.join(',')}`
  + ` analysis=${geminiAnalysisWaitlistResolution.models.join(',') || 'disabled'}`
  + ` waitlisted=${[...geminiModelWaitlistResolution.waitlisted, ...geminiAnalysisWaitlistResolution.waitlisted].join(',') || 'none'}`
  + ` primaryTimeout=${geminiPrimaryTimeoutMs}ms`
  + ` fallbackReserve=${geminiFallbackReserveMs}ms`
  + ` modelCooldown=${geminiModelCooldownMs}ms`
  + ` maxOutputTokens=${geminiMaxOutputTokens}`,
);

const config = {
  /** Discord bot token */
  token: requireEnv('DISCORD_TOKEN'),

  /** ID of the channel where notifications are sent */
  channelId: requireEnv('CHANNEL_ID'),

  /** How often to check server status (milliseconds) */
  checkIntervalMs: parseInterval(),

  /** MongoDB connection string */
  mongoUri: requireEnv('MONGODB_URI'),

  /** ScraperAPI keys (fallback chain) · SCRAPERAPI_KEY, SCRAPERAPI_KEY_2, SCRAPERAPI_KEY_3... */
  scraperApiKeys: [
    process.env.SCRAPERAPI_KEY,
    process.env.SCRAPERAPI_KEY_2,
    process.env.SCRAPERAPI_KEY_3,
  ]
    .map((k) => (k || '').trim())
    .filter(Boolean),

  /** Approver IDs for /la-list add approval flow (comma-separated Discord user IDs) */
  officerApproverIds: (process.env.OFFICER_APPROVER_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean),
  seniorApproverIds: (process.env.SENIOR_APPROVER_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean),
  memberApproverIds: (process.env.MEMBER_APPROVER_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean),

  /** Optional channel IDs to broadcast list add/remove notifications (comma-separated) */
  listNotifyChannelIds: (process.env.LIST_NOTIFY_CHANNEL_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  /** Optional channel IDs for auto-checking screenshots (comma-separated) */
  autoCheckChannelIds: (process.env.AUTO_CHECK_CHANNEL_IDS || process.env.AUTO_CHECK_CHANNEL_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  /** Owner guild ID · this server can view all server-scoped blacklist entries from every guild */
  ownerGuildId: (process.env.OWNER_GUILD_ID || '').trim(),

  /** Optional Gemini API key for image-based /la-check name extraction */
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),

  /** Response ceiling for Gemini OCR, including visible output and thinking tokens. */
  geminiMaxOutputTokens,

  /** Daily OCR stays within Flash-Lite, including recoverable-error failover. */
  geminiModels: geminiModelWaitlistResolution.models,

  /** Explicit analysis requests use the separate Flash chain, including 3.8. */
  geminiAnalysisModels: geminiAnalysisWaitlistResolution.models,

  /** Soft latency cap for the primary Gemini OCR model before failover. */
  geminiPrimaryTimeoutMs,

  /** Whether the primary cap is an explicit env override rather than a model default. */
  geminiPrimaryTimeoutOverridden,

  /** Portion of the shared OCR deadline protected for another model. */
  geminiFallbackReserveMs,

  /** Temporary model cooldown after a recoverable transport/API failure. */
  geminiModelCooldownMs,

  /** OCR/list-check network bounds. These are direct-only by default; no ScraperAPI. */
  listcheckMaxNames: parsePositiveIntEnv('LISTCHECK_MAX_NAMES', 8),
  listcheckRosterLookupConcurrency: parsePositiveIntEnv('LISTCHECK_ROSTER_LOOKUP_CONCURRENCY', 3),
  listcheckRosterLookupTimeoutMs: parsePositiveIntEnv('LISTCHECK_ROSTER_LOOKUP_TIMEOUT_MS', 6000),
  listcheckSimilarLookupLimit: parsePositiveIntEnv('LISTCHECK_SIMILAR_LOOKUP_LIMIT', 3),
  listcheckSuggestionLookupBudget: parsePositiveIntEnv('LISTCHECK_SUGGESTION_LOOKUP_BUDGET', 32),
  listcheckOcrMaxQueue: parsePositiveIntEnv('LISTCHECK_OCR_MAX_QUEUE', 24),

  /** Cross-request lostark.bible search cache. Empty results expire sooner. */
  nameSuggestionCacheTtlMs: parsePositiveIntEnv('NAME_SUGGESTION_CACHE_TTL_MS', 5 * 60 * 1000),
  nameSuggestionEmptyCacheTtlMs: parsePositiveIntEnv('NAME_SUGGESTION_EMPTY_CACHE_TTL_MS', 30 * 1000),
  nameSuggestionCacheMaxSize: parsePositiveIntEnv('NAME_SUGGESTION_CACHE_MAX_SIZE', 1000),

  /** Short-lived Gemini OCR result cache for repeated checks of the same attachment URL. */
  ocrCacheTtlMs: parsePositiveIntEnv('OCR_CACHE_TTL_MS', 5 * 60 * 1000),
  ocrCacheMaxSize: parsePositiveIntEnv('OCR_CACHE_MAX_SIZE', 100),

  /**
   * Stronghold deep scans are intentionally bounded. Matching alts requires
   * fetching each guild candidate profile, so an unbounded scan can consume
   * ScraperAPI quota and take a long time on large guilds.
   *
   * Cap 300: a production scan of an 820-member guild (437 candidates
   * >= 1700 ilvl) found the target's five alts spread from candidate #70
   * down to #267 in the absolute ilvl-desc sort, so a cap of 30 caught
   * none of them. The top of a large guild is dominated by other accounts
   * with many high-item-level characters; the target's own alts sit much
   * further down the sort. Smaller guilds end the scan when candidates run
   * out.
   *
   * Concurrency 3: the scanWorker has no internal throttle, and
   * concurrency 6 triggered immediate 429 storms on bible (smoke runs
   * showed 30/30 candidates failing back-to-back). 3 halves the burst rate
   * and lets bible's rate limiter recover between fan-outs; a full
   * 300-candidate scan takes roughly 5-7 min in production.
   */
  strongholdDeepCandidateLimit: parsePositiveIntEnv('STRONGHOLD_DEEP_CANDIDATE_LIMIT', 300),
  strongholdDeepConcurrency: parsePositiveIntEnv('STRONGHOLD_DEEP_CONCURRENCY', 3),
  strongholdDeepCandidateTimeoutMs: parsePositiveIntEnv('STRONGHOLD_DEEP_CANDIDATE_TIMEOUT_MS', 8000),

  /**
   * In-memory meta cache for fetchCharacterMeta results. Stronghold +
   * rosterLevel are roster-account properties that drift on the order
   * of days, so a 30-minute TTL is well below their natural change
   * cadence while still letting back-to-back /la-roster deep + /la-list
   * enrich invocations hit warm cache. Max-size cap is a memory guard;
   * 5000 entries at ~200 bytes each is ~1 MB.
   */
  metaCacheTtlMs: parsePositiveIntEnv('META_CACHE_TTL_MS', 30 * 60 * 1000),
  metaCacheMaxSize: parsePositiveIntEnv('META_CACHE_MAX_SIZE', 5000),
  guildMembersCacheTtlMs: parsePositiveIntEnv('GUILD_MEMBERS_CACHE_TTL_MS', 15 * 60 * 1000),
  guildMembersCacheMaxSize: parsePositiveIntEnv('GUILD_MEMBERS_CACHE_MAX_SIZE', 200),

  /**
   * Adaptive backoff bounds for the deep-scan worker. The worker has
   * no built-in throttle, so adaptive backoff adds a self-regulating per-
   * worker pause: starts at 300ms, grows by 500ms on every null
   * (transient failure) up to the max, shrinks by 100ms on every
   * success back to the floor. Shared across the workers in one scan
   * so all of them slow down together when bible heats up.
   */
  scanBackoffMinMs: parsePositiveIntEnv('SCAN_BACKOFF_MIN_MS', 300),
  scanBackoffMaxMs: parsePositiveIntEnv('SCAN_BACKOFF_MAX_MS', 3000),
  strongholdDeepUseScraperApi: parseBooleanEnv('STRONGHOLD_DEEP_USE_SCRAPERAPI', false),
  strongholdDeepFailureGuardMinCandidates: parsePositiveIntEnv('STRONGHOLD_DEEP_FAILURE_GUARD_MIN_CANDIDATES', 25),
  strongholdDeepFailureGuardRate: parseRatioEnv('STRONGHOLD_DEEP_FAILURE_GUARD_RATE', 0.85),

  /**
   * Base URL for character-page display links rendered in embeds (e.g.
   * "Tracked alts" rows, evidence detail title, broadcast cards).
   * The bot appends `<urlencoded-name>/roster`, or the bare name for
   * profile links, onto this base. Trailing slashes are trimmed here at
   * load time so both `https://lostark.bible/character/NA/` and
   * `https://lostark.bible/character/NA` shapes are accepted.
   *
   * Decoupling rationale: the moderation DB itself is self-sufficient,
   * but historical embeds linked into bible for click-through verification.
   * If/when bible is replaced (e.g. local-sync proxy, alternative roster
   * site), set this env var to swap every display link in one place.
   * Data-fetch URLs (e.g. `__data.json`) are NOT controlled by this base.
   */
  bibleBaseUrl: (process.env.BIBLE_BASE_URL || 'https://lostark.bible/character/NA/').trim().replace(/\/+$/, ''),

  /** Optional shared Bearer secret (>= 16 chars) enabling the internal auto-whitelist HTTP bridge. */
  internalApiSecret: (process.env.INTERNAL_API_SECRET || '').trim(),

  /** Listen port for the optional internal HTTP bridge (Railway injects PORT automatically). */
  internalApiPort: parsePositiveIntEnv('INTERNAL_API_PORT', parsePositiveIntEnv('PORT', 3000)),

  /** Bind host for the optional internal HTTP bridge (0.0.0.0 for Railway load balancer). */
  internalApiHost: (process.env.INTERNAL_API_HOST || '0.0.0.0').trim() || '0.0.0.0',

  /** Lost Ark server status page URL (override with STATUS_URL if the address moves). */
  statusUrl: parseStatusUrlEnv(),

  /** This deployment intentionally monitors Thaemine only. */
  targetServers: Object.freeze(['Thaemine']),
};

export default config;
