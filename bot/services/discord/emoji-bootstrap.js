/**
 * services/discord/emoji-bootstrap.js
 *
 * Bot-startup bootstrap that mirrors PNG folders onto the bot's Discord
 * application emoji slots, in three passes run one after the other:
 *   - `assets/class-icons/` fills `CLASS_EMOJI_MAP` (`bot/models/Class.js`)
 *     with `<:name:id>` strings keyed by class display name. Powers the
 *     class-icon prefix shown before character names in scan progress /
 *     result cards, enrich success card, completion DMs, and the visible
 *     roster card.
 *   - `assets/support-icons/` fills `SUPPORT_ICON_EMOJI_MAP`
 *     (`bot/models/SupportIcon.js`) with the buff and build icons of the
 *     `/la-autolist` panel, keyed by `SUPPORT_ICON_KEYS`.
 *   - `assets/help-icons/` fills `HELP_ICON_EMOJI_MAP`
 *     (`bot/models/HelpIcon.js`) with the icons of the channel boards and
 *     the `/la-help` pages.
 *
 * Ported from sister bot RaidManage (`bot/services/emoji-bootstrap.js`)
 * to ESM. RaidManage's separate bot-expression branch is outside its scope.
 *
 * **Content-addressed naming.** Each emoji is uploaded with the name
 * `{fileBaseName}_{md5short}` where md5short is the first 6 chars of
 * the PNG's MD5 hash. On every restart the bootstrap:
 *   - Lists existing application emoji
 *   - For each PNG, computes the expected name from current content
 *   - If an existing emoji matches the expected name -> content unchanged,
 *     reuse the ID
 *   - If an existing emoji exists for the file base but with a DIFFERENT
 *     hash suffix (or no suffix at all - legacy from pre-hash bootstrap)
 *     -> content changed, DELETE the stale emoji + upload new one
 *   - If no existing emoji for the file base -> upload
 *
 * Result: any time a PNG file content changes (new art, color invert,
 * source upgrade) the bot detects it on the next deploy and refreshes
 * Discord's copy automatically without environment changes or a manual script.
 *
 * Failure mode: any error (REST blocked, app emoji slot exhausted, etc.)
 * is logged and swallowed. Bot keeps running with whatever subset of each
 * map got populated; getClassEmoji falls back to empty string for unmapped
 * classes, so render paths omit unavailable icons, and the support panel
 * uses its own fallback emoji for an unmapped icon. A help icon that is not
 * mapped is left out.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { CLASS_NAMES, CLASS_EMOJI_MAP } from '../../models/Class.js';
import { HELP_ICON_EMOJI_MAP, HELP_ICON_FILE } from '../../models/HelpIcon.js';
import { SUPPORT_ICON_EMOJI_MAP, SUPPORT_ICON_KEYS } from '../../models/SupportIcon.js';
import { sleep as delay } from '../../utils/async.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 3 levels up from bot/services/discord/ → repo root, then assets/.
// A wrong depth makes icon discovery find no files, and the bootstrap then
// only reuses the emoji slots already on Discord.
const CLASS_ICONS_DIR = path.resolve(__dirname, '..', '..', '..', 'assets', 'class-icons');
const SUPPORT_ICONS_DIR = path.resolve(__dirname, '..', '..', '..', 'assets', 'support-icons');
const HELP_ICONS_DIR = path.resolve(__dirname, '..', '..', '..', 'assets', 'help-icons');

// Class IDs that share art use one uploaded emoji and map both display names
// to the same ID, reducing application emoji slot usage.
const CLASS_ALIAS_GROUPS = [
  ['soulmaster', 'force_master'], // both = Soulfist
  ['hawkeye', 'hawk_eye'], // both = Sharpshooter
];

const MIME_SIGNATURES = [
  { mime: 'image/png', segments: [[0, [0x89, 0x50, 0x4e, 0x47]]] },
  { mime: 'image/webp', segments: [[0, [0x52, 0x49, 0x46, 0x46]], [8, [0x57, 0x45, 0x42, 0x50]]] },
  { mime: 'image/gif', segments: [[0, [0x47, 0x49, 0x46]]] },
  { mime: 'image/jpeg', segments: [[0, [0xff, 0xd8, 0xff]]] },
];

function detectMime(buffer) {
  const signature = MIME_SIGNATURES.find(({ segments }) => segments.every(
    ([offset, bytes]) => bytes.every((byte, index) => buffer[offset + index] === byte)
  ));
  return signature?.mime || 'application/octet-stream';
}

function shortHash(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex').slice(0, 6);
}

function expectedEmojiName(fileBase, buffer) {
  return `${fileBase}_${shortHash(buffer)}`;
}

// Identify an existing application emoji that "belongs" to a given file
// base name, regardless of its hash suffix (or lack thereof). Matches:
//   - The exact base with no underscore suffix (legacy pre-hash format)
//   - The base followed by `_` + hex (current hash-suffix format)
function findExistingForFileBase(existingByName, fileBase) {
  if (existingByName.has(fileBase)) return existingByName.get(fileBase);
  const re = new RegExp(`^${fileBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_[0-9a-f]{1,12}$`);
  for (const [name, emoji] of existingByName) {
    if (re.test(name)) return emoji;
  }
  return null;
}

async function listAppEmoji({ rest, appId, namespace }) {
  try {
    const list = await rest.get(`/applications/${appId}/emojis`);
    const items = Array.isArray(list?.items)
      ? list.items
      : Array.isArray(list)
        ? list
        : [];
    const byName = new Map();
    for (const e of items) byName.set(e.name, e);
    return byName;
  } catch (err) {
    console.warn(`[${namespace}] failed to list app emojis (continuing without bootstrap):`, err?.message || err);
    return null;
  }
}

const EMPTY_BOOTSTRAP_RESULT = Object.freeze({
  uploaded: 0,
  reused: 0,
  refreshed: 0,
  aliasResolved: 0,
  aliasCleanedUp: 0,
  orphans: 0,
  skipped: 0,
  failed: 0,
  total: 0,
});

function emptyBootstrapResult() {
  return { ...EMPTY_BOOTSTRAP_RESULT };
}

function selectPreferredImageFiles(iconsDir, namespace) {
  const allFiles = fs.readdirSync(iconsDir)
    .filter((filename) => /\.(png|webp|gif|jpg|jpeg)$/i.test(filename));
  const extPriority = { png: 0, gif: 1, jpg: 2, jpeg: 2, webp: 3 };
  const preferredByBase = new Map();
  for (const filename of allFiles) {
    const parsed = path.parse(filename);
    const priority = extPriority[parsed.ext.replace(/^\./, '').toLowerCase()] ?? 99;
    const current = preferredByBase.get(parsed.name);
    if (!current || priority < current.priority) {
      preferredByBase.set(parsed.name, { filename, priority });
    }
  }
  if (preferredByBase.size !== allFiles.length) {
    const winners = new Set([...preferredByBase.values()].map((entry) => entry.filename));
    const dropped = allFiles.filter((filename) => !winners.has(filename));
    console.warn(`[${namespace}] duplicate basenames in ${iconsDir}; ignoring: ${dropped.join(', ')}`);
  }
  return [...preferredByBase.values()].map((entry) => entry.filename);
}

function createAliasIndex(aliasGroups) {
  const canonicalByAlias = new Map();
  const aliases = new Set();
  for (const [canonical, ...groupAliases] of aliasGroups) {
    for (const alias of groupAliases) {
      canonicalByAlias.set(alias, canonical);
      aliases.add(alias);
    }
  }
  return { canonicalByAlias, aliases };
}

async function cleanupAliasEmoji({ client, appId, namespace, existingByName, aliases, delayMs }) {
  let cleaned = 0;
  for (const [name, emoji] of [...existingByName.entries()]) {
    const candidateBase = name.replace(/_[0-9a-f]{1,12}$/i, '');
    if (!aliases.has(candidateBase)) continue;
    try {
      await client.rest.delete(`/applications/${appId}/emojis/${emoji.id}`);
      existingByName.delete(name);
      cleaned += 1;
      console.log(`[${namespace}] deleted duplicate alias :${name}: (canonical handles it)`);
      await delay(delayMs);
    } catch (err) {
      console.warn(`[${namespace}] failed to delete duplicate alias :${name}: (${emoji.id}):`, err?.message || err);
    }
  }
  return cleaned;
}

function sortCanonicalFilesFirst(files, canonicalByAlias) {
  return [...files].sort((left, right) => {
    const leftIsAlias = canonicalByAlias.has(path.parse(left).name);
    const rightIsAlias = canonicalByAlias.has(path.parse(right).name);
    if (leftIsAlias === rightIsAlias) return left.localeCompare(right);
    return leftIsAlias ? 1 : -1;
  });
}

function createEmojiSyncState(aliasCleanedUp) {
  return {
    matchedEmojiIds: new Set(),
    idByFileBase: {},
    fullNameByFileBase: {},
    uploaded: 0,
    reused: 0,
    refreshed: 0,
    aliasResolved: 0,
    aliasCleanedUp,
    skipped: 0,
    failed: 0,
  };
}

function mapAliasEmoji(fileBase, displayKey, canonical, emojiMap, state) {
  const canonicalId = state.idByFileBase[canonical];
  const canonicalName = state.fullNameByFileBase[canonical];
  if (!canonicalId || !canonicalName) {
    state.skipped += 1;
    return;
  }
  emojiMap[displayKey] = `<:${canonicalName}:${canonicalId}>`;
  state.idByFileBase[fileBase] = canonicalId;
  state.fullNameByFileBase[fileBase] = canonicalName;
  state.aliasResolved += 1;
}

function mapExistingEmoji(fileBase, displayKey, existing, emojiMap, state) {
  emojiMap[displayKey] = `<:${existing.name}:${existing.id}>`;
  state.idByFileBase[fileBase] = existing.id;
  state.fullNameByFileBase[fileBase] = existing.name;
  state.matchedEmojiIds.add(existing.id);
  state.reused += 1;
}

async function deleteStaleEmoji({ client, appId, namespace, existing, state, delayMs }) {
  try {
    await client.rest.delete(`/applications/${appId}/emojis/${existing.id}`);
    state.matchedEmojiIds.add(existing.id);
    await delay(delayMs);
    return true;
  } catch (err) {
    console.warn(`[${namespace}] failed to delete stale :${existing.name}: (${existing.id}) before refresh:`, err?.message || err);
    state.failed += 1;
    return false;
  }
}

async function uploadEmoji({ client, appId, namespace, filename, fileBase, displayKey, buffer, expectedName, existing, emojiMap, state, delayMs }) {
  if (buffer.byteLength > 256 * 1024) {
    console.warn(`[${namespace}] ${filename} is ${buffer.byteLength}B (over 256KB cap); skipping`);
    state.failed += 1;
    return;
  }
  try {
    const dataUri = `data:${detectMime(buffer)};base64,${buffer.toString('base64')}`;
    const created = await client.rest.post(`/applications/${appId}/emojis`, {
      body: { name: expectedName, image: dataUri },
    });
    if (!created?.id) {
      console.warn(`[${namespace}] ${filename} upload returned no id; skipping`);
      state.failed += 1;
      return;
    }
    emojiMap[displayKey] = `<:${created.name}:${created.id}>`;
    state.idByFileBase[fileBase] = created.id;
    state.fullNameByFileBase[fileBase] = created.name;
    state.matchedEmojiIds.add(created.id);
    if (existing) state.refreshed += 1;
    else state.uploaded += 1;
    await delay(delayMs);
  } catch (err) {
    state.failed += 1;
    console.warn(`[${namespace}] failed to upload ${filename}:`, err?.message || err);
  }
}

async function syncEmojiFile({ client, appId, namespace, iconsDir, filename, emojiMap, resolveDisplayKey, canonicalByAlias, existingByName, state, delayMs }) {
  const fileBase = path.parse(filename).name;
  const displayKey = resolveDisplayKey(fileBase);
  if (!displayKey) {
    state.skipped += 1;
    return;
  }
  const canonical = canonicalByAlias.get(fileBase);
  if (canonical) {
    mapAliasEmoji(fileBase, displayKey, canonical, emojiMap, state);
    return;
  }

  const buffer = fs.readFileSync(path.join(iconsDir, filename));
  const expectedName = expectedEmojiName(fileBase, buffer);
  const existing = findExistingForFileBase(existingByName, fileBase);
  if (existing?.name === expectedName) {
    mapExistingEmoji(fileBase, displayKey, existing, emojiMap, state);
    return;
  }
  if (existing && !(await deleteStaleEmoji({ client, appId, namespace, existing, state, delayMs }))) {
    return;
  }
  await uploadEmoji({
    client,
    appId,
    namespace,
    filename,
    fileBase,
    displayKey,
    buffer,
    expectedName,
    existing,
    emojiMap,
    state,
    delayMs,
  });
}

function findOrphanEmojiNames(existingByName, matchedEmojiIds, resolveDisplayKey) {
  const names = [];
  for (const [name, emoji] of existingByName) {
    if (matchedEmojiIds.has(emoji.id)) continue;
    const candidateBase = name.replace(/_[0-9a-f]{1,12}$/i, '');
    if (resolveDisplayKey(candidateBase)) names.push(name);
  }
  return names;
}

function summarizeEmojiSync(state, orphanCount) {
  const total = state.uploaded + state.reused + state.refreshed + state.aliasResolved;
  return {
    uploaded: state.uploaded,
    reused: state.reused,
    refreshed: state.refreshed,
    aliasResolved: state.aliasResolved,
    aliasCleanedUp: state.aliasCleanedUp,
    orphans: orphanCount,
    skipped: state.skipped,
    failed: state.failed,
    total,
  };
}

export async function bootstrapEmojiFolder(client, {
  namespace,
  iconsDir,
  emojiMap,
  resolveDisplayKey,
  aliasGroups = [],
  mutationDelayMs = 250,
}) {
  if (!fs.existsSync(iconsDir)) {
    console.warn(`[${namespace}] icons dir not found at ${iconsDir}; skipping bootstrap`);
    return emptyBootstrapResult();
  }
  const files = selectPreferredImageFiles(iconsDir, namespace);
  if (files.length === 0) {
    console.warn(`[${namespace}] no image files in ${iconsDir}; skipping bootstrap`);
    return emptyBootstrapResult();
  }

  const appId = client.application?.id || client.user?.id;
  if (!appId) {
    console.warn(`[${namespace}] could not resolve application id; skipping bootstrap`);
    return emptyBootstrapResult();
  }
  const existingByName = await listAppEmoji({ rest: client.rest, appId, namespace });
  if (!existingByName) return emptyBootstrapResult();

  const aliasIndex = createAliasIndex(aliasGroups);
  const aliasCleanedUp = await cleanupAliasEmoji({
    client,
    appId,
    namespace,
    existingByName,
    aliases: aliasIndex.aliases,
    delayMs: mutationDelayMs,
  });
  const state = createEmojiSyncState(aliasCleanedUp);
  for (const filename of sortCanonicalFilesFirst(files, aliasIndex.canonicalByAlias)) {
    await syncEmojiFile({
      client,
      appId,
      namespace,
      iconsDir,
      filename,
      emojiMap,
      resolveDisplayKey,
      canonicalByAlias: aliasIndex.canonicalByAlias,
      existingByName,
      state,
      delayMs: mutationDelayMs,
    });
  }

  const orphanNames = findOrphanEmojiNames(existingByName, state.matchedEmojiIds, resolveDisplayKey);
  if (orphanNames.length > 0) {
    console.warn(`[${namespace}] orphan emoji on application (no matching PNG): ${orphanNames.join(', ')} - delete manually at https://discord.com/developers/applications if no longer wanted`);
  }
  const result = summarizeEmojiSync(state, orphanNames.length);
  console.log(`[${namespace}] bootstrap done: uploaded=${result.uploaded} refreshed=${result.refreshed} reused=${result.reused} aliasResolved=${result.aliasResolved} aliasCleanedUp=${result.aliasCleanedUp} orphans=${result.orphans} skipped=${result.skipped} failed=${result.failed} totalActive=${result.total}`);
  return result;
}

/**
 * Bootstrap class emoji: mirrors `assets/class-icons/` -> CLASS_EMOJI_MAP
 * keyed by class display name. Filename = bible class ID (e.g.,
 * `bard.png`); CLASS_NAMES translates to display name.
 *
 * @param {import('discord.js').Client} client
 * @returns {Promise<{uploaded: number, reused: number, refreshed: number, aliasResolved: number, aliasCleanedUp: number, orphans: number, skipped: number, failed: number, total: number}>}
 */
