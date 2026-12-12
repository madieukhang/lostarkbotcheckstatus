import config from '../../config.js';
import {
  isValidCharacterName,
  normalizeCharacterName,
  normalizeNameKey,
  normalizeOcrCharacterName,
} from '../../utils/names.js';
import { mapWithConcurrency } from '../../utils/async.js';
import { createLruTtlCache } from '../../utils/cache/lruTtlCache.js';
import { readBodyWithin } from '../../utils/responseBody.js';
import { fetchNameSuggestions } from '../roster/search.js';
import { stripDiacritics } from './nameRecovery.js';
import {
  clearGeminiModelCooldowns,
  createGeminiFailureError,
  formatGeminiTokenUsage,
  maxInlineImageBytes,
  requestGeminiObject,
  requestGeminiWithFallback,
  selectAvailableGeminiModels,
} from './ocrGeminiClient.js';

export { clearGeminiModelCooldowns };

// Share only identical OCR work; list permissions and downstream lookups stay
// request-local. Failures leave no entry, so a subsequent request can retry.
const ocrInFlight = new Map();
// A running OCR job holds the downloaded image, its base64 copy and the Gemini
// request body. Jobs for different images would each hold their own, which
// exhausts a 512 MB container, so they take this single slot one at a time.
// Waiting jobs have downloaded nothing yet.
let ocrSlotTail = Promise.resolve();
// Callers that asked for the slot but have not been granted it yet; the head of
// the queue keeps counting until its turn actually arrives. Without a cap, a
// burst of interactions queues linearly behind the slot and the tail of the
// line outlives Discord's interaction window while still holding its defer.
let ocrSlotQueueLength = 0;

/** Stable error code for OCR slot-queue rejections, checked across modules. */
export const OCR_QUEUE_FULL_CODE = 'OCR_QUEUE_FULL';

/** Thrown when the single OCR slot already has a full waiting queue. */
export class OcrQueueFullError extends Error {
  constructor({ queueDepth, limit }) {
    super(`OCR queue is full: ${queueDepth} request(s) already waiting (limit ${limit}).`);
    this.name = 'OcrQueueFullError';
    this.code = OCR_QUEUE_FULL_CODE;
    this.queueDepth = queueDepth;
    this.limit = limit;
  }
}

function acquireOcrSlot() {
  if (ocrSlotQueueLength >= config.listcheckOcrMaxQueue) {
    throw new OcrQueueFullError({
      queueDepth: ocrSlotQueueLength,
      limit: config.listcheckOcrMaxQueue,
    });
  }
  ocrSlotQueueLength += 1;
  let release;
  const slot = new Promise((resolve) => { release = resolve; });
  const turn = ocrSlotTail.then(() => {
    ocrSlotQueueLength -= 1;
    return release;
  });
  ocrSlotTail = ocrSlotTail.then(() => slot);
  return turn;
}

/** Reset the OCR slot queue; test seam for deterministic queue-cap tests. */
export function resetOcrSlotQueue() {
  ocrSlotTail = Promise.resolve();
  ocrSlotQueueLength = 0;
}

/** Known Lost Ark server/world names to filter from OCR results */
const SERVER_NAMES = new Set([
  'azena', 'avesta', 'galatur', 'karta', 'ladon', 'kharmine',
  'una', 'regulus', 'sasha', 'vykas', 'elgacia', 'thaemine',
  'brelshaza', 'kazeros', 'arcturus', 'enviska', 'valtan', 'mari',
  'akkan', 'vairgrys', 'bergstrom', 'danube', 'mokoko',
]);

const ocrCache = createLruTtlCache({
  ttlMs: () => config.ocrCacheTtlMs,
  maxSize: () => config.ocrCacheMaxSize,
  cloneValue: (names) => [...names],
});

/** Clear OCR results between tests; runtime eviction uses TTL and LRU. */
export function clearOcrCache() {
  ocrCache.clear();
}

