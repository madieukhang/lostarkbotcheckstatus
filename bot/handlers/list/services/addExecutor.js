/**
 * handlers/list/services/addExecutor.js
 * The actual add-to-DB executor + the hidden-roster guidance embed
 * builder. Both /la-list add (auto-approve + approval-approved paths)
 * and the approval-button handler call into executeListAddToDatabase
 * here · this is the single place that persists, stamps enrichment
 * metadata, runs dupe checks, and renders the success card.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';

import { connectDB } from '../../../db.js';
import TrustedUser from '../../../models/TrustedUser.js';
import { getClassEmoji, getClassName } from '../../../models/Class.js';
import { CASE_INSENSITIVE_COLLATION } from '../../../models/collation.js';
import { MIN_TRACKED_ITEM_LEVEL } from '../../../config/itemLevelThreshold.js';
import {
  buildRosterCharacters,
  fetchCharacterMeta,
  fetchNameSuggestions,
  findRosterSnapshot,
  saveRosterSnapshotsBestEffort,
} from '../../../services/roster/index.js';
import { normalizeCharacterName, normalizeNameKey } from '../../../utils/names.js';
import { escapeEmbedText } from '../../../utils/discordText.js';
import { buildNameRosterQuery } from '../../../utils/listEntryMap.js';
import { buildScopedListQuery } from '../../../utils/scope.js';
import { isOfficerOrSenior } from '../../../utils/approverRoles.js';
import { buildAlertEmbed, AlertSeverity, NoticeKind } from '../../../utils/alertEmbed.js';
import { ICONS, padInlineRow, relativeTime } from '../../../utils/ui.js';
import { t } from '../../../services/i18n/index.js';
import { resolveDisplayImageUrl } from '../../../utils/imageRehost.js';
import { rosterUrl } from '../../../utils/rosterLink.js';
import {
  formatLinkedCharacter,
  resolveRosterWorld,
  statMapFromRosterCharacters,
} from '../trackedAltsRender.js';
import {
  attachListEntryEvidenceImage,
  buildListEntryInlineFields,
  buildListEntryReasonField,
  buildListEntryRostersField,
  formatListScopeTag,
} from '../entryCardFields.js';
import {
  getListContext,
  buildTrustedBlockEmbed,
} from '../helpers.js';
import { buildDuplicateReasonFields } from '../duplicate-ui.js';

export function buildHiddenRosterGuidance(entryName, guildName, lang = 'en') {
  const hasGuild = Boolean(String(guildName || '').trim());
  const fields = [{
    name: `${ICONS.search} ${t('dialogue.listAdd.hidden.title', lang)}`,
    value: t(`dialogue.listAdd.hidden.${hasGuild ? 'withGuild' : 'withoutGuild'}`, lang, { guild: guildName, name: entryName }),
    inline: false,
  }];

  const components = [];
  if (hasGuild) {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`list-add:enrich-hidden:${encodeURIComponent(entryName)}`)
          .setLabel(t('common.actions.enrichNow', lang))
          .setEmoji(ICONS.search)
          .setStyle(ButtonStyle.Primary)
      )
    );
  }

  return { fields, components };
}

function buildInlineSpacer() {
  return { name: '\u200b', value: '\u200b', inline: true };
}

/**
 * Build the title icon + hero line shared by direct and approval-completed
 * adds. The list icon is the only title prefix; the linked primary character
 * carries its class icon in the description.
 */
export function buildListAddSuccessHeader({
  icon,
  requesterName,
  entryName,
  listLabel,
  scopeTag = '',
  primaryRecord = null,
  lang = 'en',
}) {
  return {
    titleIcon: icon,
    heroLine: t('dialogue.listAdd.success.hero', lang, {
      user: requesterName,
      name: formatLinkedCharacter(entryName, primaryRecord),
      list: listLabel,
      scope: scopeTag,
    }),
  };
}

// The tracked roster field is shared with the edit card; the old name stays
// exported for callers and tests that import it from here.
export { buildListEntryRostersField as buildListAddTrackedRostersField } from '../entryCardFields.js';

