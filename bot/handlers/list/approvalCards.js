/**
 * approvalCards.js
 * The list-add approval card, its decided form and the auto-whitelist buff
 * field, plus the disabled result row and the retry row under approval DMs.
 * helpers.js re-exports the public names.
 */

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { buildAlertEmbed, AlertSeverity } from '../../utils/alertEmbed.js';
import {
  COLORS,
  ICONS,
  dateWithRelativeTime,
  padInlineRow,
} from '../../utils/ui.js';
import {
  codeSpanText,
  escapeEmbedText,
  escapeLinkBrackets,
  isSafeLogsUrl,
} from '../../utils/discordText.js';
import { t, tPick } from '../../services/i18n/index.js';
import { buffColumnWidths, buffTableHeader, buffTableRow } from '../../services/whitelist-sup-auto/buffTable.js';
import { lowBuffKeys } from '../../services/whitelist-sup-auto/lowBuffs.js';
import { formatVnDayKey } from '../../models/WhitelistSupAutoNearMissBudget.js';
import {
  DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS,
  DEFAULT_REJECTION_COOLDOWN_MS,
} from '../../services/whitelist-sup-auto/store.js';
import { formatLinkedCharacter, formatRosterStatBadges, renderTrackedAltsField } from './trackedAltsRender.js';
import { buildBroadcastEvidenceButton } from './evidence/broadcastButton.js';
import { LIST_CONTEXTS, formatRequesterValue } from './listContext.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const REJECTION_COOLDOWN_DAYS = Math.round(DEFAULT_REJECTION_COOLDOWN_MS / DAY_MS);
const NEAR_MISS_COOLDOWN_DAYS = Math.round(DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS / DAY_MS);

/**
 * Whether a request was raised by the support auto-whitelist (Artist reading
 * a log) rather than by a member.
 * @param {object} payload - the pending request
 * @returns {boolean}
 */
export function isAutoWhitelistRequest(payload) {
  return String(payload?.source || '').startsWith('auto-whitelist-');
}

/**
 * Whether a request was raised by the support auto-blacklist.
 * @param {object} payload - the pending request
 * @returns {boolean}
 */
export function isAutoBlacklistRequest(payload) {
  return String(payload?.source || '').startsWith('auto-blacklist-');
}

/**
 * The kind of proposal a request is, which picks its card, its buttons and what
 * a decision writes. It follows the source, because an approver who picks
 * another list changes `type`.
 * @param {object} payload - the pending request
 * @returns {'pass'|'near'|'black'|''} '' for a member's request
 */
export function autoProposalKind(payload) {
  if (isAutoBlacklistRequest(payload)) return 'black';
  if (!isAutoWhitelistRequest(payload)) return '';
  return payload.autoProposalTier === 'near' ? 'near' : 'pass';
}

// A stable number from the request id, so every approver and every redraw of
// one proposal shows the same Artist line.
function seedOf(text) {
  let hash = 0;
  for (const char of String(text || '')) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash;
}

const tenthsText = (tenths) => (Math.trunc(Number(tenths) || 0) / 10).toFixed(1);

// Stored gate rows in reading order, G1 first.
const sortedGates = (autoGates) => (Array.isArray(autoGates)
  ? [...autoGates].sort((a, b) => String(a.gate).localeCompare(String(b.gate)))
  : []);

// Bard's Z1 and Z2 usually sit close together; a gate where Z2 trails Z1 by
// more than 10 points gets a line for the approver. It never changes a tier.
const Z2_GAP_WARNING_TENTHS = 100;

/**
 * The approver's warning field for Bard gates whose Z2 trails Z1 by more than
 * 10 points, or null when no gate does (every non-Bard row has no Z2).
 * @param {Array<object>|null|undefined} autoGates - stored gate buff averages
 * @param {string} lang - locale of the card
 * @returns {{name: string, value: string, inline: boolean}|null}
 */
