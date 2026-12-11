/**
 * helpers.js
 * Pure helpers shared across the /la-list * command handlers. None of these
 * functions close over the Discord client, so they live outside the
 * createListHandlers factory.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';

import config from '../../config.js';
import Blacklist from '../../models/Blacklist.js';
import Whitelist from '../../models/Whitelist.js';
import Watchlist from '../../models/Watchlist.js';
import { buildAlertEmbed, AlertSeverity, NoticeKind } from '../../utils/alertEmbed.js';
import { COLORS, ICONS, dateWithRelativeTime, padInlineRow } from '../../utils/ui.js';
import { codeSpanText, escapeEmbedText, escapeLinkBrackets, isSafeLogsUrl } from '../../utils/discordText.js';
import { normalizeNameKey } from '../../utils/names.js';
import { t, tPick } from '../../services/i18n/index.js';
import {
  buffColumnWidths,
  buffTableHeader,
  buffTableRow,
} from '../../services/whitelist-sup-auto/buffTable.js';
import { DEFAULT_REJECTION_COOLDOWN_MS } from '../../services/whitelist-sup-auto/store.js';
import { formatLinkedCharacter, formatRosterStatBadges, renderTrackedAltsField } from './trackedAltsRender.js';
import { buildBroadcastEvidenceButton } from './evidence/broadcastButton.js';
import { buildNoteCountLine } from './notes/entryNotes.js';
import {
  attachListEntryEvidenceImage,
  buildListEntryInlineFields,
  buildListEntryReasonField,
  buildListEntryRostersField,
  formatListScopeTag,
} from './entryCardFields.js';

const OFFICER_APPROVER_IDS = config.officerApproverIds;
const SENIOR_APPROVER_IDS = config.seniorApproverIds;
const MEMBER_APPROVER_IDS = config.memberApproverIds;

const LIST_CONTEXTS = Object.freeze({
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
  if (listType !== 'black' && listType !== 'white' && listType !== 'watch') return null;
  const id = raw.slice(idx + 1).trim();
  if (!LIST_ENTRY_ID_RE.test(id)) return null;
  return { listType, id };
}

/**
 * Build a standardized embed for trusted user block messages.
 * Wraps the shared buildAlertEmbed with severity:'trusted' so trusted
 * blocks have consistent styling with the rest of the bot's alerts.
 * @param {string} name - the blocked character
 * @param {string} reason - why the Trusted entry exists
 * @param {object} [options]
 * @param {string} [options.via] - the trusted roster name that caused the block
 * @param {string} [options.lang='en'] - card language
 * @param {object|null} [options.record] - the blocked character's roster
 *   record or snapshot, for its class icon
 * @returns {import('discord.js').EmbedBuilder} the block card
 */
export function buildTrustedBlockEmbed(name, reason, { via, lang = 'en', record = null } = {}) {
  const description = t(`dialogue.trustedBlock.${via ? 'via' : 'direct'}`, lang, { name, via });

  return buildAlertEmbed({
    severity: AlertSeverity.TRUSTED,
    title: t('dialogue.trustedBlock.title', lang),
    description,
    fields: [
      { name: `👤 ${t('dialogue.trustedBlock.name', lang)}`, value: formatLinkedCharacter(name, record, { bold: false }), inline: true },
      // Reason is prose, so it takes a full row instead of a third of the card.
      { name: `📝 ${t('dialogue.trustedBlock.reason', lang)}`, value: reason || t('dialogue.broadcast.notAvailable', lang), inline: false },
    ],
  });
}

/**
 * Compare a list entry with its state before an edit, in the shapes the
 * entry card builders take: `previous` holds only the inline values that
 * changed, and `previousReason` is set only when the reason changed.
 * @param {object} options
 * @param {object} options.entry - the entry after the edit
 * @param {object} options.previousEntry - the entry before the edit
 * @param {string} options.type - list type after the edit
 * @param {string} [options.previousType] - list type before the edit
 * @param {boolean} [options.isMove] - the edit moved the entry to another
 *   list; defaults to comparing the two types
 * @param {string} options.lang - locale
 * @returns {{
 *   changed: {reason: boolean, list: boolean, raid: boolean, scope: boolean},
 *   previous: object,
 *   previousReason: (string|undefined),
 * }}
 */
