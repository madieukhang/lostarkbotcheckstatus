/**
 * handlers/roster/hiddenRoster.js
 * Hidden-roster branch of /la-roster · fired when the bible roster
 * page returns no characters (account is hidden). Renders the single
 * resolved character via fetchCharacterMeta, inlines any blacklist /
 * whitelist hit's evidence card so the operator sees it without
 * re-running /la-evidence, and offers the same deep-scan button as
 * the visible path.
 */

import { createArtistEmbed } from '../../utils/artistVoice.js';

import { connectDB } from '../../db.js';
import config from '../../config.js';
import { MIN_TRACKED_ITEM_LEVEL } from '../../config/itemLevelThreshold.js';
import { buildBlacklistQuery } from '../../utils/scope.js';
import { buildNameRosterQuery } from '../../utils/listEntryMap.js';
import { normalizeNameKey } from '../../utils/names.js';
import { COLORS, ICONS, padInlineRow } from '../../utils/ui.js';
import { codeSpanText, storedText } from '../../utils/discordText.js';
import RosterSnapshot from '../../models/RosterSnapshot.js';
import { CASE_INSENSITIVE_COLLATION } from '../../models/collation.js';
import {
  formatLinkedCharacter,
  statMapFromRosterCharacters,
} from '../list/trackedAltsRender.js';
import { buildAlertEmbed, NoticeKind } from '../../utils/alertEmbed.js';
import Blacklist from '../../models/Blacklist.js';
import Whitelist from '../../models/Whitelist.js';
import { t, tPick } from '../../services/i18n/index.js';
import {
  buildHiddenRosterRecords,
  detectAltsViaStronghold,
  fetchCharacterMeta,
  fetchGuildMembers,
  fetchNameSuggestions,
  formatSuggestionLines,
  isBibleRequestFailure,
  saveRosterSnapshotsBestEffort,
} from '../../services/roster/index.js';
import { sendScanCompletionDm, buildResultMessageUrl } from '../../utils/scanCompletionDm.js';
import { profileUrl as bibleProfileUrl } from '../../utils/rosterLink.js';
import { createRosterScanRuntime, formatDeepScanStats } from './progress.js';
import { resolveRosterScanOutcome } from './completion.js';
import { buildDeepScanNotRunNotice, buildDeepScanStoppedNotice, buildRosterDeepScanResult } from './deepResult.js';

async function loadGuildListHits(guildMembers, guildId) {
  const memberNames = guildMembers.map((member) => member.name).filter(Boolean);
  if (memberNames.length === 0) return { black: [], white: [] };
  const memberNameQuery = buildNameRosterQuery(memberNames);
  const [black, white] = await Promise.all([
    Blacklist.find(buildBlacklistQuery(memberNameQuery, guildId || ''))
      .collation(CASE_INSENSITIVE_COLLATION)
      .lean(),
    Whitelist.find(memberNameQuery)
      .collation(CASE_INSENSITIVE_COLLATION)
      .lean(),
  ]);
  return { black, white };
}

function buildHiddenScanError(err, name, lang) {
  return buildDeepScanStoppedNotice({
    name,
    error: err,
    lang,
    note: t('dialogue.scan.stopped.rosterStillShown', lang),
  });
}

async function runHiddenDeepScan({ interaction, replyEditor, name, meta, guildMembers, deepOptions, lang }) {
  const filteredCount = guildMembers.filter((member) => normalizeNameKey(member.name) !== normalizeNameKey(name) && member.ilvl >= MIN_TRACKED_ITEM_LEVEL).length;
  const cap = deepOptions.candidateLimit ?? config.strongholdDeepCandidateLimit;
  const scan = createRosterScanRuntime({
    interaction,
    replyEditor,
    name,
    meta,
    totalMembers: guildMembers.length,
    label: `${name} (roster deep · hidden)`,
    lang,
  });
  await replyEditor.edit(scan.buildInitialPayload({
    title: t('dialogue.scan.progress', lang, { name }),
    subtitle: `${t('dialogue.scan.guildMembers', lang, {
      guild: meta.guildName,
      count: guildMembers.length,
    })} · ${t('dialogue.scan.hiddenRoster', lang)}`,
    totalCandidates: Math.min(filteredCount, cap || filteredCount),
  })).catch(() => {});

  try {
    const result = await detectAltsViaStronghold(name, {
      ...deepOptions,
      viaWorker: true,
      targetMeta: meta,
      guildMembers,
      cancelFlag: scan.cancelFlag,
      onProgress: scan.onProgress,
    });
    return { result, errorEmbed: null };
  } catch (err) {
    return { result: null, errorEmbed: buildHiddenScanError(err, name, lang) };
  } finally {
    scan.close();
  }
}