function buildBardZ2WarningField(autoGates, lang) {
  const lines = sortedGates(autoGates)
    .filter((gate) => gate.identityZ2Tenths != null
      && Number(gate.identityTenths) - Number(gate.identityZ2Tenths) > Z2_GAP_WARNING_TENTHS)
    .map((gate) => t('dialogue.approval.artist.z2Warning.line', lang, {
      gate: `\`${codeSpanText(gate.gate)}\``,
      z1: tenthsText(gate.identityTenths),
      z2: tenthsText(gate.identityZ2Tenths),
      gap: tenthsText(Number(gate.identityTenths) - Number(gate.identityZ2Tenths)),
    }));
  if (lines.length === 0) return null;
  return {
    name: `⚠️ ${t('dialogue.approval.artist.z2Warning.name', lang)}`,
    value: [...lines, t('dialogue.approval.artist.z2Warning.tail', lang)].join('\n'),
    inline: false,
  };
}

function reasonField({ payload, lang }, labelKey = 'dialogue.approval.fields.reason') {
  return {
    name: `📝 ${t(labelKey, lang)}`,
    value: escapeLinkBrackets(payload.reason || t('dialogue.broadcast.notAvailable', lang)).slice(0, 1024),
    inline: false,
  };
}

// A row's buff values as `NN.N` text; Z2 only when the row measures it.
const tenthsRow = ({ brand, buffAtk, identity, identityZ2 }) => ({
  brand: tenthsText(brand),
  buffAtk: tenthsText(buffAtk),
  identity: tenthsText(identity),
  ...(identityZ2 == null ? {} : { identityZ2: tenthsText(identityZ2) }),
});
const gateTenthsOf = (gate) => ({
  brand: gate.brandTenths,
  buffAtk: gate.buffAtkTenths,
  identity: gate.identityTenths,
  identityZ2: gate.identityZ2Tenths,
});

// The near-miss table labels the thresholds a gate was measured against:
// 📏 for the class thresholds, 🔀 for the shared alt branch (the panel's alt
// icon). 🎯 stays the Brand column's icon.
const THRESHOLD_ROW_LABELS = Object.freeze({ primary: '📏', alt: '🔀' });

// One threshold row per branch any gate used, class thresholds first.
function thresholdRowsOf(gates, suffixOf) {
  const byBranch = new Map();
  for (const gate of gates) {
    const branch = gate.branch === 'alt' ? 'alt' : 'primary';
    if (gate.thresholdsTenths && !byBranch.has(branch)) byBranch.set(branch, gate.thresholdsTenths);
  }
  return Object.keys(THRESHOLD_ROW_LABELS)
    .filter((branch) => byBranch.has(branch))
    .map((branch) => ({
      label: THRESHOLD_ROW_LABELS[branch],
      values: tenthsRow(byBranch.get(branch)),
      suffix: suffixOf(branch),
    }));
}

// Parenthesized weighted shortfall appended to a near-miss gate row in the
// buff table; passing gates and legacy rows without shortfallHundredths stay bare.
function gateShortfallSuffix(gate, lang) {
  const hundredths = Number(gate?.shortfallHundredths);
  if (!Number.isFinite(hundredths) || hundredths <= 0) return '';
  return t('dialogue.approval.artist.near.gateShort', lang, {
    total: (hundredths / 100).toFixed(2),
  });
}

// The low buffs of a blacklist gate, by the same rule that raised the card.
function lowBuffsSuffix(gate, lang) {
  const buffs = lowBuffKeys(gate).map((key) => t(`dialogue.whitelistSupAuto.fields.${key}`, lang));
  return buffs.length ? t('dialogue.approval.artist.black.gateLow', lang, { buffs: buffs.join(', ') }) : '';
}

// What a table adds to its gate rows and to the threshold rows under them; a
// style without an entry shows the gate rows alone.
const BUFF_TABLE_STYLES = Object.freeze({
  near: {
    gateSuffix: gateShortfallSuffix,
    thresholdSuffix: (lang) => (branch) => t(`dialogue.approval.artist.near.thresholdLabels.${branch}`, lang),
  },
  black: {
    gateSuffix: lowBuffsSuffix,
    thresholdSuffix: (lang) => () => t('dialogue.approval.artist.black.thresholdLabel', lang),
  },
});