function buildTrustedRejection(name, trustedEntry, lang, { viaRoster = false, record = null } = {}) {
  const trustedName = trustedEntry.name;
  const via = normalizeNameKey(trustedName) === normalizeNameKey(name)
    ? {}
    : { via: trustedName };
  return {
    ok: false,
    content: viaRoster
      ? t('dialogue.trustedBlock.via', lang, { name, via: trustedName })
      : t('dialogue.trustedBlock.direct', lang, { name }),
    embeds: [buildTrustedBlockEmbed(name, trustedEntry.reason, { ...via, lang, record })],
  };
}

async function findTrustedEntry(names) {
  return TrustedUser.findOne(buildNameRosterQuery(names))
    .collation(CASE_INSENSITIVE_COLLATION)
    .lean();
}

function formatNameSuggestionLines(suggestions) {
  return suggestions.slice(0, 10).map((suggestion, index) => {
    const className = getClassName(suggestion.cls);
    const classLabel = getClassEmoji(className) || className;
    const itemLevel = Number(suggestion.itemLevel || 0).toFixed(2);
    return `**${index + 1}.** [${suggestion.name}](${rosterUrl(suggestion.name)}) · \`${itemLevel}\` · ${classLabel}`;
  }).join('\n');
}

function buildMissingRosterResult(name, suggestions, lang) {
  const hasSuggestions = suggestions.length > 0;
  const fields = hasSuggestions
    ? [{
        name: `${ICONS.search} ${t('dialogue.listAdd.noRoster.suggestions', lang)}`,
        value: formatNameSuggestionLines(suggestions).slice(0, 1024),
        inline: false,
      }]
    : undefined;
  return {
    ok: false,
    content: hasSuggestions
      ? t('dialogue.listAdd.noRoster.contentSuggestions', lang, { name, count: suggestions.length })
      : t('dialogue.listAdd.noRoster.contentNone', lang, { name }),
    embeds: [buildAlertEmbed({
      severity: AlertSeverity.ERROR,
      title: t('dialogue.listAdd.noRoster.title', lang),
      description: t(
        `dialogue.listAdd.noRoster.${hasSuggestions ? 'withSuggestions' : 'withoutSuggestions'}`,
        lang,
        { name }
      ),
      fields,
      footer: t(
        `dialogue.listAdd.noRoster.${hasSuggestions ? 'suggestionFooter' : 'spellingFooter'}`,
        lang
      ),
    })],
  };
}

function buildBibleUnavailableResult(lang) {
  const { title, description, tip } = t('dialogue.search.bibleUnavailable', lang);
  return {
    ok: false,
    retryable: true,
    content: description,
    embeds: [buildAlertEmbed({ kind: NoticeKind.BUSY, title, description, tip })],
  };
}

/**
 * Build the early result for a roster lookup the add cannot use.
 * @param {string} name - normalized target name
 * @param {object} roster - buildRosterCharacters result
 * @param {string} lang - viewer language
 * @param {object} [deps]
 * @param {Function} [deps.fetchSuggestions] - name-suggestion lookup for a missing roster
 * @returns {Promise<object|null>} the rejection result, or null when the roster is usable
 */
export async function buildUnusableRosterResult(name, roster, lang, {
  fetchSuggestions = fetchNameSuggestions,
} = {}) {
  if (roster.hasValidRoster) return null;
  // failReason marks a request that broke (403, 429, 5xx, timeout); a name
  // Bible does not know (404 or an empty roster) carries none.
  if (roster.failReason) return buildBibleUnavailableResult(lang);
  const suggestions = await fetchSuggestions(name) || [];
  return buildMissingRosterResult(name, suggestions, lang);
}

/**
 * Refuse a character below the tracked item level floor.
 * @param {object} options
 * @param {string} options.name - character name
 * @param {number|null} options.targetItemLevel - its item level, null when unknown
 * @param {string} options.labelCap - target list label
 * @param {string} options.lang - viewer language
 * @param {object|null} [options.record] - the character's roster record, for
 *   its class icon
 * @returns {object|null} the rejection result, or null when the level passes
 */