export function describeListEntryEdit({
  entry,
  previousEntry,
  type,
  previousType = type,
  isMove = previousType !== type,
  lang,
}) {
  const scope = entry.scope || 'global';
  const changed = {
    reason: (entry.reason || '') !== (previousEntry.reason || ''),
    list: isMove,
    raid: (entry.raid || '') !== (previousEntry.raid || ''),
    // A move into blacklist sets a scope for the first time; plan.js does
    // not count that as a scope change, and neither do the cards.
    scope: !isMove && type === 'black' && scope !== (previousEntry.scope || 'global'),
  };

  const previous = {};
  if (changed.list) {
    previous.list = {
      icon: getListContext(previousType).icon,
      labelCap: t(`dialogue.broadcast.list.${previousType}`, lang),
    };
  }
  if (changed.raid) previous.raid = previousEntry.raid || '';
  if (changed.scope) previous.scope = previousEntry.scope || 'global';

  return {
    changed,
    previous,
    previousReason: changed.reason ? previousEntry.reason || '' : undefined,
  };
}

/**
 * The tail an edit hero or headline appends: the fields that changed, then
 * the number of alts added. Logs and evidence have no field on the cards,
 * so this is the only place that names them.
 * @param {object} options
 * @param {object} options.changed - from describeListEntryEdit
 * @param {boolean} [options.logsChanged=false] - the edit replaced the logs link
 * @param {boolean} [options.evidenceChanged=false] - the edit replaced the image
 * @param {number} [options.addedAltCount=0] - alts the edit added
 * @param {string} options.lang - locale
 * @returns {string} '' when the edit changed nothing named here
 */
export function formatListEditSummary({
  changed,
  logsChanged = false,
  evidenceChanged = false,
  addedAltCount = 0,
  lang,
}) {
  const changedLabels = [
    changed.reason && t('dialogue.listAdd.success.fields.reason', lang),
    changed.list && t('dialogue.listAdd.success.fields.list', lang),
    changed.raid && t('dialogue.listAdd.success.fields.raid', lang),
    changed.scope && t('dialogue.listAdd.success.fields.scope', lang),
    logsChanged && t('dialogue.listEdit.success.summaryFields.logs', lang),
    evidenceChanged && t('dialogue.listEdit.success.summaryFields.evidence', lang),
  ].filter(Boolean).map((label) => `**${label}**`);
  return [
    changedLabels.length > 0
      ? t('dialogue.listEdit.success.summaryChanged', lang, { fields: changedLabels.join(', ') })
      : '',
    addedAltCount > 0
      ? t('dialogue.listEdit.success.summaryAlts', lang, {
        count: addedAltCount,
        altWord: t(`dialogue.broadcast.${addedAltCount === 1 ? 'altOne' : 'altMany'}`, lang),
      })
      : '',
  ].join('');
}

