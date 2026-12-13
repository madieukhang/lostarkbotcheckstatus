/**
 * listContext.js
 * The three lists (black, white, watch) with their model, label, color and
 * icon, plus the list-entry ref parser and the requester value shared by list
 * cards. helpers.js re-exports the public names.
 */

import Blacklist from '../../models/Blacklist.js';
import Whitelist from '../../models/Whitelist.js';
import Watchlist from '../../models/Watchlist.js';
import { COLORS } from '../../utils/ui.js';
import { escapeEmbedText } from '../../utils/discordText.js';

export const LIST_CONTEXTS = Object.freeze({
  black: { model: Blacklist, label: 'blacklist', color: COLORS.danger, icon: '⛔' },
  white: { model: Whitelist, label: 'whitelist', color: COLORS.success, icon: '✅' },
  watch: { model: Watchlist, label: 'watchlist', color: COLORS.warning, icon: '⚠️' },
});

export function getListContext(type) {
  return LIST_CONTEXTS[type] || LIST_CONTEXTS.white;
}

// The list types, in the order lists are searched and shown.
export const LIST_TYPES = Object.freeze(Object.keys(LIST_CONTEXTS));

/**
 * Whether a value names one of the lists. getListContext reads any other
 * value as the whitelist, so a write checks this first.
 * @param {string} type
 * @returns {boolean}
 */
export function isListType(type) {
  return Object.hasOwn(LIST_CONTEXTS, type);
}

/**
 * The "Requested by" value of an approval card: the name the member chose,
 * shown as text so it cannot carry a link, then their mention.
 * @param {string} name - display name or tag
 * @param {string} userId - Discord user id of the requester
 * @param {string} [fallback=''] - shown when there is no name
 * @returns {string} field value
 */
const DISCORD_SNOWFLAKE_RE = /^\d{15,22}$/;

export function formatRequesterValue(name, userId, fallback = '') {
  const label = escapeEmbedText(name || fallback);
  return DISCORD_SNOWFLAKE_RE.test(String(userId || ''))
    ? `${label} (<@${userId}>)`
    : label;
}

export function listTypeIcon(type) {
  return (isListType(type) ? LIST_CONTEXTS[type] : LIST_CONTEXTS.watch).icon;
}

/**
 * Tack the visual tokens onto a list-entry document so it can flow into
 * `buildEvidenceEmbed` (and any other renderer that reads `_icon` /
 * `_label` / `_color`). Returns a shallow clone so the caller's input doc
 * isn't mutated.
 */
export function decorateListEntry(entry, listType) {
  const ctx = getListContext(listType);
  return {
    ...entry,
    _listType: listType,
    _icon: ctx.icon,
    _label: ctx.label,
    _color: ctx.color,
  };
}

/**
 * Mongo ObjectId regex · used by every `<type>:<_id>` autocomplete /
 * select-menu value encoding the bot ships (/la-evidence picker,
 * /la-check evidence dropdown). Centralised so the shape can evolve
 * (length tweak, separator change) in one place instead of three.
 */
const LIST_ENTRY_ID_RE = /^[0-9a-fA-F]{24}$/;

/**
 * Parse the canonical `<listType>:<_id>` value encoding used by every
 * dropdown / autocomplete the bot ships for list entries. Returns
 * `{ listType, id }` on a valid match (listType in {black, white,
 * watch} and id passes the Mongo ObjectId shape) or `null` otherwise.
 * Callers that also accept free-typed names should fall through to
 * a name-based lookup when this returns null.
 */
export function parseListEntryRef(raw) {
  if (!raw) return null;
  const idx = raw.indexOf(':');
  if (idx <= 0 || idx >= raw.length - 1) return null;
  const listType = raw.slice(0, idx);
  // Own keys only: the reference can come from typed text such as 'constructor:...'.
  if (!Object.hasOwn(LIST_CONTEXTS, listType)) return null;
  const id = raw.slice(idx + 1).trim();
  if (!LIST_ENTRY_ID_RE.test(id)) return null;
  return { listType, id };
}