export function buildItemLevelRejection({ name, targetItemLevel, labelCap, lang, record = null }) {
  if (targetItemLevel === null || targetItemLevel >= MIN_TRACKED_ITEM_LEVEL) return null;
  const formattedLevel = targetItemLevel.toFixed(2);
  return {
    ok: false,
    content: t('dialogue.listAdd.itemLevel.content', lang, { name, level: formattedLevel }),
    embeds: [buildAlertEmbed({
      severity: AlertSeverity.ERROR,
      title: t('dialogue.listAdd.itemLevel.title', lang),
      description: t('dialogue.listAdd.itemLevel.description', lang, { name }),
      fields: [
        { name: `🎯 ${t('dialogue.listAdd.itemLevel.character', lang)}`, value: formatLinkedCharacter(name, record, { bold: false }), inline: true },
        { name: `📊 ${t('dialogue.listAdd.itemLevel.itemLevel', lang)}`, value: `\`${formattedLevel}\``, inline: true },
        { name: `📉 ${t('dialogue.listAdd.itemLevel.minimum', lang)}`, value: `\`${MIN_TRACKED_ITEM_LEVEL.toFixed(2)}\``, inline: true },
        { name: `📒 ${t('dialogue.listAdd.itemLevel.targetList', lang)}`, value: labelCap, inline: true },
        buildInlineSpacer(),
        buildInlineSpacer(),
      ],
      footer: t('dialogue.listAdd.itemLevel.footer', lang),
    })],
  };
}

/**
 * The inline grid under the reason pair. There is no "match type" field:
 * the opening sentence already says whether this was the same name or a
 * roster alt, and a field repeating it in other words earns nothing.
 * @param {object} existed - the entry already in the list
 * @param {boolean} isRosterMatch - true when the typed name is not the
 *   listed one, which is what makes the matched name worth naming
 * @param {string} lang - locale for every label
 * @param {Map<string, object>} statMap - roster snapshots, for the class
 *   icon on the matched name and for the server
 * @param {boolean} showAddedBy - name who added the entry; only officers
 *   and seniors see the reporter, as on every other card
 * @returns {Array<object>} inline fields, padded to whole rows
 */
function buildDuplicateMetadataFields(existed, isRosterMatch, lang, statMap, showAddedBy) {
  const fallback = t('dialogue.broadcast.notAvailable', lang);
  const world = resolveRosterWorld(existed, statMap);
  const inlineFields = [
    isRosterMatch ? {
      name: `🧬 ${t('dialogue.listAdd.duplicate.matchedName', lang)}`,
      value: formatLinkedCharacter(
        existed.name,
        statMap.get(normalizeNameKey(existed.name)),
      ),
      inline: true,
    } : null,
    world ? {
      name: `🌍 ${t('dialogue.roster.server', lang)}`,
      value: `\`${world}\``,
      inline: true,
    } : null,
    showAddedBy ? {
      name: `👤 ${t('dialogue.listAdd.duplicate.addedBy', lang)}`,
      value: escapeEmbedText(existed.addedByDisplayName || existed.addedByTag || fallback),
      inline: true,
    } : null,
    {
      name: `🕐 ${t('dialogue.listAdd.duplicate.timeAdded', lang)}`,
      value: relativeTime(existed.addedAt) || fallback,
      inline: true,
    },
  ].filter(Boolean);
  return padInlineRow(inlineFields);
}

/**
 * The card for an add whose name, or an alt in its roster, is already listed.
 * @param {object} options
 * @param {object} options.existed - the entry already in the list
 * @param {string} options.name - the name the member typed
 * @param {string} options.labelCap - target list label
 * @param {string} options.type - black | white | watch
 * @param {string} options.lang - viewer language
 * @param {Map<string, object>} [options.statMap] - roster snapshots
 * @param {string} [options.typedReason] - the reason the member typed
 * @param {string} [options.typedRaid] - the raid the member typed
 * @param {string[]} [options.rosterNames] - the fetched roster's names
 * @param {object[]} [options.rosterCharacters] - the fetched roster
 * @param {boolean} [options.showAddedBy=false] - name who added the entry,
 *   for an officer or senior viewer only
 * @returns {object} the duplicate add result with its card
 */