/**
 * Build the main /la-list edit success card on the /la-list add card's
 * layout: the list icon and character name in the title, a hero line with
 * the editor and what changed, the add card's field run with replaced
 * values marked in place, the roster list with new alts marked, and an
 * editor footer. Replaced evidence is rendered by buildListEditSuccessEmbeds
 * as a before/after pair.
 * @param {object} entry - the entry after the edit
 * @param {object} options
 * @param {string} options.type - list type after the edit
 * @param {string} [options.previousType] - list type before the edit
 * @param {object} [options.previousEntry] - the entry before the edit
 * @param {boolean} [options.isMove=false] - the edit moved the entry to another list
 * @param {boolean} [options.logsChanged=false] - the edit replaced the logs link
 * @param {boolean} [options.evidenceChanged=false] - the edit replaced the image
 * @param {string[]} [options.addedAlts=[]] - alts the edit added
 * @param {string} options.editorName - display name of the member who edited
 * @param {Map<string, object>} [options.statMap] - roster snapshots by name key
 * @param {string} [options.freshDisplayUrl] - current evidence image, when it did not change
 * @param {string} [options.lang='en'] - locale
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildListEditSuccessEmbed(entry, options = {}) {
  const {
    type,
    previousType = type,
    previousEntry = entry,
    isMove = false,
    logsChanged = false,
    evidenceChanged = false,
    addedAlts = [],
    editorName,
    statMap = new Map(),
    freshDisplayUrl,
    lang = 'en',
  } = options;
  const { color, icon } = getListContext(type);
  const labelCap = t(`dialogue.broadcast.list.${type}`, lang);
  const scope = entry.scope || 'global';
  const { changed, previous, previousReason } = describeListEntryEdit({
    entry, previousEntry, type, previousType, isMove, lang,
  });

  const fields = buildListEntryInlineFields({
    type, raid: entry.raid, scope, entry, statMap, icon, labelCap, lang, previous,
  });
  fields.push(buildListEntryReasonField({ reason: entry.reason, previousReason, noteLine: buildNoteCountLine(entry, lang), lang }));
  const rostersField = buildListEntryRostersField({
    names: entry.allCharacters,
    primaryName: entry.name,
    statMap,
    lang,
    newNames: addedAlts,
  });
  if (rostersField) fields.push(rostersField);

  const summary = formatListEditSummary({
    changed, logsChanged, evidenceChanged, addedAltCount: addedAlts.length, lang,
  });

  const embed = buildAlertEmbed({
    severity: AlertSeverity.SUCCESS,
    titleIcon: icon,
    color,
    title: t(`dialogue.listEdit.success.${isMove ? 'titleMoved' : 'titleEdited'}`, lang, {
      list: labelCap,
      name: entry.name,
    }),
    description: t('dialogue.listEdit.success.hero', lang, {
      user: editorName,
      name: formatLinkedCharacter(entry.name, statMap.get(normalizeNameKey(entry.name))),
      list: labelCap,
      scope: formatListScopeTag(type, scope, lang),
      summary,
    }),
    fields,
    footer: `${ICONS.shield} ${t('dialogue.listEdit.success.footer', lang, { user: editorName })}`,
  });

  attachListEntryEvidenceImage(embed, freshDisplayUrl, lang);

  return embed;
}

/** Render changed evidence in order, with one Evidence heading for the pair. */
export function buildListEditSuccessEmbeds(entry, options = {}) {
  const {
    evidenceChanged = false,
    previousDisplayUrl = '',
    hadPreviousEvidence = false,
    freshDisplayUrl = '',
    lang = 'en',
  } = options;
  const main = buildListEditSuccessEmbed(entry, {
    ...options,
    freshDisplayUrl: evidenceChanged ? '' : freshDisplayUrl,
  });
  if (!evidenceChanged) return [main];

  const beforeLabel = t('dialogue.listEdit.evidence.before', lang);
  const unavailable = t('dialogue.listEdit.evidence.unavailable', lang);
  const beforeValue = previousDisplayUrl
    ? `**${beforeLabel}**`
    : `**${beforeLabel}:** ${hadPreviousEvidence ? unavailable : t('dialogue.listEdit.evidence.none', lang)}`;
  main.addFields({ name: t('listView.evidence.attached', lang), value: beforeValue, inline: false });
  if (previousDisplayUrl) main.setImage(previousDisplayUrl);

  const after = buildAlertEmbed({
    severity: AlertSeverity.SUCCESS,
    titleIcon: '',
    color: getListContext(options.type).color,
    title: t('dialogue.listEdit.evidence.after', lang),
    description: freshDisplayUrl
      ? t('dialogue.listEdit.evidence.download', lang, { url: freshDisplayUrl })
      : unavailable,
    timestamp: false,
  });
  if (freshDisplayUrl) after.setImage(freshDisplayUrl);
  return [main, after];
}

const REJECTION_COOLDOWN_DAYS = Math.round(DEFAULT_REJECTION_COOLDOWN_MS / (24 * 60 * 60 * 1000));

/**
 * Whether a request was raised by the support auto-whitelist (Artist reading
 * a log) rather than by a member.
 * @param {object} payload - the pending request
 * @returns {boolean}
 */
export function isAutoWhitelistRequest(payload) {
  return String(payload?.source || '').startsWith('auto-whitelist-');
}

// A stable number from the request id, so every approver and every redraw of
// one proposal shows the same Artist line.
function seedOf(text) {
  let hash = 0;
  for (const char of String(text || '')) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash;
}

const tenthsText = (tenths) => (Math.trunc(Number(tenths) || 0) / 10).toFixed(1);

function reasonField({ payload, lang }, labelKey = 'dialogue.approval.fields.reason') {
  return {
    name: `📝 ${t(labelKey, lang)}`,
    value: escapeLinkBrackets(payload.reason || t('dialogue.broadcast.notAvailable', lang)).slice(0, 1024),
    inline: false,
  };
}