export async function bootstrapClassEmoji(client) {
  return bootstrapEmojiFolder(client, {
    namespace: 'class-emoji',
    iconsDir: CLASS_ICONS_DIR,
    emojiMap: CLASS_EMOJI_MAP,
    resolveDisplayKey: (fileBase) => (Object.hasOwn(CLASS_NAMES, fileBase) ? CLASS_NAMES[fileBase] : null),
    aliasGroups: CLASS_ALIAS_GROUPS,
  });
}

/**
 * Bootstrap support buff and build emoji: mirrors `assets/support-icons/`
 * -> SUPPORT_ICON_EMOJI_MAP keyed by file base name. A file whose base is
 * not a SUPPORT_ICON_KEYS entry is skipped.
 *
 * @param {import('discord.js').Client} client
 * @param {{mutationDelayMs?: number}} [options] - pause between uploads
 * @returns {Promise<{uploaded: number, reused: number, refreshed: number, aliasResolved: number, aliasCleanedUp: number, orphans: number, skipped: number, failed: number, total: number}>}
 */
export async function bootstrapSupportEmoji(client, { mutationDelayMs } = {}) {
  return bootstrapEmojiFolder(client, {
    namespace: 'support-emoji',
    iconsDir: SUPPORT_ICONS_DIR,
    emojiMap: SUPPORT_ICON_EMOJI_MAP,
    resolveDisplayKey: (fileBase) => (SUPPORT_ICON_KEYS.has(fileBase) ? fileBase : null),
    mutationDelayMs,
  });
}

/**
 * Bootstrap the icons of the boards and the help: mirrors
 * `assets/help-icons/` -> HELP_ICON_EMOJI_MAP keyed by file base name.
 *
 * @param {import('discord.js').Client} client
 * @param {{mutationDelayMs?: number}} [options] - pause between uploads
 * @returns {ReturnType<typeof bootstrapEmojiFolder>}
 */
export async function bootstrapHelpEmoji(client, { mutationDelayMs } = {}) {
  return bootstrapEmojiFolder(client, {
    namespace: 'help-emoji',
    iconsDir: HELP_ICONS_DIR,
    emojiMap: HELP_ICON_EMOJI_MAP,
    resolveDisplayKey: (fileBase) => (HELP_ICON_FILE.test(fileBase) ? fileBase : null),
    mutationDelayMs,
  });
}

export function getEmojiAssetDirs() {
  return { classIconsDir: CLASS_ICONS_DIR, supportIconsDir: SUPPORT_ICONS_DIR, helpIconsDir: HELP_ICONS_DIR };
}
