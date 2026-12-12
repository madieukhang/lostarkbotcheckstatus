/**
 * services/list-check/ocrGeminiClient.js
 * Gemini OCR HTTP transport, per-model cooldown circuit breaker, and
 * JSON-object response failover helpers shared by the OCR pipeline.
 */

import config from '../../config.js';
import {
  resolveDefaultGeminiPrimaryTimeoutMs,
  resolveGeminiAttemptTimeoutMs,
} from '../../config/geminiModels.js';
import { parseRetryAfterMs } from '../../utils/parseRetryAfterMs.js';

const MAX_GEMINI_INLINE_REQUEST_BYTES = 20 * 1024 * 1024;
const GEMINI_REQUEST_TIMEOUT_MS = 30_000;
// Gemini 3.6+ deprecated the legacy sampling knobs. OCR is a bounded extraction
// task, so low thinking preserves the glyph-reading benefit without letting
// hidden reasoning consume the compact response budget. JSON mode also avoids
// spending tokens on markdown fences or prose around the requested payload.
const GEMINI_GENERATION_CONFIG = Object.freeze({
  maxOutputTokens: config.geminiMaxOutputTokens,
  responseMimeType: 'application/json',
  thinkingConfig: Object.freeze({ thinkingLevel: 'low' }),
});
const GEMINI_FAILOVER_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504]);
const MAX_GEMINI_MODEL_COOLDOWN_MS = 5 * 60_000;
const GEMINI_FAILOVER_BODY_HINTS = Object.freeze([
  'resource_exhausted',
  'quota',
  'rate limit',
  'too many requests',
  'is not found',
]);

const GEMINI_FAILURE_FORMATTERS = {
  network: (result) =>
    `Gemini request failed on ${result.model}: ${result.error.message}`,
  http: (result) =>
    `Gemini request failed on ${result.model} (HTTP ${result.status}) ${result.bodyText}`.trim(),
  'response:non-JSON response': () => 'Gemini did not return a JSON array.',
  'response:invalid JSON': () => 'Gemini returned invalid JSON.',
  'response:max output tokens': () => 'Gemini output was truncated at the token limit.',
  'response:empty response': () => 'Gemini returned an empty response.',
  cooldown: (result) => (
    `All Gemini models are temporarily cooling down; retry in ${Math.ceil(result.retryAfterMs / 1000)}s.`
  ),
  default: (result) => `All Gemini models failed: ${result.failures.join(' | ')}`,
};

// Process-local circuit breaker. Recoverable model failures should influence
// the next Discord request, not force every user to knock on the same busy
// endpoint again until the deployment restarts.
const geminiModelCooldowns = new Map();

function formatGeminiFailure(result) {
  const key = result.type === 'response'
    ? `${result.type}:${result.reason}`
    : result.type;
  return (GEMINI_FAILURE_FORMATTERS[key] || GEMINI_FAILURE_FORMATTERS.default)(result);
}

// ─── Gemini OCR ─────────────────────────────────────────────────────────────

function shouldFailoverGeminiModel(status, bodyText) {
  // Auth and malformed-request failures stay terminal: replaying the same bad
  // request across every model only adds latency and burns quota.
  if (GEMINI_FAILOVER_HTTP_STATUSES.has(status)) return true;
  const text = (bodyText || '').toLowerCase();
  return GEMINI_FAILOVER_BODY_HINTS.some((hint) => text.includes(hint));
}

function createGeminiRequestBody(prompt, imageBase64, mimeType) {
  return {
    contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: imageBase64 } }] }],
    generationConfig: GEMINI_GENERATION_CONFIG,
  };
}

export function maxInlineImageBytes(prompt, mimeType) {
  const emptyImageBytes = Buffer.byteLength(
    JSON.stringify(createGeminiRequestBody(prompt, '', mimeType)),
    'utf8',
  );
  const availableBase64Bytes = MAX_GEMINI_INLINE_REQUEST_BYTES - emptyImageBytes - 1;
  return Math.max(0, Math.floor(availableBase64Bytes / 4) * 3);
}

function extractGeminiResponse(payload) {
  const candidate = payload?.candidates?.[0];
  const text = (candidate?.content?.parts || [])
    .filter((part) => !part.thought)
    .map((part) => part?.text ?? '')
    .join('')
    .trim();

  return {
    finishReason: candidate?.finishReason,
    text,
    usageMetadata: payload?.usageMetadata,
  };
}

export function formatGeminiTokenUsage(usageMetadata) {
  if (!usageMetadata || typeof usageMetadata !== 'object') return '';
  const fields = [
    ['prompt', usageMetadata.promptTokenCount],
    ['output', usageMetadata.candidatesTokenCount],
    ['thoughts', usageMetadata.thoughtsTokenCount],
    ['total', usageMetadata.totalTokenCount],
  ].filter(([, value]) => Number.isFinite(value));
  if (fields.length === 0) return '';
  return `, tokens: ${fields.map(([label, value]) => `${label}=${value}`).join(' ')}`;
}