/**
 * Build the per-gate buff table field for a support auto-whitelist proposal
 * or its Notify broadcast, sorted G1 first. Returns null when no gate rows
 * are present so callers can fall back to the stored reason string.
 * @param {Array<object>|null|undefined} autoGates - stored gate buff averages
 * @param {string} [lang='en'] - locale for the field title
 * @returns {{name: string, value: string, inline: boolean}|null}
 */
export function buildAutoGatesBuffField(autoGates, lang = 'en') {
  const gates = Array.isArray(autoGates)
    ? [...autoGates].sort((a, b) => String(a.gate).localeCompare(String(b.gate)))
    : [];
  if (gates.length === 0) return null;
  const rows = gates.map((gate) => ({
    brand: tenthsText(gate.brandTenths),
    buffAtk: tenthsText(gate.buffAtkTenths),
    identity: tenthsText(gate.identityTenths),
    ...(gate.identityZ2Tenths == null ? {} : { identityZ2: tenthsText(gate.identityZ2Tenths) }),
  }));
  const keys = ['brand', 'buffAtk', 'identity', ...(rows.some((row) => row.identityZ2) ? ['identityZ2'] : [])];
  const widths = buffColumnWidths(rows, keys);
  const lines = gates.map((gate, index) => buffTableRow(
    `\`${codeSpanText(gate.gate)}\``,
    rows[index],
    keys.filter((key) => rows[index][key] !== undefined),
    widths,
  ));
  return {
    name: `📊 ${t('dialogue.approval.artist.fields.buffs', lang)}`,
    value: [buffTableHeader(keys, widths), ...lines].join('\n'),
    inline: false,
  };
}

// An auto-whitelist proposal's buff table: one row per gate, G1 first, under
// the same header icons as the /la-whitelist-sup-auto panel. The reason that
// Approve would save sits right below it: the short default, or the
// approver's note once edited. Proposals saved before the gates were stored
// fall back to their reason text.
function autoGatesFields(context) {
  const buffField = buildAutoGatesBuffField(context.payload?.autoGates, context.lang);
  if (!buffField) return [reasonField(context)];
  return context.payload?.reasonEdited
    ? [buffField, reasonField(context, 'dialogue.approval.artist.fields.note')]
    : [buffField, reasonField(context)];
}

// Artist as the requester, with clickable links for every gate log when present.
function artistRequesterValue({ payload, lang }) {
  if (payload.source !== 'auto-whitelist-public') return t('dialogue.approval.artist.requester.local', lang);
  const gateLinks = Array.isArray(payload.autoGates)
    ? [...payload.autoGates]
        .sort((a, b) => String(a.gate).localeCompare(String(b.gate)))
        .filter((gate) => isSafeLogsUrl(gate?.logsUrl))
    : [];
  const distinctUrls = new Set(gateLinks.map((gate) => gate.logsUrl));
  if (distinctUrls.size >= 2) {
    const links = gateLinks
      .map((gate) => `[${escapeLinkBrackets(gate.gate)}](${gate.logsUrl})`)
      .join(' · ');
    return t('dialogue.approval.artist.requester.publicGates', lang, { links });
  }
  const singleUrl = gateLinks[0]?.logsUrl || payload.logsUrl;
  return isSafeLogsUrl(singleUrl)
    ? t('dialogue.approval.artist.requester.public', lang, { url: singleUrl })
    : t('dialogue.approval.artist.requester.publicNoLink', lang);
}

const approverTitle = ({ isEdit, listIcon, payload, lang }) => t(`dialogue.approval.${isEdit ? 'titleEdit' : 'titleAdd'}`, lang, {
  icon: listIcon,
  name: escapeLinkBrackets(payload.name),
});