/**
 * One field per list that had a hit among the guild members.
 *
 * Whoever reads this card is deciding whether to take the person into a
 * raid, so each row carries what that decision needs: the class icon and
 * ilvl beside the name, then the reason.
 *
 * @param {Array<object>} entries - list entries that matched a guildmate
 * @param {string} icon - the list's status glyph
 * @param {string} noReason - fallback text for an entry with no reason
 * @param {string} lang - locale for the label
 * @param {Map<string, object>} statMap - roster snapshots for the rows
 * @returns {{name: string, value: string, inline: false}} embed field
 */
function buildHitField(entries, icon, noReason, lang, statMap) {
  const headingKey = icon === '⛔' ? 'blackGuild' : 'whiteGuild';
  const rows = entries.map((entry, index) => {
    const record = statMap.get(normalizeNameKey(entry.name));
    const level = Number(String(record?.itemLevel ?? '').replace(/,/g, ''));
    const ilvl = Number.isFinite(level) && level > 0 ? ` · \`${level.toFixed(2)}\`` : '';
    const raid = entry.raid ? ` · \`${codeSpanText(entry.raid)}\`` : '';
    return `**${index + 1}.** ${formatLinkedCharacter(entry.name, record)}${ilvl}${raid}`
      + `\n${storedText(entry.reason) || noReason}`;
  });
  return {
    name: `${icon} ${t(`dialogue.roster.${headingKey}`, lang, { count: entries.length })}`,
    value: rows.join('\n').slice(0, 1024),
    inline: false,
  };
}

/**
 * The card's fields: a grid of what the guild page still gave up, then a
 * field per list that had a hit.
 *
 * These six were a paragraph of prose, which is where the bot's last
 * `**Server:** \`X\`` line lived. They are discrete labelled facts, so
 * they belong in a grid like every other card.
 *
 * @param {object} options
 * @param {{guildName: string, strongholdName: string, strongholdLevel: number, rosterLevel: number, world?: string}} options.meta
 * @param {Array<object>} options.guildMembers - the scanned guild roster
 * @param {boolean} [options.guildMembersUnavailable=false] - the guild member
 *   fetch failed, so the member count is unknown rather than 0
 * @param {{black: Array<object>, white: Array<object>}} options.hits
 * @param {boolean} options.deep - whether a Stronghold deep scan produced a result
 * @param {string} options.lang - locale for every label
 * @param {Map<string, object>} [options.statMap] - snapshots for hit rows
 * @returns {Array<object>} embed fields, inline ones on whole rows
 */
export function buildHiddenFields({
  meta, guildMembers, guildMembersUnavailable = false, hits, deep, lang, statMap = new Map(),
}) {
  const noReason = t('dialogue.roster.noReason', lang);
  const world = String(meta.world || '').trim();
  const inlineFields = padInlineRow([
    meta.guildName ? {
      name: `🏛️ ${t('dialogue.roster.guildField', lang)}`,
      value: `\`${meta.guildName}\``,
      inline: true,
    } : null,
    {
      name: `👥 ${t('dialogue.roster.membersField', lang)}`,
      value: `\`${guildMembersUnavailable ? t('dialogue.common.unknown', lang) : guildMembers.length}\``,
      inline: true,
    },
    world ? {
      name: `🌍 ${t('dialogue.roster.server', lang)}`,
      value: `\`${world}\``,
      inline: true,
    } : null,
    meta.strongholdName ? {
      name: `🏰 ${t('dialogue.roster.strongholdField', lang)}`,
      value: `\`${meta.strongholdName}\` · \`Lv.${meta.strongholdLevel}\``,
      inline: true,
    } : null,
    meta.rosterLevel ? {
      name: `📈 ${t('dialogue.roster.rosterLevelField', lang)}`,
      value: `\`Lv.${meta.rosterLevel}\``,
      inline: true,
    } : null,
    {
      name: `🔬 ${t('dialogue.roster.deepField', lang)}`,
      value: `\`${t(`dialogue.roster.${deep ? 'deepDone' : 'deepNotRun'}`, lang)}\``,
      inline: true,
    },
  ].filter(Boolean));

  return [
    ...inlineFields,
    hits.black.length > 0 ? buildHitField(hits.black, '⛔', noReason, lang, statMap) : null,
    hits.white.length > 0 ? buildHitField(hits.white, '✅', noReason, lang, statMap) : null,
  ].filter(Boolean);
}

function hiddenRosterColor(hits) {
  if (hits.black.length > 0) return COLORS.danger;
  if (hits.white.length > 0) return COLORS.success;
  return COLORS.warning;
}