export function selectAvailableGeminiModels(models, now = Date.now()) {
  const available = [];
  const skipped = [];

  for (const model of models) {
    const key = model.toLowerCase();
    const state = geminiModelCooldowns.get(key);
    if (!state || state.until <= now) {
      if (state) geminiModelCooldowns.delete(key);
      available.push(model);
      continue;
    }

    skipped.push({
      model,
      reason: state.reason,
      remainingMs: state.until - now,
    });
  }

  const failure = available.length === 0 ? {
    ok: false,
    type: 'cooldown',
    retryAfterMs: Math.min(...skipped.map((item) => item.remainingMs)),
    failures: skipped.map((item) => `${item.model}: cooldown (${item.reason})`),
  } : null;
  return { available, skipped, failure };
}

export function createGeminiFailureError(result, models) {
  const error = new Error(formatGeminiFailure(result));
  let retryAfterMs = Number(result?.retryAfterMs);

  // A request can start with available models and still finish after every one
  // has entered the process-local circuit breaker. Preserve that state on the
  // thrown error so the batch coordinator can wait once instead of sending the
  // next attachment into a guaranteed zero-attempt failure.
  if (!Number.isFinite(retryAfterMs) || retryAfterMs <= 0) {
    const { available, skipped } = selectAvailableGeminiModels(models);
    if (available.length === 0 && skipped.length > 0) {
      retryAfterMs = Math.min(...skipped.map((item) => item.remainingMs));
    }
  }

  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    error.code = 'GEMINI_MODELS_COOLING_DOWN';
    error.retryAfterMs = Math.ceil(retryAfterMs);
  }
  return error;
}

function coolDownGeminiModel(model, reason, retryAfterMs = 0, now = Date.now()) {
  const configuredMs = config.geminiModelCooldownMs;
  const cooldownMs = Math.min(
    Math.max(configuredMs, retryAfterMs),
    Math.max(configuredMs, MAX_GEMINI_MODEL_COOLDOWN_MS),
  );
  geminiModelCooldowns.set(model.toLowerCase(), {
    reason,
    until: now + cooldownMs,
  });
  return cooldownMs;
}

function restoreGeminiModel(model) {
  geminiModelCooldowns.delete(model.toLowerCase());
}

/** Reset only adaptive model health; used by deterministic tests. */
export function clearGeminiModelCooldowns() {
  geminiModelCooldowns.clear();
}

