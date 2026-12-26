/**
 * helpers.js
 * Pure helpers shared across the /la-list * command handlers. None of these
 * functions close over the Discord client, so they live outside the
 * createListHandlers factory.
 */

import config from '../../config.js';
import { buildAlertEmbed, AlertSeverity, NoticeKind } from '../../utils/alertEmbed.js';
import { ICONS } from '../../utils/ui.js';
import { normalizeNameKey } from '../../utils/names.js';
import { t } from '../../services/i18n/index.js';
import { formatLinkedCharacter } from './trackedAltsRender.js';
import { buildNoteCountLine } from './notes/entryNotes.js';
import {
  attachListEntryEvidenceImage,
  buildListEntryInlineFields,
  buildListEntryReasonField,
  buildListEntryRostersField,
  formatListScopeTag,
} from './entryCardFields.js';
import { getListContext } from './listContext.js';
export {
  autoProposalKind,
  isAutoWhitelistRequest,
  buildAutoGatesBuffField,
  buildSupportDeathsField,
  buildListAddApprovalEmbed,
  buildDecidedApprovalPayload,
  buildApprovalResultRow,
  buildApprovalRetryRow,
  buildSupersededApprovalMessage,
} from './approvalCards.js';
export {
  getListContext,
  LIST_TYPES,
  isListType,
  formatRequesterValue,
  listTypeIcon,
  decorateListEntry,
  parseListEntryRef,
} from './listContext.js';

const OFFICER_APPROVER_IDS = config.officerApproverIds;
const SENIOR_APPROVER_IDS = config.seniorApproverIds;
const MEMBER_APPROVER_IDS = config.memberApproverIds;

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