/**
 * Build the per-gate buff table field for a support auto-list proposal
 * or its Notify broadcast, sorted G1 first. Returns null when no gate rows
 * are present so callers can fall back to the stored reason string.
 * @param {Array<object>|null|undefined} autoGates - stored gate buff averages
 * @param {string} [lang='en'] - locale for the field title
 * @param {{ kind?: string }} [options] - the proposal kind: 'near' adds its
 *   threshold rows and the weighted shortfall of short gates, 'black' its bars
 *   and the names of the low buffs
 * @returns {{name: string, value: string, inline: boolean}|null}
 */
export function buildAutoGatesBuffField(autoGates, lang = 'en', { kind = '' } = {}) {
  const gates = sortedGates(autoGates);
  if (gates.length === 0) return null;
  const style = BUFF_TABLE_STYLES[kind];
  const rows = [
    ...gates.map((gate) => ({
      label: `\`${codeSpanText(gate.gate)}\``,
      values: tenthsRow(gateTenthsOf(gate)),
      suffix: style ? style.gateSuffix(gate, lang) : '',
    })),
    ...(style ? thresholdRowsOf(gates, style.thresholdSuffix(lang)) : []),
  ];
  const keys = ['brand', 'buffAtk', 'identity', ...(rows.some((row) => row.values.identityZ2) ? ['identityZ2'] : [])];
  const widths = buffColumnWidths(rows.map((row) => row.values), keys);
  const lines = rows.map(({ label, values, suffix }) => {
    const base = buffTableRow(
      label,
      values,
      keys.filter((key) => values[key] !== undefined),
      widths,
    );
    return suffix ? `${base} ${suffix}` : base;
  });
  return {
    name: `📊 ${t('dialogue.approval.artist.fields.buffs', lang)}`,
    value: [buffTableHeader(keys, widths), ...lines].join('\n'),
    inline: false,
  };
}

/**
 * The deaths of a blacklist proposal's support, for the gates whose log
 * recorded any, or null. A dead support buffs nobody, so the approver weighs it.
 * @param {Array<object>|null|undefined} autoGates - stored gate rows
 * @param {string} lang - locale of the card
 * @param {{ advice?: boolean }} [options] - whether to end with the advice for
 *   the approver, which a notice of a decision already made leaves out
 * @returns {{name: string, value: string, inline: boolean}|null}
 */
export function buildSupportDeathsField(autoGates, lang, { advice = true } = {}) {
  const lines = sortedGates(autoGates)
    .filter((gate) => gate.deaths > 0)
    .map((gate) => t('dialogue.approval.artist.black.deaths.line', lang, {
      gate: `\`${codeSpanText(gate.gate)}\``,
      count: gate.deaths,
    }));
  if (lines.length === 0) return null;
  return {
    name: `💀 ${t('dialogue.approval.artist.black.deaths.name', lang)}`,
    value: [...lines, ...(advice ? [t('dialogue.approval.artist.black.deaths.tail', lang)] : [])].join('\n'),
    inline: false,
  };
}

// An auto-list proposal's buff table: one row per gate, G1 first, under
// the same header icons as the /la-autolist panel. The reason that
// Approve would save sits right below it: the short default, or the
// approver's note once edited. Proposals saved before the gates were stored
// fall back to their reason text.
// The line under the table is advice on Z2 for a whitelist proposal, and the
// deaths for a blacklist one.
function autoGatesFields(context) {
  const gates = context.payload?.autoGates;
  const kind = autoProposalKind(context.payload);
  const buffField = buildAutoGatesBuffField(gates, context.lang, { kind });
  if (!buffField) return [reasonField(context)];
  return [
    buffField,
    kind === 'black'
      ? buildSupportDeathsField(gates, context.lang)
      : buildBardZ2WarningField(gates, context.lang),
    context.payload?.reasonEdited
      ? reasonField(context, 'dialogue.approval.artist.fields.note')
      : reasonField(context),
  ].filter(Boolean);
}