export function buildDuplicateListAddResult({
  existed,
  name,
  labelCap,
  type,
  lang,
  statMap = new Map(),
  typedReason = '',
  typedRaid = '',
  rosterNames = [],
  rosterCharacters = [],
  showAddedBy = false,
}) {
  const isRosterMatch = normalizeNameKey(existed.name) !== normalizeNameKey(name);
  const variant = isRosterMatch ? 'roster' : 'direct';
  const contentVariant = isRosterMatch ? 'contentRoster' : 'contentDirect';
  const values = { name, list: labelCap, matched: existed.name };
  // The add flow already fetched this roster. Reuse its stat map so both
  // identities in the duplicate sentence carry the same class-icon + Bible
  // link vocabulary as every other list card, without another network call.
  // Bold + list icon match the /la-check headline this sentence is modelled
  // on, so the two cards read as the same voice.
  const descriptionValues = {
    ...values,
    icon: getListContext(type).icon,
    name: formatLinkedCharacter(name, statMap.get(normalizeNameKey(name))),
    matched: formatLinkedCharacter(
      existed.name,
      statMap.get(normalizeNameKey(existed.name)),
    ),
  };
  // Reason pair first, grid after · the same order every other card in the
  // bot uses, and it puts the decision the officer has to make at the top.
  const fields = [
    ...buildDuplicateReasonFields(existed, typedReason, lang, { typedRaid }),
    ...buildDuplicateMetadataFields(existed, isRosterMatch, lang, statMap, showAddedBy),
  ];
  return {
    ok: false,
    isDuplicate: true,
    existingEntry: existed,
    // Kept for the card's Add to history button, which merges this roster.
    rosterNames,
    rosterCharacters,
    content: t(`dialogue.listAdd.duplicate.${contentVariant}`, lang, values),
    embeds: [buildAlertEmbed({
      severity: AlertSeverity.WARNING,
      title: t('dialogue.listAdd.duplicate.title', lang, { list: labelCap }),
      description: t(`dialogue.listAdd.duplicate.${variant}`, lang, descriptionValues),
      fields,
      footer: t('dialogue.listAdd.duplicate.footer', lang, { type }),
      timestamp: false,
    })],
  };
}

function resolveEntryScope(payload) {
  const scope = payload.scope || 'global';
  return { scope, guildId: scope === 'server' ? (payload.guildId || '') : '' };
}

export function buildListEntryCreateData({ payload, name, allCharacters, entryScope }) {
  const data = {
    name,
    nameKey: normalizeNameKey(name),
    reason: payload.reason,
    raid: payload.raid,
    logsUrl: payload.logsUrl || '',
    imageUrl: payload.imageMessageId ? '' : (payload.imageUrl || ''),
    imageMessageId: payload.imageMessageId || '',
    imageChannelId: payload.imageChannelId || '',
    allCharacters,
    enrichmentSource: 'bible',
    enrichedAt: new Date(),
    addedByUserId: payload.requestedByUserId,
    addedByTag: payload.requestedByTag,
    addedByName: payload.requestedByName,
    addedByDisplayName: payload.requestedByDisplayName,
  };
  if (payload.type === 'black') {
    data.scope = entryScope.scope;
    data.guildId = entryScope.guildId;
  }
  return data;
}

/**
 * Build the field grid for the `/la-list add` success card: the inline
 * run (list, raid, scope, server, item level, CP) padded to whole rows, then the
 * full-width reason and roster list.
 * @param {object} options
 * @param {object} options.payload - the add request (raid, reason, type)
 * @param {object} options.entry - the saved list entry
 * @param {{scope: string}} options.entryScope - resolved scope of the entry
 * @param {string} options.icon - list-status icon shown beside the label
 * @param {string} options.labelCap - capitalized list name
 * @param {object} [options.rostersField] - prebuilt roster-list field
 * @param {string} options.lang - locale for every label
 * @param {Map<string, object>} [options.statMap] - roster snapshots, used
 *   to resolve the server across the roster
 * @returns {Array<object>} embed fields, inline ones padded to whole rows
 */