// Title, hero, footer and the request fields of an approval card: the
// approvers' DM for a member's request, the requester's own copy of it, and
// the approvers' DM for a proposal Artist raised from a log.
const APPROVAL_CARD_VIEWS = Object.freeze({
  approver: {
    title: approverTitle,
    hero: ({ isEdit, guild, payload, snapshot, listLabel, lang }) => t(`dialogue.approval.${isEdit ? 'heroEdit' : 'heroAdd'}`, lang, {
      guild: escapeEmbedText(guild?.name || payload.requestedByDisplayName || 'Auto-whitelist'),
      name: formatLinkedCharacter(payload.name, snapshot),
      list: listLabel,
    }),
    footer: (lang) => `${ICONS.shield} ${t('dialogue.approval.footer', lang)}`,
    color: (listColor) => listColor,
    reasonFields: (context) => [reasonField(context)],
    requester: ({ payload }) => formatRequesterValue(payload.requestedByDisplayName, payload.requestedByUserId),
    showsRequestId: true,
  },
  requester: {
    title: ({ payload, listLabel, lang }) => t('dialogue.approval.requester.title', lang, {
      list: listLabel,
      name: escapeLinkBrackets(payload.name),
    }),
    hero: ({ payload, snapshot, listLabel, lang }) => t('dialogue.approval.requester.hero', lang, {
      name: formatLinkedCharacter(payload.name, snapshot),
      list: listLabel,
    }),
    footer: (lang) => t('dialogue.approval.requester.footer', lang),
    // Blurple marks a request still waiting, whatever list it targets.
    color: () => COLORS.info,
    reasonFields: (context) => [reasonField(context)],
    requester: null,
    showsRequestId: true,
  },
  // No member asked and nobody waits in a channel, so the card names Artist
  // and the log instead of a requester mention and a request id.
  artist: {
    title: approverTitle,
    hero: ({ payload, snapshot, listLabel, lang }) => tPick('dialogue.approval.artist.hero', lang, {
      name: formatLinkedCharacter(payload.name, snapshot),
      raid: escapeEmbedText(payload.raid || ''),
      list: listLabel,
    }, { index: seedOf(payload.requestId) }),
    footer: (lang) => `${ICONS.shield} ${t('dialogue.approval.artist.footer', lang, { days: REJECTION_COOLDOWN_DAYS })}`,
    color: (listColor) => listColor,
    reasonFields: autoGatesFields,
    requester: artistRequesterValue,
    showsRequestId: false,
  },
});

/**
 * Item level, CP and Server from the character's roster snapshot, the second
 * inline row of an approval card. Values the snapshot lacks are left out, and
 * no snapshot means no row.
 * @param {object|null} snapshot - the RosterSnapshot the card already loads
 * @param {string} lang - language of the card
 * @returns {Array<object>} inline embed fields
 */
function approvalStatFields(snapshot, lang) {
  const { itemLevel, combatPower } = formatRosterStatBadges(snapshot);
  const world = String(snapshot?.world || '').trim();
  return [
    itemLevel && { name: `📊 ${t('dialogue.broadcast.fields.itemLevel', lang)}`, value: itemLevel, inline: true },
    combatPower && { name: `⚔️ ${t('dialogue.broadcast.fields.combatPower', lang)}`, value: combatPower, inline: true },
    world && { name: `🌍 ${t('dialogue.approval.fields.server', lang)}`, value: `\`${codeSpanText(world)}\``, inline: true },
  ].filter(Boolean);
}

const approvalViewOf = (payload, forRequester) => {
  if (forRequester) return APPROVAL_CARD_VIEWS.requester;
  return isAutoWhitelistRequest(payload) ? APPROVAL_CARD_VIEWS.artist : APPROVAL_CARD_VIEWS.approver;
};

/**
 * Approval-DM card sent to senior + officer approvers when a non-bypass
 * member submits a /la-list add (or /la-list edit). Approvers review
 * many of these per day; the layout is optimised for fast scan:
 *
 *   - Title bar: shield icon + action verb + entry name
 *   - Hero line: who/where/which list (the Scope field carries the scope)
 *   - Inline meta (3-up): Type · Raid · Scope, then Item level · CP ·
 *     Server from the roster snapshot when one exists
 *   - Reason: full-width field, capped at 1024
 *   - Tracked alts: linked roster names so the approver can verify
 *     the request maps to the right account in one click
 *   - Requested by: full-width with mention so approvers can ping back
 *   - Request ID: full-width footer bar (also feeds the Approve button
 *     dispatch path so it must remain in the embed for audit trail)
 *
 * The list-type icon (⛔/✅/⚠️) is preferred over the generic shield
 * because approvers triage at a glance: a red ⛔ DM lands differently
 * from a green ✅ one even before they read the title.
 *
 * With `options.forRequester`, the same request renders as the requester's
 * own copy: a "sent for approval" title, hero and footer, and no
 * Requested by field.
 *
 * A support auto-whitelist proposal (`payload.source` `auto-whitelist-*`)
 * renders as Artist's card: an Artist line as the hero, a buff table with one
 * row per gate as the reason, Artist and the source log as the requester,
 * and no Request ID, since no member waits on it.
 * @param {{name: string}} guild - the origin guild, named in the approver hero line
 * @param {object} payload - the pending add or edit request
 * @param {object} [options]
 * @param {boolean} [options.forRequester=false] - render the requester's copy
 * @param {string} [options.lang='en'] - language of the card
 * @param {string} [options.title] - replaces the title of the chosen view
 * @param {object|null} [options.snapshot] - the character's roster snapshot,
 *   for the class icon in front of its name
 * @returns {import('discord.js').EmbedBuilder} the approval card
 */