function buildHiddenPrimaryEmbed({ name, meta, guildMembers, guildMembersUnavailable, hits, altResult, lang, statMap }) {
  const deepStats = formatDeepScanStats(altResult, lang);
  return createArtistEmbed()
    .setTitle(`🔒 ${t('dialogue.roster.hiddenTitle', lang, { name })}`)
    .setURL(bibleProfileUrl(name))
    // Open with what cannot be seen · that is the subject of this card,
    // and it makes the grid below read as "here is what I got anyway"
    // rather than as an ordinary information table.
    .setDescription(tPick('dialogue.roster.hiddenLine', lang))
    .addFields(buildHiddenFields({
      meta, guildMembers, guildMembersUnavailable, hits, deep: Boolean(altResult), lang, statMap,
    }))
    .setColor(hiddenRosterColor(hits))
    .setFooter({
      text: t('dialogue.roster.hiddenFooter', lang, {
        stats: deepStats ? ` · ${deepStats}` : '',
      }),
    })
    .setTimestamp();
}

function buildHiddenReply({
  interaction, name, meta, guildMembers, guildMembersUnavailable, deep, deepOptions, altResult, errorEmbed, primaryEmbed, lang,
}) {
  const embeds = [primaryEmbed];
  const components = [];
  if (errorEmbed) {
    embeds.push(errorEmbed);
    return { embeds, components, resumable: false };
  }
  if (!altResult) {
    if (deep) embeds.push(buildDeepScanNotRunNotice({ name, meta, guildMembersUnavailable, lang }));
    return { embeds, components, resumable: false };
  }

  const result = buildRosterDeepScanResult({
    callerId: interaction.user.id,
    name,
    isHidden: true,
    meta,
    guildMembers,
    altResult,
    cap: deepOptions.candidateLimit ?? config.strongholdDeepCandidateLimit,
    primaryEmbed,
    lang,
  });
  embeds.push(result.embed);
  return { embeds, components: result.components, resumable: result.resumable };
}

function notifyHiddenScanCompletion({ interaction, replyEditor, name, meta, altResult, resumable, lang }) {
  const outcome = resolveRosterScanOutcome(altResult, { hasRemaining: resumable });
  if (!outcome) return;
  sendScanCompletionDm({
    user: interaction.user,
    commandLabel: '/la-roster deep',
    scanTargetName: name,
    guildName: meta.guildName,
    channelMention: interaction.channelId ? `<#${interaction.channelId}>` : undefined,
    resultMessageUrl: buildResultMessageUrl(interaction, replyEditor.getMessage()),
    outcome,
    result: altResult,
    lang,
  }).catch(() => {});
}

async function replyWithBibleUnavailable(replyEditor, lang) {
  await replyEditor.edit({
    embeds: [buildAlertEmbed({
      kind: NoticeKind.BUSY,
      ...t('dialogue.search.bibleUnavailable', lang),
    })],
  });
}

async function replyWithHiddenRosterSuggestions(replyEditor, name, lang) {
  const suggestions = await fetchNameSuggestions(name) || [];
  const filtered = suggestions.filter((suggestion) => suggestion.itemLevel >= MIN_TRACKED_ITEM_LEVEL);
  const alert = filtered.length > 0
    ? {
      kind: NoticeKind.EMPTY,
      title: t('dialogue.listAdd.noRoster.title', lang),
      description: t('dialogue.listAdd.noRoster.withSuggestions', lang, { name }),
      fields: [{
        name: `${ICONS.search} ${t('dialogue.listAdd.noRoster.suggestions', lang)}`,
        value: formatSuggestionLines(filtered).slice(0, 1024),
        inline: false,
      }],
      footer: t('dialogue.listAdd.noRoster.suggestionFooter', lang),
    }
    : {
      kind: NoticeKind.EMPTY,
      title: t('dialogue.listAdd.noRoster.title', lang),
      description: t('dialogue.listAdd.noRoster.withoutSuggestions', lang, { name }),
      footer: t('dialogue.listAdd.noRoster.spellingFooter', lang),
    };
  await replyEditor.edit({ embeds: [buildAlertEmbed(alert)] });
}

