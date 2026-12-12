/**
 * imageRehost.js
 *
 * Keeps evidence images readable for the lifetime of a list entry.
 *
 * Discord CDN attachment URLs include signed expiry tokens (`?ex=...&hm=...`)
 * that invalidate after ~24 hours, so an entry does not store one. When a user
 * attaches an image to /la-list add (or similar), the bot re-uploads it to a
 * dedicated "evidence channel" in the owner guild and stores that message ID +
 * channel ID; the same bytes also go to MongoDB (utils/evidenceStore.js, keyed
 * by SHA-256). To display the image, the bot fetches the stored message via
 * the Discord API, which re-signs the attachment URL on every fetch.
 *
 * Two layers: when Discord reports the archive message gone, the display path
 * serves the database copy, re-posting it to the evidence channel and pointing
 * the entries at the new message. An entry written straight to the database
 * (only imageSha256 set) is archived the same way the first time it is shown.
 * copyArchiveToDatabase backfills the database copy for older archive messages.
 *
 * The evidence channel is configured via /la-remote action:evidencechannel
 * (Senior-only) and stored on the owner guild's GuildConfig.evidenceChannelId.
 * If unset, the bot falls back to legacy direct-URL storage with a warning.
 */

import { readBodyWithin } from './responseBody.js';
import { escapeEmbedText } from './discordText.js';
import {
  EVIDENCE_COPY_MAX_BYTES,
  storeEvidenceImage,
} from './evidenceStore.js';
import {
  REHOST_DOWNLOAD_TIMEOUT_MS,
  UNTYPED_CONTENT_TYPE,
  fetchPublicUrl,
  imageFilenameFromUrl,
  imageSignatureExtension,
} from './imageRehost/publicFetch.js';
import {
  getEvidenceChannelId,
  postToEvidenceChannel,
  probeArchiveImage,
} from './imageRehost/archiveChannel.js';

export {
  isEvidenceArchiveMessage,
  probeArchiveImage,
} from './imageRehost/archiveChannel.js';
export {
  refreshLegacyImageUrl,
  isLegacyEvidence,
  hasEvidence,
  resolveDisplayImageUrl,
} from './imageRehost/displayHeal.js';

// Bot uploads are capped at 25 MB; the margin leaves room for the message.
const REHOST_MAX_BYTES = 24 * 1024 * 1024;

const EVIDENCE_LIST_ICON = Object.freeze({
  black: '⛔',
  watch: '⚠️',
  white: '✅',
});

/**
 * Archive an in-memory image buffer directly to the evidence channel and copy
 * its bytes to MongoDB. Validates real image magic bytes and the upload size cap.
 * @param {Buffer} buffer - raw image bytes
 * @param {import('discord.js').Client} client - Discord client for the evidence channel
 * @param {object} [meta]
 * @param {string} [meta.entryName] - character name for archive audit embed
 * @param {string} [meta.addedBy] - requester label for archive audit embed
 * @param {string} [meta.listType] - 'black' | 'white' | 'watch'
 * @param {string} [meta.filename] - preferred attachment filename
 * @param {string} [meta.contentType] - MIME type hint when known
 * @param {boolean} [meta.pending] - true while attached only to a pending approval
 * @param {boolean} [meta.throwOnError] - throw instead of returning null on failure
 * @returns {Promise<{ messageId: string, channelId: string, freshUrl: string } | null>}
 */
export async function archiveImageBuffer(buffer, client, meta = {}) {
  const throwOnError = meta.throwOnError === true;
  const fail = (msg, detail = '') => {
    console.warn(`[imageRehost] ${msg}${detail ? ` (${detail})` : ''}`);
    if (throwOnError) throw new Error(msg);
    return null;
  };

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return fail('image buffer is empty');
  if (buffer.length > REHOST_MAX_BYTES) return fail('file too large to rehost (> 24 MB limit)');

  const sniffedExt = imageSignatureExtension(buffer);
  if (!sniffedExt) return fail('buffer is not an image');

  const channelId = await getEvidenceChannelId();
  if (!channelId) {
    return fail('No evidence channel configured. Use /la-remote action:evidencechannel to set one.');
  }

  const filename = meta.filename || `evidence.${sniffedExt}`;
  const auditLines = [];
  if (meta.entryName) auditLines.push(`${EVIDENCE_LIST_ICON[meta.listType] || '📎'} ${meta.entryName}`);
  if (meta.addedBy) auditLines.push(`Added by: ${escapeEmbedText(meta.addedBy)}`);
  const [title, ...details] = auditLines;

  let archived;
  try {
    archived = await postToEvidenceChannel(channelId, { buffer, filename, title, details }, client);
  } catch (err) {
    return fail(err.message);
  }

  const contentType = /^image\//i.test(meta.contentType || '')
    ? meta.contentType
    : `image/${sniffedExt}`;
  await storeEvidenceImage({
    buffer,
    contentType,
    filename,
    archive: { messageId: archived.messageId, channelId: archived.channelId },
    pending: meta.pending === true,
  });
  return archived;
}