export function buildListAddApprovalEmbed(guild, payload, options = {}) {
  const view = approvalViewOf(payload, options.forRequester);
  const lang = options.lang || 'en';
  const isEdit = payload.action === 'edit';

  const listContext = LIST_CONTEXTS[payload.type] || {
    icon: ICONS.shield,
    label: 'list',
    color: COLORS.info,
  };
  const { icon: listIcon, color: listColor } = listContext;
  const listLabel = t(`dialogue.broadcast.list.${payload.type}`, lang);
  const snapshot = options.snapshot || null;
  const context = { guild, payload, snapshot, isEdit, listIcon, listLabel, lang };

  const title = options.title || view.title(context);
  const editedByLine = !options.forRequester && payload.editedByDisplayName
    ? `\n-# ✏️ ${t('dialogue.approval.editedBy', lang, { name: escapeEmbedText(payload.editedByDisplayName) })}`
    : '';
  const heroLine = `${view.hero(context)}${editedByLine}`;

  // The Scope field carries the scope, so the hero line does not repeat it.
  const fields = [
    ...padInlineRow([
      { name: `📒 ${t('dialogue.approval.fields.list', lang)}`, value: `${listIcon} ${listLabel}`, inline: true },
      { name: `🗡️ ${t('dialogue.approval.fields.raid', lang)}`, value: payload.raid ? `\`${codeSpanText(payload.raid)}\`` : t('dialogue.broadcast.notAvailable', lang), inline: true },
      { name: `🌐 ${t('dialogue.approval.fields.scope', lang)}`, value: t(`dialogue.approval.scopeTag.${payload.scope === 'server' ? 'local' : 'global'}`, lang), inline: true },
      ...approvalStatFields(snapshot, lang),
    ]),
    ...view.reasonFields(context),
  ];

  // Tracked alts give the approver "is this the right person?" context
  // without forcing them to run /la-roster manually. Routed through the
  // shared renderer so this card stays visually identical to the broadcast
  // / la-list view evidence detail (numbering, link, overflow tail).
  // No statMap supplied · the approval-DM doesn't run a snapshot lookup,
  // so rows degrade to plain `[name](link)` rather than class+ilvl+CP.
  const altsField = renderTrackedAltsField({
    names: [...(payload.allCharacters || []), ...(payload.additionalNames || [])],
    primaryName: payload.name,
    label: `🧬 ${t('dialogue.approval.fields.trackedAlts', lang)}`,
    overflowTemplate: t('dialogue.broadcast.more', lang),
  });
  fields.push(...[
    altsField,
    view.requester
      ? {
          name: `👤 ${t('dialogue.approval.fields.requestedBy', lang)}`,
          value: view.requester(context),
          inline: false,
        }
      : null,
    // Request ID stays below the business context and uses code formatting to
    // remain visually distinct and support server-side row lookup.
    view.showsRequestId
      ? {
          name: `🆔 ${t('dialogue.approval.fields.requestId', lang)}`,
          value: `\`${payload.requestId}\``,
          inline: false,
        }
      : null,
  ].filter(Boolean));

  // No titleIcon override: the list icon (⛔/✅/⚠️) already provides the title
  // cue. A second shield prefix would duplicate it; the footer carries the
  // shield instead.
  const embed = buildAlertEmbed({
    severity: AlertSeverity.INFO,
    titleIcon: '',
    color: view.color(listColor),
    title,
    description: heroLine,
    fields,
    footer: view.footer(lang),
  });

  if (payload.imageUrl) {
    // Heading for the embedded image, as on every other card that shows
    // one inline rather than behind a button.
    embed.addFields({
      name: t('listView.evidence.attached', lang),
      value: t('listView.evidence.caption', lang, { url: payload.imageUrl }),
      inline: false,
    });
    embed.setImage(payload.imageUrl);
  }

  return embed;
}