/** Gemini OCR prompt for Lost Ark waiting room screenshots */
const GEMINI_PROMPT = [
  'This is a screenshot of a Lost Ark raid waiting room (party finder lobby).',
  'Extract ALL player character names from the party member list, regardless of color.',
  'Ignore all other text: raid names, class names, item levels, buttons, chat messages, server/world names (e.g. Vairgrys, Brelshaza, Thaemine).',
  'Preserve every character exactly as shown, including special letters and diacritics.',
  'Letter count must match the image exactly. Do NOT double letters that appear once (e.g., a name shown as "Trumfighter" must not be returned as "Trumffighter"). Do NOT collapse a run of repeated letters: count each glyph in the run individually (e.g., a name with three i in a row like "Lpiiiv" must keep all three, not two; "Aaaron" keeps all three a).',
  'Lost Ark character names do not contain spaces; if letters appear as one character name, return them as one continuous string.',
  'Look-alike characters: distinguish lowercase L (l), uppercase i (I), and digit 1 (1) by context. Distinguish digit 0 (0) from uppercase O (O).',
  'Lowercase letter pairs that lobby fonts can blur are NOT interchangeable: a vs e, a vs o, c vs e, u vs v, rn vs m. Pick the letter whose silhouette actually matches the pixel cluster · a has a closed bowl, e has a horizontal crossbar, o is fully round.',
  'Lost Ark names frequently use diacritics: ë, ï, ö, ü, í, é, à, è, ì, á, é, â, î. Pay close attention to dots/marks above letters.',
  'Accent direction matters because different players can have the same base letters: acute rises to the right (á, é, í), grave falls to the right (à, è, ì). Do NOT swap acute and grave. Example: Aürélià is not Aüreliá, Aürélía, or Aürélia.',
  'Keep umlaut letters exactly: ë, ö, ü.',
  'Do NOT convert umlauts to grave-accent letters: ë!=è, ö!=ò, ü!=ù.',
  'If a mark looks like two horizontal dots above a letter, treat it as an umlaut on that letter, not as punctuation.',
  'Return JSON array only, no markdown, no explanation.',
  'Example output: ["name1","name2"].',
  'If no valid names are found, return [].',
].join(' ');

function filterAndDeduplicateNames(parsed, normalizeName = normalizeOcrCharacterName) {
  const seen = new Set();
  const unique = [];
  for (const item of parsed || []) {
    if (typeof item !== 'string') continue;
    const name = normalizeName(item);
    const key = normalizeNameKey(name);
    if (SERVER_NAMES.has(key)) {
      // Logged because a real character named like a server is dropped here too.
      console.log(`[listcheck] OCR dropped server name "${name}"`);
      continue;
    }
    if (!isValidCharacterName(name) || seen.has(key)) continue;
    seen.add(key);
    unique.push(name);
  }

  return unique;
}

async function findAmbiguousOcrChoices(
  names,
  { suggestionCache, suggestionContext } = {},
) {
  const concurrency = config.listcheckRosterLookupConcurrency;
  const lookupTimeoutMs = config.listcheckRosterLookupTimeoutMs;
  // One absolute deadline bounds the whole candidate-discovery phase. Without
  // it, eight slow names at concurrency 3 could restart the timeout in three
  // waves, and each direct failure could restart it again through ScraperAPI.
  const lookupSignal = AbortSignal.timeout(lookupTimeoutMs);
  const choices = await mapWithConcurrency(names, concurrency, async (name) => {
    // Workers may still have queued names after the shared deadline expires.
    // Skip those locally instead of creating already-aborted HTTP requests.
    if (lookupSignal.aborted) return null;

    const suggestions = await fetchNameSuggestions(name, {
      timeoutMs: lookupTimeoutMs,
      signal: lookupSignal,
      suggestionCache,
      suggestionContext,
    });
    if (!Array.isArray(suggestions) || suggestions.length === 0) return null;

    // A wrong mark can be just as dangerous as a dropped mark: the OCR result
    // may exactly spell a different real character (ü -> ú/ù/ï). Collect every
    // Bible identity with the same ASCII base and let the second vision pass
    // decide from the glyphs, never from search ordering or item level.
    const base = stripDiacritics(name);
    const candidatesByKey = new Map();
    for (const suggestion of suggestions) {
      const candidate = normalizeCharacterName(suggestion?.name);
      if (!candidate || stripDiacritics(candidate) !== base) continue;
      candidatesByKey.set(normalizeNameKey(candidate), candidate);
    }
    if (candidatesByKey.size < 2) return null;

    const nameKey = normalizeNameKey(name);
    const alternatives = [...candidatesByKey.entries()]
      .filter(([candidateKey]) => candidateKey !== nameKey)
      .map(([, candidate]) => candidate);
    if (alternatives.length === 0) return null;
    return {
      original: name,
      // The original is always the safe fallback when the dots/accents are not
      // legible enough. It need not be a Bible result: a later verification
      // stage will reject it instead of forcing one of the alternatives.
      candidates: [name, ...alternatives],
    };
  });

  return choices.filter(Boolean);
}