/**
 * Render the hidden-roster card for slash and auto-check channel lookups.
 * @param {object} args
 * @param {import('discord.js').Interaction} [args.interaction] - required for a deep scan
 * @param {string} args.guildId - scope for the list lookup
 * @param {string} args.lang - resolved user or channel locale
 * @param {{edit: Function, getMessage: Function}} args.replyEditor - the
 *   createLongRunningReplyEditor object passed by command.js so this module
 *   doesn't need to know whether the reply has been deferred or not.
 * @param {string} args.name - the queried character name
 * @param {boolean} args.deep - whether the caller passed deep:true
 * @param {{candidateLimit?: number, useScraperApiForCandidates: boolean}} args.deepOptions -
 *   forwarded to detectAltsViaStronghold
 * @param {object|null} [args.meta=null] - pre-parsed profile meta from the roster HTML
 * @param {boolean} [args.notFound=false] - true when the roster page already
 *   confirmed the character does not exist
 * @param {boolean} [args.unreadable=false] - true when a 200 roster page had
 *   no characters, no profile header block, and no not-found marker
 * @returns {Promise<boolean|void>} `false` when no roster card was shown:
 *   Bible has no profile for the name, or the profile request failed;
 *   otherwise nothing.
 */
export async function handleHiddenRosterResult({
  interaction,
  guildId,
  replyEditor,
  name,
  deep,
  deepOptions,
  lang,
  meta: preloadedMeta = null,
  notFound = false,
  unreadable = false,
}) {
  if (unreadable) {
    await replyWithBibleUnavailable(replyEditor, lang);
    return false;
  }
  await connectDB();
  if (notFound) {
    await replyWithHiddenRosterSuggestions(replyEditor, name, lang);
    return false;
  }
  // Only deep Stronghold scans need the residential worker; plain /la-roster
  // and channel lookups stay direct so an offline worker never turns a missing
  // or hidden character into a false "Bible unavailable" notice.
  const viaWorker = Boolean(deep);
  // fetchCharacterMeta returns null both for an unknown name (Bible answers
  // 404 or header:null) and for a failed read; its last request result tells
  // the two apart.
  let bibleFailed = false;
  const meta = preloadedMeta || await fetchCharacterMeta(name, {
    timeoutMs: config.strongholdDeepCandidateTimeoutMs,
    viaWorker,
    onMetaFetchResult: (result) => {
      bibleFailed = isBibleRequestFailure(result);
    },
  });
  // List cards read item level from the roster snapshots. A snapshot write
  // sets class and item level both, so a meta missing either is not saved
  // over a stored value.
  if (meta?.itemLevel > 0 && meta.classId) {
    await saveRosterSnapshotsBestEffort(buildHiddenRosterRecords(name, meta), name);
  }
  if (!meta?.guildName) {
    if (bibleFailed) await replyWithBibleUnavailable(replyEditor, lang);
    else await replyWithHiddenRosterSuggestions(replyEditor, name, lang);
    return false;
  }

  const fetchedMembers = await fetchGuildMembers(name, {
    timeoutMs: config.strongholdDeepCandidateTimeoutMs,
    cacheKey: meta.guildName,
    viaWorker,
  });
  const guildMembersUnavailable = fetchedMembers === null;
  const guildMembers = fetchedMembers ?? [];
  const hits = await loadGuildListHits(guildMembers, guildId);
  // A failed guild fetch has no member list to scan; the reply then carries
  // the guild-unavailable notice instead of a scan over an empty list.
  const scan = deep && !guildMembersUnavailable
    ? await runHiddenDeepScan({
      interaction,
      replyEditor,
      name,
      meta,
      guildMembers,
      deepOptions,
      lang,
    })
    : { result: null, errorEmbed: null };
  // Snapshots for the hit rows only · the names are already known from
  // the list lookup above, so this is one indexed read on a path that has
  // just finished a guild scan.
  const hitNames = [...hits.black, ...hits.white].map((entry) => entry.name).filter(Boolean);
  let hitStatMap = new Map();
  if (hitNames.length > 0) {
    try {
      const snapshots = await RosterSnapshot.find({ name: { $in: hitNames } })
        .collation(CASE_INSENSITIVE_COLLATION)
        .lean();
      hitStatMap = statMapFromRosterCharacters(snapshots);
    } catch (err) {
      console.warn('[roster] Snapshot lookup for hidden-roster hits failed (non-fatal):', err.message);
    }
  }

  const primaryEmbed = buildHiddenPrimaryEmbed({
    name,
    meta,
    guildMembers,
    guildMembersUnavailable,
    hits,
    altResult: scan.result,
    lang,
    statMap: hitStatMap,
  });
  const { resumable, ...payload } = buildHiddenReply({
    interaction,
    name,
    meta,
    guildMembers,
    guildMembersUnavailable,
    deep,
    deepOptions,
    altResult: scan.result,
    errorEmbed: scan.errorEmbed,
    primaryEmbed,
    lang,
  });
  await replyEditor.edit(payload);
  notifyHiddenScanCompletion({
    interaction,
    replyEditor,
    name,
    meta,
    altResult: scan.result,
    resumable,
    lang,
  });
}