const EN_MONTH_ABBR = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

function formatShortPublicLogDate(dayKey, lang) {
  const [, mm, dd] = dayKey.split('-');
  if (lang === 'jp') return `${Number(mm)}月${Number(dd)}日`;
  if (lang === 'en') return `${EN_MONTH_ABBR[Number(mm) - 1]} ${Number(dd)}`;
  return `${dd}/${mm}`;
}

function publicLogDateSuffix(autoGates, lang) {
  const dayKeys = [];
  for (const gate of sortedGates(autoGates)) {
    if (!gate?.clearedAt) continue;
    const date = gate.clearedAt instanceof Date ? gate.clearedAt : new Date(gate.clearedAt);
    if (Number.isNaN(date.getTime())) continue;
    const dayKey = formatVnDayKey(date);
    if (!dayKeys.includes(dayKey)) dayKeys.push(dayKey);
  }
  if (dayKeys.length === 0) return '';
  const separator = lang === 'jp' ? '、' : ', ';
  const dates = dayKeys.map((dayKey) => formatShortPublicLogDate(dayKey, lang)).join(separator);
  return t('dialogue.approval.artist.requester.dateSuffix', lang, { dates });
}

function appendRequesterDate(base, autoGates, lang) {
  const suffix = publicLogDateSuffix(autoGates, lang);
  if (!suffix) return base;
  return base.endsWith('）') && suffix.startsWith('（') ? `${base}${suffix}` : `${base} ${suffix}`;
}

// Artist as the requester, with clickable links for every gate log and its clear date when present.
function artistRequesterValue({ payload, lang }) {
  if (!payload.source.endsWith('-public')) return t('dialogue.approval.artist.requester.local', lang);
  const gateLinks = sortedGates(payload.autoGates).filter((gate) => isSafeLogsUrl(gate?.logsUrl));
  const distinctUrls = new Set(gateLinks.map((gate) => gate.logsUrl));
  let base;
  if (distinctUrls.size >= 2) {
    const links = gateLinks
      .map((gate) => `[${escapeLinkBrackets(gate.gate)}](${gate.logsUrl})`)
      .join(' · ');
    base = t('dialogue.approval.artist.requester.publicGates', lang, { links });
  } else {
    const singleUrl = gateLinks[0]?.logsUrl || payload.logsUrl;
    base = isSafeLogsUrl(singleUrl)
      ? t('dialogue.approval.artist.requester.public', lang, { url: singleUrl })
      : t('dialogue.approval.artist.requester.publicNoLink', lang);
  }
  return appendRequesterDate(base, payload.autoGates, lang);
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
    showsList: true,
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
    showsList: true,
    showsRequestId: true,
  },
  // No member asked and nobody waits in a channel, so the card names Artist
  // and the log instead of a List field, requester mention and request id.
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
    showsList: false,
    showsRequestId: false,
  },
  // A proposal that came within the near-miss max gap: the buttons below offer
  // Whitelist, Watchlist or Skip, so the pending card omits the List field.
  artistNear: {
    title: ({ payload, lang }) => t('dialogue.approval.artist.near.title', lang, { name: escapeLinkBrackets(payload.name) }),
    hero: ({ payload, snapshot, lang }) => tPick('dialogue.approval.artist.near.hero', lang, {
      name: formatLinkedCharacter(payload.name, snapshot),
      raid: escapeEmbedText(payload.raid || ''),
    }, { index: seedOf(payload.requestId) }),
    footer: (lang) => `${ICONS.shield} ${t('dialogue.approval.artist.near.footer', lang, { days: NEAR_MISS_COOLDOWN_DAYS })}`,
    color: () => COLORS.warning,
    reasonFields: autoGatesFields,
    requester: artistRequesterValue,
    showsList: false,
    showsRequestId: false,
  },
  // A support whose buffs stayed under the bars: the approver picks Blacklist,
  // Watchlist or Skip, so this card has no List field either.
  artistBlack: {
    title: ({ payload, lang }) => t('dialogue.approval.artist.black.title', lang, { name: escapeLinkBrackets(payload.name) }),
    hero: ({ payload, snapshot, lang }) => tPick('dialogue.approval.artist.black.hero', lang, {
      name: formatLinkedCharacter(payload.name, snapshot),
      raid: escapeEmbedText(payload.raid || ''),
    }, { index: seedOf(payload.requestId) }),
    footer: (lang) => `${ICONS.shield} ${t('dialogue.approval.artist.black.footer', lang, { days: REJECTION_COOLDOWN_DAYS })}`,
    color: () => COLORS.danger,
    reasonFields: autoGatesFields,
    requester: artistRequesterValue,
    showsList: false,
    showsRequestId: false,
  },
});