async function refineAmbiguousOcrNames(
  names,
  { imageBase64, mimeType, models, suggestionCache, suggestionContext } = {},
) {
  // Keep overflow names for the ignored-count UI, but avoid spending HTTP
  // calls on rows that cannot enter the bounded list-check pipeline.
  const refineLimit = config.listcheckMaxNames;
  const choices = await findAmbiguousOcrChoices(
    names.slice(0, refineLimit),
    { suggestionCache, suggestionContext },
  );
  if (choices.length === 0) return names;

  const choiceLines = choices
    .map((choice) => `- ${JSON.stringify(choice.original)}: ${choice.candidates.map((c) => JSON.stringify(c)).join(', ')}`)
    .join('\n');

  const prompt = [
    'This is a targeted correction pass for Lost Ark raid lobby OCR.',
    'The first OCR pass may have DROPPED, ADDED, or CONFUSED visible diacritics in character names.',
    'Inspect only the visible player-name text in the image. Do not choose by item level, class, roster popularity, or search ranking.',
    'For each key below, choose exactly one candidate from its candidate list. If the visible glyphs are unclear, keep the original key.',
    'Pay special attention to two-dot umlauts and distinguish ü/ö/ï/ë from plain, acute, and grave-accent forms.',
    'Return a JSON object only, mapping each original key to the chosen candidate.',
    'Candidates:',
    choiceLines,
  ].join('\n');

  const resolved = await requestGeminiObject(prompt, imageBase64, mimeType, models);
  if (!resolved) return names;

  const allowed = new Map(choices.map((choice) => [choice.original, new Set(choice.candidates)]));
  return names.map((name) => {
    const raw = typeof resolved[name] === 'string' ? normalizeCharacterName(resolved[name]) : '';
    if (!raw || !allowed.get(name)?.has(raw)) return name;
    if (raw !== name) {
      console.log(`[listcheck] OCR targeted diacritic correction: "${name}" -> "${raw}"`);
    }
    return raw;
  });
}

/**
 * Extract character names from an image using Gemini OCR.
 * Fails over on model availability, quota/rate limits, transient upstream
 * failures, network errors, and structurally unusable responses.
 *
 * @param {object} image - Discord attachment or { url, contentType }
 * @param {object} [options]
 * @param {'daily'|'analysis'} [options.mode='daily'] - isolated model chain for this request and its refinement pass
 * @param {boolean} [options.refineAmbiguousDiacritics=false] - second-pass OCR for names with multiple same-base Bible spellings
 * @param {Map} [options.suggestionCache] - request-local Bible search cache
 * @param {object} [options.suggestionContext] - request-wide Bible lookup budget and metrics
 * @returns {Promise<string[]>} Array of normalized character names
 */
