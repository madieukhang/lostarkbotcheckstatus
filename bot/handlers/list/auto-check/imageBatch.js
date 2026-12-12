/**
 * handlers/list/auto-check/imageBatch.js
 * Serialized screenshot OCR queue, per-user allowance cap, one-shot Gemini
 * cooldown wait/retry loop, and cross-image unique-name merging.
 */

import { OCR_QUEUE_FULL_CODE } from '../../../services/list-check/service.js';
import { normalizeNameKey } from '../../../utils/names.js';
import { t } from '../../../services/i18n/index.js';
import { isOfficerOrSenior } from '../../../utils/approverRoles.js';

const AUTO_CHECK_MAX_IMAGE_REQUESTS = 8;
// One member's screenshots, running or waiting, so a single poster cannot
// fill the shared queue for every other server. Officers and seniors are
// not limited.
const AUTO_CHECK_MAX_IMAGE_REQUESTS_PER_USER = 3;
const AUTO_CHECK_MAX_COOLDOWN_RETRY_AFTER_MS = 60_000;
const AUTO_CHECK_COOLDOWN_WAIT_BUFFER_MS = 250;
const AUTO_CHECK_QUEUE_FULL_CODE = 'AUTO_CHECK_IMAGE_QUEUE_FULL';
const AUTO_CHECK_USER_QUEUE_FULL_CODE = 'AUTO_CHECK_USER_IMAGE_QUEUE_FULL';
// Full queues are busy signals, not failures: the message is not remembered,
// so the same screenshot can be sent again once the line moves.
export const BUSY_REJECTION_NOTICE_KEYS = Object.freeze({
  [AUTO_CHECK_QUEUE_FULL_CODE]: 'dialogue.check.imageQueueFull',
  [AUTO_CHECK_USER_QUEUE_FULL_CODE]: 'dialogue.check.imageUserQueueFull',
  [OCR_QUEUE_FULL_CODE]: 'dialogue.check.ocrQueueFull',
});

// Gemini OCR is intentionally serialized. A burst of two or three screenshots
// should become visible queued work instead of concurrent requests that compete
// for the same API quota and are more likely to fail with 429/503 responses.
let imageRequestQueueTail = Promise.resolve();
let queuedImageRequestCount = 0;
const queuedImageRequestsByUser = new Map();

/** Clear serialized image queue counters for deterministic tests. */
export function resetImageQueueForTest() {
  imageRequestQueueTail = Promise.resolve();
  queuedImageRequestCount = 0;
  queuedImageRequestsByUser.clear();
}

/**
 * Serialize each batch's OCR work, then release the slot before list/roster
 * lookups and final rendering. A batch may contain up to three attachments.
 *
 * @template T
 * @param {() => Promise<T>} task
 * @param {(waitingAhead: number) => Promise<void>} [onQueued]
 * @param {string} [userId] - the poster, counted against their own allowance
 * @returns {Promise<T>}
 */
async function runQueuedImageRequest(task, onQueued, userId = '') {
  const waitingAhead = queuedImageRequestCount;
  const userLimited = Boolean(userId) && !isOfficerOrSenior(userId);
  const userCount = queuedImageRequestsByUser.get(userId) || 0;
  const refusal = [
    { full: waitingAhead >= AUTO_CHECK_MAX_IMAGE_REQUESTS, code: AUTO_CHECK_QUEUE_FULL_CODE, limit: AUTO_CHECK_MAX_IMAGE_REQUESTS },
    { full: userLimited && userCount >= AUTO_CHECK_MAX_IMAGE_REQUESTS_PER_USER, code: AUTO_CHECK_USER_QUEUE_FULL_CODE, limit: AUTO_CHECK_MAX_IMAGE_REQUESTS_PER_USER },
  ].find(({ full }) => full);
  if (refusal) {
    const error = new Error(`Screenshot queue is full (${refusal.limit} requests).`);
    error.code = refusal.code;
    error.limit = refusal.limit;
    throw error;
  }
  queuedImageRequestCount += 1;
  if (userLimited) queuedImageRequestsByUser.set(userId, userCount + 1);

  const previous = imageRequestQueueTail.catch(() => {});
  let releaseSlot;
  const currentSlot = new Promise((resolve) => {
    releaseSlot = resolve;
  });
  imageRequestQueueTail = previous.then(() => currentSlot);

  try {
    if (waitingAhead > 0) await onQueued?.(waitingAhead);
    await previous;
    return await task();
  } finally {
    queuedImageRequestCount -= 1;
    if (userLimited) {
      const left = (queuedImageRequestsByUser.get(userId) || 1) - 1;
      if (left > 0) queuedImageRequestsByUser.set(userId, left);
      else queuedImageRequestsByUser.delete(userId);
    }
    releaseSlot();
    if (queuedImageRequestCount === 0) imageRequestQueueTail = Promise.resolve();
  }
}