const DECIDED_APPROVAL_STYLES = Object.freeze({
  approved: { icon: '✅', color: COLORS.success, resultLabel: 'Approved' },
  editApproved: { icon: '✅', color: COLORS.success, resultLabel: 'Approved' },
  noted: { icon: '📝', color: COLORS.success, resultLabel: 'Added to History' },
  returned: { icon: '⚠️', color: COLORS.warning, resultLabel: 'Processed' },
  rejected: { icon: '✖️', color: COLORS.greyDark, resultLabel: 'Rejected' },
  kept: { icon: '✖️', color: COLORS.greyDark, resultLabel: 'Kept Existing' },
});

/**
 * Rebuild an approval DM card once it is decided, so the approver keeps a
 * record of what they decided: every field of the request stays, the
 * title and colour show the outcome, and a Decision field names who
 * decided and when. The inline evidence image and its heading go because
 * its link came from the pending request, which deciding deletes; the
 * archive button of buildDecidedApprovalPayload opens it instead.
 * @param {object} options
 * @param {import('discord.js').Client} options.client - resolves the
 *   origin guild's name for the hero line
 * @param {object} options.payload - the decided request
 * @param {keyof typeof DECIDED_APPROVAL_STYLES} options.outcome - what happened
 * @param {string} options.approver - tag of the approver who decided
 * @param {string} [options.result=''] - why the executor refused, for 'returned'
 * @param {object|null} [options.snapshot] - the character's roster snapshot,
 *   for the class icon in front of its name
 * @param {string} options.lang - the approver's language
 * @returns {import('discord.js').EmbedBuilder} the decided card
 */
function buildDecidedApprovalEmbed({ client, payload, outcome, approver, result = '', snapshot = null, lang }) {
  const { icon, color } = DECIDED_APPROVAL_STYLES[outcome];
  const guild = client.guilds.cache.get(payload.guildId)
    ?? { name: payload.guildId || payload.requestedByDisplayName || 'Auto-whitelist' };
  const title = t('dialogue.approval.decided.title', lang, {
    title: t(`dialogue.approval.${payload.action === 'edit' ? 'titleEdit' : 'titleAdd'}`, lang, { icon, name: escapeLinkBrackets(payload.name) }),
    outcome: t(`dialogue.approval.decided.outcomes.${outcome}`, lang),
  });
  const embed = buildListAddApprovalEmbed(guild, payload, { lang, title, snapshot });
  const evidenceHeading = t('listView.evidence.attached', lang);
  return embed
    .setColor(color)
    .setImage(null)
    .setFields(
      ...embed.data.fields.filter((field) => field.name !== evidenceHeading),
      {
        name: `${ICONS.shield} ${t('dialogue.approval.decided.field', lang)}`,
        value: t(`dialogue.approval.decided.lines.${outcome}`, lang, {
          user: approver,
          time: dateWithRelativeTime(Date.now(), { withTime: true }),
          result,
        }),
        inline: false,
      },
    )
    .setFooter({ text: t(`dialogue.approval.${isAutoWhitelistRequest(payload) ? 'artist.decidedFooter' : 'decided.footer'}`, lang) });
}

/**
 * The whole decided approval DM: the decided card, a disabled button
 * naming the outcome and, when the request carried evidence, a button that
 * opens it from the archive without the deleted pending request.
 * @param {object} options - as buildDecidedApprovalEmbed takes them
 * @returns {{content: null, embeds: object[], components: object[]}}
 */
export function buildDecidedApprovalPayload(options) {
  const { payload, outcome, lang } = options;
  const row = buildApprovalResultRow(DECIDED_APPROVAL_STYLES[outcome].resultLabel, lang);
  const evidenceButton = buildBroadcastEvidenceButton(payload, { lang });
  if (evidenceButton) row.addComponents(evidenceButton);
  return { content: null, embeds: [buildDecidedApprovalEmbed(options)], components: [row] };
}

