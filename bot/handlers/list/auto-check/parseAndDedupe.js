/**
 * handlers/list/auto-check/parseAndDedupe.js
 * Message parsing (`check <names>`, `roster <name>`), request classification,
 * in-memory message deduplication, per-user text cooldown, and Quick Add
 * candidate eligibility for auto-check channels.
 */

import { isCharacterIdentityVerified } from '../../../services/list-check/service.js';
import { createCooldownStore } from '../../../utils/cooldownStore.js';
import {
  isValidCharacterName,
  normalizeCharacterName,
  normalizeNameKey,
} from '../../../utils/names.js';

const COOLDOWN_MS = 10_000; // 10 seconds between checks per user
export const userCooldowns = createCooldownStore(COOLDOWN_MS);
const processedMessages = new Map(); // messageId -> timestamp
const inFlightMessages = new Set();
const MESSAGE_DEDUPE_TTL_MS = 10 * 60 * 1000;
export const AUTO_CHECK_MAX_IMAGES = 3;

/**
 * Parse an explicit auto-check text request. Bare names and words such as
 * `checkmate` are intentionally ignored so ordinary channel chatter cannot
 * trigger list checks.
 * @param {string} content
 * @returns {null|{names: string[], invalidTokens: string[]}}
 */
export function parseAutoCheckText(content) {
  const raw = String(content || '').trim();
  if (!/^check(?=$|[\s:])/iu.test(raw)) return null;

  const payload = raw.slice('check'.length).replace(/^\s*:\s*/u, '').trim();
  if (!payload) return { names: [], invalidTokens: [] };

  const tokens = payload.split(/[\s,;]+/u).filter(Boolean);
  const names = [];
  const invalidTokens = [];
  const seen = new Set();

  for (const token of tokens) {
    if (!isValidCharacterName(token)) {
      invalidTokens.push(token);
      continue;
    }
    const name = normalizeCharacterName(token);
    const key = normalizeNameKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }

  return { names, invalidTokens };
}

/**
 * Parse an explicit auto-check roster request (`roster NameOne` or
 * `roster: NameOne`). The raw payload is validated before normalization,
 * which would otherwise join `Alpha Beta` into one name.
 * @param {string} content - message text
 * @returns {null|{name: string|null}} null when the text is not a roster
 *   request; `name` is null unless the payload is exactly one valid name
 */
export function parseAutoRosterText(content) {
  const raw = String(content || '').trim();
  if (!/^roster(?=$|[\s:])/iu.test(raw)) return null;
  const payload = raw.slice('roster'.length).replace(/^\s*:\s*/u, '').trim();
  return {
    name: isValidCharacterName(payload) ? normalizeCharacterName(payload) : null,
  };
}

function pruneProcessedMessages(now = Date.now()) {
  for (const [messageId, ts] of processedMessages) {
    if (now - ts > MESSAGE_DEDUPE_TTL_MS) {
      processedMessages.delete(messageId);
    }
  }
}

/**
 * Reserve a message for auto-check processing. Returns true when the
 * caller has exclusive ownership and should proceed, false when the
 * message is already in flight or has been processed within the TTL
 * window. Discord can deliver MessageCreate twice (gateway retries +
 * duplicate listeners in dev); this guard prevents duplicate OCR/text checks
 * for the same source message.
 * @param {string} messageId - Discord message snowflake
 * @param {number} [now=Date.now()] - timestamp override for tests
 * @returns {boolean} true if claimed, false if already claimed/processed
 */
export function claimAutoCheckMessage(messageId, now = Date.now()) {
  if (!messageId) return true;
  pruneProcessedMessages(now);
  if (inFlightMessages.has(messageId) || processedMessages.has(messageId)) {
    return false;
  }
  inFlightMessages.add(messageId);
  return true;
}

/**
 * Release a previously claimed message. Pass `processed: false` for
 * early-exit paths (image-less, off-channel, no OCR names) so the
 * message can be re-claimed if it arrives again instead of being
 * locked out for the dedupe TTL.
 * @param {string} messageId - Discord message snowflake claimed earlier
 * @param {object} [options]
 * @param {boolean} [options.processed=true] - mark as processed (default true)
 * @param {number} [options.now=Date.now()] - timestamp override for tests
 * @returns {void}
 */
export function completeAutoCheckMessage(messageId, options = {}) {
  if (!messageId) return;
  const { processed = true, now = Date.now() } = options;
  inFlightMessages.delete(messageId);
  if (processed) {
    processedMessages.set(messageId, now);
  }
}

/** Clear message dedupe maps and per-user text cooldowns for tests. */
export function resetMessageDedupeForTest() {
  processedMessages.clear();
  inFlightMessages.clear();
  userCooldowns.clear();
}

/**
 * Keep Quick Add limited to verified characters that have no existing list
 * record. This prevents raw OCR/text noise from becoming a moderation entry.
 * @param {object} result - verified list-check result
 * @returns {boolean} true when the character is eligible for Quick Add
 */
export function isQuickAddCandidate(result) {
  return isCharacterIdentityVerified(result)
    && !result.blackEntry
    && !result.whiteEntry
    && !result.watchEntry
    && !result.trustedEntry;
}

/**
 * Classify a Discord message into an auto-check request (roster lookup,
 * screenshot batch, or `check <names>` text), or null when ignored.
 * @param {import('discord.js').Message} message
 * @param {{imageChecksEnabled: boolean}} options
 * @returns {null|{images: object[], rosterRequest?: object, textRequest?: object|null, ignoredImageCount?: number}}
 */
export function resolveAutoCheckRequest(message, { imageChecksEnabled }) {
  const rosterRequest = parseAutoRosterText(message.content);
  if (rosterRequest) return { images: [], rosterRequest };
  const imageAttachments = message.attachments.filter(
    (attachment) => attachment.contentType?.startsWith('image/')
  );
  const allImages = [...imageAttachments.values()];
  const images = allImages.slice(0, AUTO_CHECK_MAX_IMAGES);
  const textRequest = images.length > 0 ? null : parseAutoCheckText(message.content);
  if (images.length === 0 && !textRequest) return null;
  if (images.length > 0 && !imageChecksEnabled) return null;
  return {
    images,
    textRequest,
    ignoredImageCount: allImages.length - images.length,
  };
}