/**
 * Append non-empty display names while deduplicating by canonical key across
 * images or tokens.
 * @param {string[]} target
 * @param {string[]} names
 * @param {Set<string>} seen
 * @returns {void}
 */
export function mergeUniqueNames(target, names, seen) {
  for (const rawName of names) {
    // OCR already returns display-ready names. Preserve that casing while
    // using the canonical key only for cross-image deduplication.
    const name = String(rawName ?? '').trim();
    const key = normalizeNameKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    target.push(name);
  }
}

/**
 * Run queued OCR across all attachments of one message, including a one-shot
 * wait/retry when all Gemini models enter cooldown, and throw when every
 * attachment in the batch fails.
 * @param {object} options
 * @returns {Promise<{names: string[], failedImages: Array<{index: number, error: Error}>}>}
 */
export async function extractImageBatchNames({
  message,
  request,
  requestUi,
  lang,
  suggestionContext,
  extractNamesFromImageFn,
  waitFn,
  setProgressMessage,
  imageLimitLine,
}) {
  const names = [];
  const failedImages = [];
  let cooldownRetryUsed = false;

  await runQueuedImageRequest(async () => {
    const seenNames = new Set();
    for (const [index, image] of request.images.entries()) {
      await setProgressMessage(message, requestUi, lang, 'reading', [
        t('dialogue.check.imageProgress', lang, {
          current: index + 1,
          count: request.images.length,
        }),
        t('dialogue.check.modeProgress', lang, { mode: t(`dialogue.check.modes.${request.mode}`, lang) }),
        imageLimitLine(request, lang),
      ]);
      try {
        let extractedNames;
        while (true) {
          try {
            extractedNames = await extractNamesFromImageFn(image, {
              mode: request.mode,
              refineAmbiguousDiacritics: true,
              suggestionCache: suggestionContext.cache,
              suggestionContext,
            });
            break;
          } catch (error) {
            const retryAfterMs = Number(error?.retryAfterMs);
            const canWaitAndRetry = (
              !cooldownRetryUsed
              && error?.code === 'GEMINI_MODELS_COOLING_DOWN'
              && Number.isFinite(retryAfterMs)
              && retryAfterMs > 0
              && retryAfterMs <= AUTO_CHECK_MAX_COOLDOWN_RETRY_AFTER_MS
            );
            if (!canWaitAndRetry) throw error;

            cooldownRetryUsed = true;
            const waitMs = Math.ceil(retryAfterMs) + AUTO_CHECK_COOLDOWN_WAIT_BUFFER_MS;
            const retrySeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
            console.warn(
              `[auto-check] all Gemini models cooling down; retrying image`
              + ` ${index + 1}/${request.images.length} in ${retrySeconds}s.`,
            );
            await setProgressMessage(message, requestUi, lang, 'cooldown', [
              t('dialogue.check.imageCooldownWait', lang, {
                current: index + 1,
                count: request.images.length,
                seconds: retrySeconds,
              }),
              imageLimitLine(request, lang),
            ]);
            await waitFn(waitMs);
            await setProgressMessage(message, requestUi, lang, 'reading', [
              t('dialogue.check.imageProgress', lang, {
                current: index + 1,
                count: request.images.length,
              }),
              imageLimitLine(request, lang),
            ]);
          }
        }
        mergeUniqueNames(names, extractedNames, seenNames);
      } catch (error) {
        failedImages.push({ index: index + 1, error });
        console.warn(
          `[auto-check] OCR image ${index + 1}/${request.images.length} failed:`
          + ` ${error?.message || String(error)}; continuing batch.`,
        );
      }
    }
    console.log(
      `[auto-check] image batch OCR complete attachments=${request.images.length}`
      + ` failed=${failedImages.length} names=${names.length}.`,
    );
  }, async (waitingAhead) => {
    await setProgressMessage(message, requestUi, lang, 'queued', [
      t('dialogue.check.imageQueued', lang, { count: waitingAhead }),
      imageLimitLine(request, lang),
    ]);
  }, message.author.id);

  if (failedImages.length === request.images.length) {
    const lastError = failedImages.at(-1).error;
    // A full OCR slot queue is a busy signal, not an OCR failure. Keep the
    // error identity so the handler answers with the dedicated notice.
    if (failedImages.every(({ error }) => error?.code === OCR_QUEUE_FULL_CODE)) {
      throw lastError;
    }
    throw new Error(
      `OCR failed for all ${request.images.length} image(s).`
      + ` Last error: ${lastError?.message || String(lastError)}`,
    );
  }

  return { names, failedImages };
}