export async function requestGeminiWithFallback({
  prompt,
  imageBase64,
  mimeType,
  models: configuredModels,
  parseResponse,
  onModelStart = () => {},
  onModelElapsed = () => {},
  onModelUsage = () => {},
  onModelSkipped = () => {},
  onRetry = () => {},
}) {
  // Recheck after downloading: another image can trip the breaker meanwhile.
  const { available: models, skipped, failure } = selectAvailableGeminiModels(configuredModels);
  for (const skippedModel of skipped) onModelSkipped(skippedModel);
  if (failure) return failure;

  // Inline images can approach Gemini's request limit. Serialize once so each
  // model fallback reuses the same large string instead of reallocating it.
  const requestBody = JSON.stringify(createGeminiRequestBody(prompt, imageBase64, mimeType));
  if (Buffer.byteLength(requestBody, 'utf8') >= MAX_GEMINI_INLINE_REQUEST_BYTES) {
    throw new Error('Gemini inline request too large (must be under 20MB including encoding).');
  }
  const failures = [];
  // Failover models share one wall-clock budget. A hung primary must not get
  // a fresh 30 seconds for every fallback in the chain; quick 404/429/5xx
  // responses still leave almost the full budget for the next model.
  const requestSignal = AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS);
  const requestDeadline = Date.now() + GEMINI_REQUEST_TIMEOUT_MS;
  // Keep one more model reachable after quick recoverable failures. Once an
  // attempt actually times out, the next model may use the remainder because
  // that timeout already consumed the protected portion of the deadline.
  let protectNextFallback = true;

  function handleAttemptFailure({
    error,
    model,
    hasFallback,
    attemptTimeoutMs,
    modelSignal,
    label,
  }) {
    failures.push(`${model}: ${error.name || error.message}`);
    const cooldownMs = coolDownGeminiModel(
      model,
      modelSignal.aborted ? 'timeout' : label,
    );
    if (requestSignal.aborted) {
      return { retry: false, result: { ok: false, type: 'network', model, error, failures } };
    }
    if (modelSignal.aborted && hasFallback) {
      protectNextFallback = false;
      onRetry({ type: 'timeout', model, error, timeoutMs: attemptTimeoutMs, cooldownMs });
      return { retry: true };
    }
    if (hasFallback) {
      protectNextFallback = true;
      onRetry({ type: 'network', model, error, cooldownMs });
      return { retry: true };
    }
    return { retry: false, result: { ok: false, type: 'network', model, error, failures } };
  }

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    const hasFallback = i < models.length - 1;
    const remainingMs = Math.max(0, requestDeadline - Date.now());
    if (remainingMs === 0 || requestSignal.aborted) {
      const error = requestSignal.reason || new DOMException('Gemini request timed out.', 'TimeoutError');
      return { ok: false, type: 'network', model, error, failures };
    }

    const preferredModelTimeoutMs = i === 0 && config.geminiPrimaryTimeoutOverridden
      ? config.geminiPrimaryTimeoutMs
      : resolveDefaultGeminiPrimaryTimeoutMs(model);
    // Every model keeps its model-aware cap. A promoted fallback must not take
    // the entire shared deadline merely because the previous model returned a
    // quick 429/503; that would prevent the next healthy model from running.
    const modelTimeoutMs = Math.min(
      preferredModelTimeoutMs || 8_000,
      remainingMs,
    );
    const shouldProtectFallback = protectNextFallback && hasFallback;
    const attemptTimeoutMs = resolveGeminiAttemptTimeoutMs({
      remainingMs,
      modelTimeoutMs,
      fallbackReserveMs: config.geminiFallbackReserveMs,
      hasFallback: shouldProtectFallback,
    });
    // Quick recoverable failures keep producing soft deadlines. A real timeout
    // flips protectNextFallback off so the promoted model receives whatever is
    // left under the one shared hard deadline.
    const modelSignal = attemptTimeoutMs < remainingMs
      ? AbortSignal.any([requestSignal, AbortSignal.timeout(attemptTimeoutMs)])
      : requestSignal;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const modelStartedAt = Date.now();
    onModelStart(model);

    let aiRes;
    try {
      aiRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: modelSignal,
      });
    } catch (error) {
      onModelElapsed({ model, elapsedMs: Date.now() - modelStartedAt });
      const outcome = handleAttemptFailure({
        error,
        model,
        hasFallback,
        attemptTimeoutMs,
        modelSignal,
        label: 'network error',
      });
      if (outcome.retry) continue;
      return outcome.result;
    }
    onModelElapsed({ model, elapsedMs: Date.now() - modelStartedAt });

    if (!aiRes.ok) {
      const bodyText = await aiRes.text().catch(() => '');
      failures.push(`${model}: HTTP ${aiRes.status}`);
      const recoverable = shouldFailoverGeminiModel(aiRes.status, bodyText);
      if (recoverable) {
        const retryAfterMs = parseRetryAfterMs(aiRes.headers.get('retry-after'));
        const cooldownMs = coolDownGeminiModel(
          model,
          `HTTP ${aiRes.status}`,
          retryAfterMs,
        );
        if (hasFallback) {
          protectNextFallback = true;
          onRetry({ type: 'http', model, status: aiRes.status, bodyText, cooldownMs });
          continue;
        }
      }
      return {
        ok: false,
        type: 'http',
        model,
        status: aiRes.status,
        bodyText,
        failures,
      };
    }

    let payload;
    try {
      payload = await aiRes.json();
    } catch (error) {
      const outcome = handleAttemptFailure({
        error,
        model,
        hasFallback,
        attemptTimeoutMs,
        modelSignal,
        label: 'response read error',
      });
      if (outcome.retry) continue;
      return outcome.result;
    }
    onModelUsage(payload?.usageMetadata);
    const parsed = await parseResponse({
      ...extractGeminiResponse(payload),
      model,
      hasFallback,
    });
    if (parsed?.retry === true) {
      failures.push(`${model}: ${parsed.reason}`);
      if (hasFallback) {
        protectNextFallback = true;
        continue;
      }
      return {
        ok: false,
        type: 'response',
        model,
        reason: parsed.reason,
        failures,
      };
    }

    restoreGeminiModel(model);
    return { ok: true, value: parsed?.value, model, failures };
  }

  return { ok: false, type: 'exhausted', failures };
}

export async function requestGeminiObject(prompt, imageBase64, mimeType, models) {
  const result = await requestGeminiWithFallback({
    prompt,
    imageBase64,
    mimeType,
    models,
    parseResponse: ({ text }) => {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { retry: true, reason: 'non-JSON object' };

      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          value: parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : null,
        };
      } catch {
        return { retry: true, reason: 'invalid JSON object' };
      }
    },
  });

  if (!result.ok && result.type !== 'http') {
    console.warn(`[listcheck] OCR ambiguity refinement failed: ${result.failures.join(' | ')}`);
  }
  return result.ok ? result.value : null;
}