export async function extractNamesFromImage(image, options = {}) {
  const startedAt = Date.now();
  let ownedFlight;
  let flightKey;
  let releaseOcrSlot;
  const timing = {
    mode: options.mode ?? 'daily',
    cache: 'miss',
    status: 'error',
    model: 'none',
    names: 0,
    queueMs: 0,
    downloadMs: 0,
    geminiMs: 0,
    geminiAttempts: 0,
    modelTimings: [],
    refineMs: 0,
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
  };

  try {
    const mode = timing.mode;
    if (mode !== 'daily' && mode !== 'analysis') {
      throw new RangeError(`Unknown OCR mode: ${mode}`);
    }
    const models = mode === 'analysis' ? config.geminiAnalysisModels : config.geminiModels;
    if (models.length === 0) throw new Error(`No Gemini models are enabled for OCR mode: ${mode}`);
    if (!config.geminiApiKey) {
      throw new Error('GEMINI_API_KEY is not configured.');
    }

    if (image.contentType && !image.contentType.startsWith('image/')) {
      throw new Error('Attachment must be an image file.');
    }

    const refineAmbiguousDiacritics = options.refineAmbiguousDiacritics === true;
    // A deeper retry must not reuse a daily answer for the same attachment.
    const cacheKey = image.url
      ? `${image.url}|mode:${mode}|models:${models.join(',')}|refine:${refineAmbiguousDiacritics ? '1' : '0'}`
      : '';
    const cachedNames = ocrCache.get(cacheKey);
    if (cachedNames !== undefined) {
      timing.cache = 'hit';
      timing.status = 'ok';
      timing.names = cachedNames.length;
      return cachedNames;
    }

    const pending = ocrInFlight.get(cacheKey);
    if (pending) {
      timing.cache = 'in-flight';
      const names = await pending.promise;
      timing.status = 'ok';
      timing.names = names.length;
      return names.slice();
    }
    // Cached and in-flight answers remain usable; only new work needs a healthy
    // model. Reject before downloading or encoding an image that cannot run.
    const { failure } = selectAvailableGeminiModels(models);
    if (failure) throw createGeminiFailureError(failure, models);

    if (cacheKey) {
      ownedFlight = {};
      ownedFlight.promise = new Promise((resolve, reject) => Object.assign(ownedFlight, { resolve, reject }));
      // The owner already propagates errors; the shared promise may have no waiters.
      ownedFlight.promise.catch(() => {});
      flightKey = cacheKey;
      ocrInFlight.set(flightKey, ownedFlight);
    }

    const queuedAt = Date.now();
    releaseOcrSlot = await acquireOcrSlot();
    timing.queueMs = Date.now() - queuedAt;

    const downloadStartedAt = Date.now();
    const imageRes = await fetch(image.url, { signal: AbortSignal.timeout(15000) });
    timing.downloadMs = Date.now() - downloadStartedAt;
    if (!imageRes.ok) {
      await imageRes.body?.cancel().catch(() => {});
      throw new Error(`Failed to download attachment (HTTP ${imageRes.status})`);
    }

    const mimeType = image.contentType || imageRes.headers.get('content-type') || 'image/png';
    const maxImageBytes = maxInlineImageBytes(GEMINI_PROMPT, mimeType);
    const imageBuffer = await readBodyWithin(imageRes, maxImageBytes).catch((err) => {
      throw err.code === 'BODY_TOO_LARGE'
        ? new Error('Image file too large for a Gemini inline request.')
        : err;
    });
    timing.downloadMs = Date.now() - downloadStartedAt;
    const imageBase64 = imageBuffer.toString('base64');

    const geminiResult = await requestGeminiWithFallback({
      prompt: GEMINI_PROMPT,
      imageBase64,
      mimeType,
      models,
      onModelStart: (model) => {
        timing.model = model;
        timing.geminiAttempts += 1;
      },
      onModelElapsed: ({ model, elapsedMs }) => {
        timing.geminiMs += elapsedMs;
        timing.modelTimings.push(`${model}:${elapsedMs}ms`);
      },
      onModelUsage: (usageMetadata = {}) => {
        const tokenFields = [
          ['promptTokens', usageMetadata.promptTokenCount],
          ['outputTokens', usageMetadata.candidatesTokenCount],
          ['thoughtTokens', usageMetadata.thoughtsTokenCount],
          ['totalTokens', usageMetadata.totalTokenCount],
        ];
        for (const [field, value] of tokenFields) {
          if (Number.isFinite(value)) timing[field] += value;
        }
      },
      onModelSkipped: ({ model, reason, remainingMs }) => {
        console.warn(
          `[listcheck] Gemini ${model} cooling down after ${reason};`
          + ` skipping for ${Math.ceil(remainingMs / 1000)}s.`,
        );
      },
      onRetry: ({ type, model, status, timeoutMs, cooldownMs }) => {
        const cooldown = Number.isFinite(cooldownMs)
          ? ` Cooling it down for ${Math.ceil(cooldownMs / 1000)}s.`
          : '';
        const retryMessages = {
          network: `[listcheck] Gemini timeout/network error on ${model}, trying fallback model.${cooldown}`,
          timeout: `[listcheck] Gemini model ${model} exceeded ${timeoutMs}ms, trying fallback model.${cooldown}`,
          http: `[listcheck] Gemini recoverable HTTP ${status} on ${model}, trying fallback model.${cooldown}`,
        };
        if (retryMessages[type]) console.warn(retryMessages[type]);
      },
      parseResponse: ({ finishReason, text, model, usageMetadata }) => {
        if (finishReason && finishReason !== 'STOP') {
          console.warn(
            `[listcheck] Gemini (${model}) finishReason: ${finishReason}`
            + `${formatGeminiTokenUsage(usageMetadata)}, text: ${text.slice(0, 100)}`,
          );
        }

        // A syntactically closed array can still be only the prefix of the lobby
        // when generation hit its ceiling. Never accept it as a complete roster.
        if (finishReason === 'MAX_TOKENS') {
          return { retry: true, reason: 'max output tokens' };
        }

        // JSON mode returns the text "[]" for a lobby without names, so empty text
        // is a blocked or truncated reply that the next model may still answer.
        if (!text) {
          console.warn(`[listcheck] Gemini (${model}) returned an empty response.`);
          return { retry: true, reason: 'empty response' };
        }

        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (!jsonMatch) {
          console.warn(`[listcheck] Gemini (${model}) returned non-JSON text: ${text.slice(0, 200)}`);
          return { retry: true, reason: 'non-JSON response' };
        }

        let parsed;
        try {
          parsed = JSON.parse(jsonMatch[0]);
        } catch {
          console.warn(`[listcheck] Gemini (${model}) JSON parse failed: ${jsonMatch[0].slice(0, 200)}`);
          return { retry: true, reason: 'invalid JSON' };
        }
        if (!Array.isArray(parsed)) throw new Error('Gemini output is not an array.');
        return { value: parsed };
      },
    });

    if (!geminiResult.ok) {
      throw createGeminiFailureError(geminiResult, models);
    }

    let names = filterAndDeduplicateNames(geminiResult.value);
    if (refineAmbiguousDiacritics) {
      const refineStartedAt = Date.now();
      try {
        names = await refineAmbiguousOcrNames(names, {
          imageBase64,
          mimeType,
          models,
          suggestionCache: options.suggestionCache,
          suggestionContext: options.suggestionContext,
        });
      } finally {
        timing.refineMs = Date.now() - refineStartedAt;
      }
      // Two distinct OCR strings may converge on the same Bible-confirmed name.
      // Collapse them before caching so the shared check pipeline never repeats
      // Mongo/enrichment/render work for one character. The OCR repair already
      // ran on the first read; a Bible-confirmed spelling must not get it.
      names = filterAndDeduplicateNames(names, normalizeCharacterName);
    }
    ocrCache.set(cacheKey, names);
    timing.status = 'ok';
    timing.names = names.length;
    ownedFlight?.resolve(names.slice());
    return names;
  } catch (error) {
    ownedFlight?.reject(error);
    throw error;
  } finally {
    releaseOcrSlot?.();
    if (ownedFlight && ocrInFlight.get(flightKey) === ownedFlight) ocrInFlight.delete(flightKey);
    const lookupStats = options.suggestionContext?.stats || {};
    console.log([
      `[listcheck] OCR timing total=${Date.now() - startedAt}ms`,
      `status=${timing.status}`,
      `cache=${timing.cache}`,
      `queue=${timing.queueMs}ms`,
      `download=${timing.downloadMs}ms`,
      `gemini=${timing.geminiMs}ms`,
      `attempts=${timing.geminiAttempts}`,
      `modelTimings=${timing.modelTimings.join(',') || 'none'}`,
      `refine=${timing.refineMs}ms`,
      `model=${timing.model}`,
      `mode=${timing.mode}`,
      `names=${timing.names}`,
      `promptTokens=${timing.promptTokens}`,
      `outputTokens=${timing.outputTokens}`,
      `thoughtTokens=${timing.thoughtTokens}`,
      `totalTokens=${timing.totalTokens}`,
      `searchNetwork=${lookupStats.networkLookups || 0}`,
      `searchRequestCache=${lookupStats.requestCacheHits || 0}`,
      `searchSharedCache=${lookupStats.sharedCacheHits || 0}`,
      `searchBudgetExhausted=${lookupStats.budgetExhaustions || 0}`,
    ].join(' '));
  }
}