export function buildListAddSuccessFields({
  payload,
  entry,
  entryScope,
  icon,
  labelCap,
  rostersField,
  lang,
  statMap,
}) {
  // The add flow has just read the roster page, so the stats and server in
  // statMap need no further request.
  const fields = buildListEntryInlineFields({
    type: payload.type,
    raid: payload.raid,
    scope: entryScope.scope,
    entry,
    statMap,
    icon,
    labelCap,
    lang,
  });
  fields.push(buildListEntryReasonField({ reason: payload.reason, lang }));
  if (rostersField) fields.push(rostersField);
  return fields;
}

function buildListAddSuccessEmbed({
  payload,
  entry,
  entryScope,
  rosterVisibility,
  rosterCharacters,
  color,
  icon,
  labelCap,
  lang,
}) {
  const rosterStatMap = statMapFromRosterCharacters(rosterCharacters);
  const rostersField = buildListEntryRostersField({
    names: entry.allCharacters,
    primaryName: entry.name,
    statMap: rosterStatMap,
    lang,
  });
  const requesterName = payload.requestedByDisplayName
    || payload.requestedByName
    || t('dialogue.listAdd.success.officerFallback', lang);
  const { titleIcon, heroLine } = buildListAddSuccessHeader({
    icon,
    requesterName,
    entryName: entry.name,
    listLabel: labelCap,
    scopeTag: formatListScopeTag(payload.type, entryScope.scope, lang),
    primaryRecord: rosterStatMap.get(normalizeNameKey(entry.name)) || null,
    lang,
  });
  const fields = buildListAddSuccessFields({
    payload,
    entry,
    entryScope,
    icon,
    labelCap,
    rostersField,
    lang,
    statMap: rosterStatMap,
  });
  const sourceKey = rosterVisibility === 'hidden' ? 'sourceHidden' : 'sourceVisible';
  return buildAlertEmbed({
    severity: AlertSeverity.SUCCESS,
    titleIcon,
    color,
    title: t('dialogue.listAdd.success.title', lang, { list: labelCap, name: entry.name }),
    description: heroLine,
    fields,
    footer: `${ICONS.shield} ${t('dialogue.listAdd.success.footer', lang, {
      user: requesterName,
      source: t(`dialogue.listAdd.success.${sourceKey}`, lang),
    })}`,
  });
}

function dispatchListAddBroadcast({
  payload,
  entry,
  entryScope,
  freshDisplayUrl,
  rosterCharacters,
  broadcastListChange,
}) {
  if (payload.skipBroadcast) return;
  broadcastListChange('added', entry, payload, {
    onlyOwner: entryScope.scope === 'server',
    displayUrl: freshDisplayUrl,
    rosterCharacters,
  }).catch((err) => console.warn('[list] Broadcast failed:', err.message));
}

function appendHiddenRosterGuidance({
  embed,
  entry,
  rosterVisibility,
  hiddenRosterMeta,
  lang,
}) {
  if (rosterVisibility !== 'hidden') return [];
  const guidance = buildHiddenRosterGuidance(entry.name, hiddenRosterMeta?.guildName, lang);
  embed.addFields(...guidance.fields);
  return guidance.components;
}

async function buildSuccessfulAddResult({
  payload,
  entry,
  entryScope,
  rosterVisibility,
  rosterCharacters,
  hiddenRosterMeta,
  color,
  icon,
  labelCap,
  lang,
  client,
  broadcastListChange,
}) {
  const content = `✅ ${t('dialogue.listAdd.success.content', lang, { name: entry.name, list: labelCap })}`;
  if (payload.skipEmbedRender && payload.skipBroadcast) {
    return { ok: true, entry, content, embeds: [], components: [] };
  }
  const embed = buildListAddSuccessEmbed({
    payload,
    entry,
    entryScope,
    rosterVisibility,
    rosterCharacters,
    color,
    icon,
    labelCap,
    lang,
  });
  const freshDisplayUrl = (entry.imageMessageId && payload.freshImageUrl)
    ? payload.freshImageUrl
    : await resolveDisplayImageUrl(entry, client);
  attachListEntryEvidenceImage(embed, freshDisplayUrl, lang);
  dispatchListAddBroadcast({
    payload,
    entry,
    entryScope,
    freshDisplayUrl,
    rosterCharacters,
    broadcastListChange,
  });
  const components = appendHiddenRosterGuidance({
    embed,
    entry,
    rosterVisibility,
    hiddenRosterMeta,
    lang,
  });
  return {
    ok: true,
    entry,
    content,
    embeds: [embed],
    components,
  };
}