/**
 * Download an image URL and re-upload it to the evidence channel for
 * permanent storage. Returns metadata for the rehosted message. A URL whose
 * host (or any redirect target) resolves to a non-public address, or whose
 * body is not an image, is refused and nothing is uploaded.
 *
 * @param {string} originalUrl - The Discord CDN URL (or any image URL) to rehost
 * @param {Client} client - The Discord.js client (used to fetch evidence channel)
 * @param {Object} [meta] - Optional context for the rehosted message body
 * @param {string} [meta.entryName] - Character name (for evidence message text)
 * @param {string} [meta.addedBy] - Display name of the requester
 * @param {string} [meta.listType] - 'black' / 'white' / 'watch'
 * @param {boolean} [meta.pending] - a member's request archives it before any
 *   approval, so the evidence sweep may remove it if nothing keeps it
 * @param {boolean} [meta.throwOnError] - When true, throws an Error with a
 *   specific message instead of returning null on any failure path. Used by
 *   callers (like /la-remote action:syncimages) that need the actual error
 *   text in their reporting. Default behavior (false) preserves backward
 *   compatibility with the original null-on-failure contract.
 * @returns {Promise<{ messageId: string, channelId: string, freshUrl: string } | null>}
 *   Returns the rehost metadata on success, or null on any failure (caller
 *   should fall back to storing the original URL as legacy). When
 *   `meta.throwOnError === true`, throws on failure instead of returning null.
 */
export async function rehostImage(originalUrl, client, meta = {}) {
  const throwOnError = meta.throwOnError === true;
  // Local helper: choose between throw and return-null based on the option,
  // and always log to console for Railway log forensics. The thrown message
  // can reach a channel through the multiadd summary, so `detail`, text the
  // image host chose, goes to the log only.
  const fail = (msg, detail = '') => {
    console.warn(`[imageRehost] ${msg}${detail ? ` (${detail})` : ''}`);
    if (throwOnError) throw new Error(msg);
    return null;
  };

  if (!originalUrl) return fail('originalUrl is empty');

  // Resolve evidence channel ID before downloading so an unconfigured channel
  // does not spend bandwidth on an image that cannot be archived.
  const channelId = await getEvidenceChannelId();
  if (!channelId) {
    return fail('No evidence channel configured. Use /la-remote action:evidencechannel to set one.');
  }

  // Step 1: Download the original image (URL still valid at this point).
  // Separate try blocks per async op so that a thrown error from fail()
  // inside one try block doesn't get re-caught by an outer catch and
  // double-wrapped into "download fetch threw: download HTTP 404" style
  // nonsense messages.
  let download;
  try {
    download = await fetchPublicUrl(originalUrl);
  } catch (err) {
    return fail(`download fetch threw: ${err.message}`);
  }
  if (download.refusal) return fail(`download refused: ${download.refusal}`);
  const { response } = download;

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return fail(`download HTTP ${response.status}`, response.statusText);
  }

  // Only an image goes into the archive. A body typed as an image or without
  // a specific type is read and kept only when it starts with an image
  // signature; any other type is not read.
  const contentType = response.headers.get('content-type') || '';
  const typedImage = /^image\//i.test(contentType);
  const notAnImage = 'download is not an image';
  const typeDetail = contentType || 'no content type';
  if (!typedImage && !UNTYPED_CONTENT_TYPE.test(contentType)) {
    await response.body?.cancel().catch(() => {});
    return fail(notAnImage, typeDetail);
  }

  let buffer;
  try {
    buffer = await readBodyWithin(response, REHOST_MAX_BYTES);
  } catch (err) {
    return fail(err.code === 'BODY_TOO_LARGE'
      ? 'file too large to rehost (> 24 MB limit)'
      : `download read body failed: ${err.message}`);
  }
  const sniffedExt = imageSignatureExtension(buffer);
  if (!sniffedExt) return fail(notAnImage, typeDetail);

  const filename = imageFilenameFromUrl(originalUrl, `evidence.${sniffedExt}`);
  return archiveImageBuffer(buffer, client, {
    ...meta,
    filename,
    contentType: typedImage ? contentType : `image/${sniffedExt}`,
  });
}

/**
 * Copy one archived image into the database, keyed to its archive message.
 * Used by the syncimages backfill for images archived before the database
 * copy existed.
 * @param {string} messageId - evidence-channel message
 * @param {string} channelId - its channel
 * @param {Client} client - the bot client
 * @returns {Promise<{status: 'stored'|'gone'|'failed', error: string}>}
 */
export async function copyArchiveToDatabase(messageId, channelId, client) {
  const archived = await probeArchiveImage(messageId, channelId, client);
  if (!archived.url) {
    return archived.gone
      ? { status: 'gone', error: 'archive message is gone' }
      : { status: 'failed', error: 'archive message could not be read' };
  }

  let response;
  try {
    response = await fetch(archived.url, { signal: AbortSignal.timeout(REHOST_DOWNLOAD_TIMEOUT_MS) });
  } catch (err) {
    return { status: 'failed', error: `download fetch threw: ${err.message}` };
  }
  if (!response.ok) return { status: 'failed', error: `download HTTP ${response.status}` };

  let buffer;
  try {
    buffer = await readBodyWithin(response, EVIDENCE_COPY_MAX_BYTES);
  } catch (err) {
    return {
      status: 'failed',
      error: err.code === 'BODY_TOO_LARGE' ? 'image is over the database copy cap' : `download read body failed: ${err.message}`,
    };
  }

  const sha256 = await storeEvidenceImage({
    buffer,
    contentType: response.headers.get('content-type') || '',
    filename: imageFilenameFromUrl(archived.url, 'evidence.png'),
    archive: { messageId, channelId },
  });
  return sha256 ? { status: 'stored', error: '' } : { status: 'failed', error: 'database copy failed' };
}