const PROPOSAL_VIEWS = Object.freeze({
  pass: APPROVAL_CARD_VIEWS.artist,
  near: APPROVAL_CARD_VIEWS.artistNear,
  black: APPROVAL_CARD_VIEWS.artistBlack,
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

const approvalViewOf = (payload, forRequester) => (forRequester
  ? APPROVAL_CARD_VIEWS.requester
  : PROPOSAL_VIEWS[autoProposalKind(payload)] ?? APPROVAL_CARD_VIEWS.approver);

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
 * A support proposal (`payload.source` `auto-whitelist-*` or `auto-blacklist-*`)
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
 * @param {boolean} [options.timestamp=true] - include an embed footer timestamp
 * @param {boolean} [options.showDecidedList=false] - show the List field on a decided card whose approver picked the list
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
  const resentLine = payload.autoSendCount > 1
    ? `\n-# 🔁 ${t('dialogue.approval.artist.resent', lang, { count: payload.autoSendCount })}`
    : '';
  const heroLine = `${view.hero(context)}${resentLine}${editedByLine}`;

  // The Scope field carries the scope, so the hero line does not repeat it.
  const showListField = view.showsList || options.showDecidedList === true;
  const fields = [
    ...padInlineRow([
      ...(showListField
        ? [{ name: `📒 ${t('dialogue.approval.fields.list', lang)}`, value: `${listIcon} ${listLabel}`, inline: true }]
        : []),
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
    timestamp: options.timestamp ?? true,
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
  const kind = autoProposalKind(payload);
  const showDecidedList = ['near', 'black'].includes(kind) && outcome !== 'rejected' && outcome !== 'kept';
  const embed = buildListAddApprovalEmbed(guild, payload, {
    lang,
    title,
    snapshot,
    timestamp: false,
    showDecidedList,
  });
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
          time: dateWithRelativeTime(Date.now()),
          result,
        }),
        inline: false,
      },
    )
    .setFooter({ text: t(`dialogue.approval.${kind ? 'artist.decidedFooter' : 'decided.footer'}`, lang) });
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

function localizeApprovalResultLabel(actionLabel, lang) {
  const keyByLabel = {
    Approved: 'common.actions.approved',
    Rejected: 'common.actions.rejected',
    Processed: 'common.actions.processed',
    Failed: 'common.actions.failed',
    Blocked: 'common.actions.blocked',
    'Kept Existing': 'common.actions.keptExisting',
    'Added to History': 'common.actions.addedToHistory',
    Superseded: 'common.actions.superseded',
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

/**
 * The edit for an unanswered auto-whitelist card that a newer one replaces:
 * one disabled button takes the place of its actions and the embed stays.
 * @param {string} lang - the approver's language
 * @returns {{components: ActionRowBuilder[]}} the message edit
 */
export function buildSupersededApprovalMessage(lang) {
  return { components: [buildApprovalResultRow('Superseded', lang)] };
}