/**
 * Build the executeListAddToDatabase executor.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - Discord client the
 *   success card uses to resolve the rehosted evidence image URL.
 * @param {Function} deps.broadcastListChange - guild broadcast helper
 *   called after a successful add so the per-guild notify channel
 *   gets the update.
 * @returns {Function} executeListAddToDatabase, shared by the auto-approve,
 *   approval-button and bulk-add paths.
 */
export function createListAddExecutor({ client, broadcastListChange }) {
  async function executeListAddToDatabase(payload, { beforeWrite = async () => {} } = {}) {
    const lang = payload.lang || 'en';
    const { model, color, icon } = getListContext(payload.type);
    const labelCap = t(`dialogue.broadcast.list.${payload.type}`, lang);
    const name = normalizeCharacterName(payload.name);
    await connectDB();

    const trustedExact = await findTrustedEntry(name);
    if (trustedExact) {
      return buildTrustedRejection(name, trustedExact, lang, { record: await findRosterSnapshot(name) });
    }

    const roster = await buildRosterCharacters(name, { hiddenRosterFallback: true });
    const unusableRoster = await buildUnusableRosterResult(name, roster, lang);
    if (unusableRoster) return unusableRoster;

    const rosterStatMap = statMapFromRosterCharacters(roster.rosterCharacters);
    const record = rosterStatMap.get(normalizeNameKey(name)) || null;
    const itemLevelRejection = buildItemLevelRejection({
      name,
      targetItemLevel: roster.targetItemLevel,
      labelCap,
      lang,
      record,
    });
    if (itemLevelRejection) {
      await saveRosterSnapshotsBestEffort(roster.rosterCharacters, name, { label: '[list]' });
      return itemLevelRejection;
    }

    const entryScope = resolveEntryScope(payload);
    const duplicateQuery = buildScopedListQuery(
      payload.type,
      buildNameRosterQuery([name, ...roster.allCharacters]),
      entryScope.guildId,
      { ownerSeesAll: false }
    );
    const buildDuplicateResult = (existed) => buildDuplicateListAddResult({
      existed,
      name,
      labelCap,
      type: payload.type,
      lang,
      statMap: rosterStatMap,
      typedReason: payload.reason,
      typedRaid: payload.raid,
      rosterNames: roster.allCharacters,
      rosterCharacters: roster.rosterCharacters,
      showAddedBy: isOfficerOrSenior(payload.requestedByUserId),
    });

    const [, trustedAlt, existed] = await Promise.all([
      saveRosterSnapshotsBestEffort(roster.rosterCharacters, name, { label: '[list]' }),
      roster.allCharacters.length > 0 ? findTrustedEntry(roster.allCharacters) : null,
      model.findOne(duplicateQuery).collation(CASE_INSENSITIVE_COLLATION).lean(),
    ]);
    if (trustedAlt) {
      return buildTrustedRejection(name, trustedAlt, lang, { viaRoster: true, record });
    }
    if (existed) {
      return buildDuplicateResult(existed);
    }

    await beforeWrite();
    let entry;
    try {
      entry = await model.create(buildListEntryCreateData({
        payload,
        name,
        allCharacters: roster.allCharacters,
        entryScope,
      }));
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const raced = await model.findOne(duplicateQuery)
        .collation(CASE_INSENSITIVE_COLLATION)
        .lean();
      if (!raced) throw err;
      return buildDuplicateResult(raced);
    }

    const skipRender = Boolean(payload.skipEmbedRender && payload.skipBroadcast);
    const hiddenRosterMeta = !skipRender && roster.rosterVisibility === 'hidden'
      ? (roster.targetMeta ?? await fetchCharacterMeta(name))
      : null;

    return buildSuccessfulAddResult({
      payload,
      entry,
      entryScope,
      rosterVisibility: roster.rosterVisibility,
      rosterCharacters: roster.rosterCharacters,
      hiddenRosterMeta,
      color,
      icon,
      labelCap,
      lang,
      client,
      broadcastListChange,
    });
  }

  return executeListAddToDatabase;
}