/**
 * Build approval-DM recipients while preserving the configured senior order.
 * At most one random officer is appended. Overlapping roles never receive
 * duplicate DMs, and senior-only approvals use the same ordered recipient list.
 * @returns {string[]} unique Discord user IDs
 */
export function getApproverRecipientIds() {
  const recipientIds = getSeniorApproverIds();

  if (OFFICER_APPROVER_IDS.length > 0) {
    const randomOfficerId = OFFICER_APPROVER_IDS[Math.floor(Math.random() * OFFICER_APPROVER_IDS.length)];
    if (!recipientIds.includes(randomOfficerId)) {
      recipientIds.push(randomOfficerId);
    }
  }

  return recipientIds;
}

export function isRequesterAutoApprover(userId) {
  return Boolean(userId) && [
    SENIOR_APPROVER_IDS,
    OFFICER_APPROVER_IDS,
    MEMBER_APPROVER_IDS,
  ].some((ids) => ids.includes(userId));
}

/**
 * Whether a requester may change an existing entry without approval. Besides
 * an auto-approver, only the member who added a server-scoped entry may change
 * it, from that same server. This follows the owner check of /la-list edit,
 * since a note replaces the entry's evidence and merges roster names into it,
 * but unlike edit an owner's global entry also needs approval. An unscoped
 * (whitelist, watchlist or legacy), other-server or other member's entry
 * needs approval too.
 * @param {object} payload - list mutation payload (requestedByUserId, guildId)
 * @param {object} entry - the stored entry the mutation would change
 * @param {Function} [isRequesterAutoApproverFn]
 * @returns {boolean}
 */
export function canChangeEntryWithoutApproval(payload, entry, isRequesterAutoApproverFn = isRequesterAutoApprover) {
  if (isRequesterAutoApproverFn(payload.requestedByUserId)) return true;
  return entry?.scope === 'server'
    && Boolean(payload.guildId) && entry.guildId === payload.guildId
    && Boolean(payload.requestedByUserId) && entry.addedByUserId === payload.requestedByUserId;
}

export { isOfficerOrSenior } from '../../utils/approverRoles.js';

/**
 * Build the guard notice for an action only officers and seniors may take,
 * with a field naming who can.
 * @param {string} copyKey - locale key holding the title, description and tip
 * @param {string} lang - reply language
 * @param {object} [values] - placeholder values for the copy
 * @returns {object} buildAlertEmbed options
 */
export function buildOfficerOnlyAlert(copyKey, lang, values = {}) {
  return {
    kind: NoticeKind.GUARD,
    ...t(copyKey, lang, values),
    fields: [{ name: t('dialogue.common.fields.whoCanUse', lang), value: t('dialogue.common.officerRoles', lang), inline: true }],
  };
}

/**
 * Senior-only recipient list for /la-list multiadd bulk approval DMs.
 * Unlike getApproverRecipientIds (which mixes in a random officer), this
 * returns exclusively SENIOR_APPROVER_IDS - bulk batches are a high-impact
 * operation that should always be reviewed by a Senior.
 */
export function getSeniorApproverIds() {
  const seen = new Set();
  const out = [];
  for (const id of SENIOR_APPROVER_IDS) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function localizeApprovalResultLabel(actionLabel, lang) {
  const keyByLabel = {
    Approved: 'common.actions.approved',
    Rejected: 'common.actions.rejected',
    Processed: 'common.actions.processed',
    Failed: 'common.actions.failed',
    Blocked: 'common.actions.blocked',
    'Kept Existing': 'common.actions.keptExisting',
    'Added to History': 'common.actions.addedToHistory',
  };
  const key = keyByLabel[actionLabel];
  return key ? t(key, lang) : actionLabel;
}

export function buildApprovalResultRow(actionLabel, lang = 'en') {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('listadd_approved_done')
      .setLabel(localizeApprovalResultLabel(actionLabel, lang))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true)
  );
}

/** Keep the chosen action reachable after a restart or transient failure. */
export function buildApprovalRetryRow(action, requestId, lang = 'en') {
  return new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId(`${action}:${requestId}`)
    .setLabel(t('dialogue.approval.flow.retry', lang))
    .setStyle(ButtonStyle.Secondary));
}
