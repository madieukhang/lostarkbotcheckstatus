/**
 * handlers/list/services/approvals.js
 * Approval DM dispatch + sync helpers shared across /la-list add (its
 * forms and Quick-Add included), edit and multiadd. Fans out the
 * approval request to every assigned approver, tracks the message IDs
 * so a decision in one DM mirrors to the others (syncApproverDmMessages),
 * and posts the final decision in the requester's origin channel.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { createArtistEmbed } from '../../../utils/artistVoice.js';

import {
  autoProposalKind,
  buildListAddApprovalEmbed,
  formatRequesterValue,
  getApproverRecipientIds,
  getSeniorApproverIds,
  listTypeIcon,
} from '../helpers.js';
import { buildListEntryInlineFields, formatListScopeTag } from '../entryCardFields.js';
import { formatLinkedCharacter } from '../trackedAltsRender.js';
import { COLORS } from '../../../utils/ui.js';
import { AlertSeverity, buildAlertEmbed } from '../../../utils/alertEmbed.js';
import GuildConfig from '../../../models/GuildConfig.js';
import RosterSnapshot from '../../../models/RosterSnapshot.js';
import UserPreference from '../../../models/UserPreference.js';
import {
  findRosterSnapshot as findSnapshot,
  higherItemLevel,
  upsertRosterSnapshots,
} from '../../../services/roster/rosterSnapshots.js';
import { buildRosterCharacters } from '../../../services/roster/buildRosterCharacters.js';
import { normalizeCombatScore } from '../../../services/roster/parsers.js';
import { getGuildLanguage, getUserLanguage, t } from '../../../services/i18n/index.js';
import { editPayload } from '../../../utils/interactionReplies.js';
import { codeSpanText, escapeEmbedText, escapeLinkBrackets, storedText } from '../../../utils/discordText.js';
import { normalizeNameKey } from '../../../utils/names.js';

/**
 * Update the clicked approval message before syncing the other approver DMs.
 * @param {object} context Interaction, pending payload, language, and DM sync function.
 * @returns {Function} Async updater accepting a locale-specific payload builder
 *   and an optional `{ alongside }` async task that runs concurrently with the
 *   peer DM fan-out once the clicked message has been edited.
 */
export function createApprovalMessageUpdater({ interaction, payload, lang, syncApproverDmMessages }) {
  return async (buildPayload, { alongside = null } = {}) => {
    await editPayload(interaction, buildPayload(lang));
    const syncPromise = syncApproverDmMessages(payload, buildPayload, {
      excludeMessageId: interaction.message?.id || '',
    });
    if (alongside) {
      await Promise.all([syncPromise, alongside()]);
      return;
    }
    await syncPromise;
  };
}

// The decision buttons by proposal kind. A near miss and a blacklist proposal
// let the approver pick the list or skip it; every other request is approved
// or rejected as filed.
const DECISION_BUTTONS = Object.freeze({
  near: Object.freeze([
    { action: 'approve', labelKey: 'dialogue.approval.artist.near.buttons.whitelist', emoji: '✅', style: ButtonStyle.Success },
    { action: 'approvewatch', labelKey: 'dialogue.approval.artist.near.buttons.watchlist', emoji: '⚠️', style: ButtonStyle.Primary },
    { action: 'reject', labelKey: 'dialogue.approval.artist.near.buttons.skip', style: ButtonStyle.Secondary },
  ]),
  black: Object.freeze([
    { action: 'approve', labelKey: 'dialogue.approval.artist.black.buttons.blacklist', emoji: '⛔', style: ButtonStyle.Danger },
    { action: 'approvewatch', labelKey: 'dialogue.approval.artist.black.buttons.watchlist', emoji: '⚠️', style: ButtonStyle.Primary },
    { action: 'reject', labelKey: 'dialogue.approval.artist.black.buttons.skip', style: ButtonStyle.Secondary },
  ]),
  default: Object.freeze([
    { action: 'approve', labelKey: 'common.actions.approve', style: ButtonStyle.Success },
    { action: 'reject', labelKey: 'common.actions.reject', style: ButtonStyle.Danger },
  ]),
});

/**
 * Build the persistent action row for a single pending approval DM card.
 * Shared by initial delivery and post-edit redraws so every approver DM
 * keeps identical decision, Edit, and optional View evidence controls. A
 * near miss offers Whitelist, Watchlist and Skip in place of Approve and
 * Reject, and a blacklist proposal Blacklist, Watchlist and Skip.
 * @param {object} payload - pending approval document
 * @param {string} [lang='en'] - viewer language
 * @returns {ActionRowBuilder}
 */
export function buildListAddApprovalActionRow(payload, lang = 'en') {
  const decisions = DECISION_BUTTONS[autoProposalKind(payload)] ?? DECISION_BUTTONS.default;
  const buttons = decisions.map(({ action, labelKey, emoji, style }) => {
    const button = new ButtonBuilder()
      .setCustomId(`listadd_${action}:${payload.requestId}`)
      .setLabel(t(labelKey, lang))
      .setStyle(style);
    return emoji ? button.setEmoji(emoji) : button;
  });
  if (payload.imageMessageId || payload.imageUrl) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`listadd_viewevidence:${payload.requestId}`)
        .setEmoji('📎')
        .setLabel(t('common.actions.viewEvidence', lang))
        .setStyle(ButtonStyle.Secondary),
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId(`listadd_edit:${payload.requestId}`)
      .setEmoji('✏️')
      .setLabel(t('common.actions.edit', lang))
      .setStyle(ButtonStyle.Secondary),
  );
  return new ActionRowBuilder().addComponents(buttons);
}

// The add is waiting on this read, so it gets a short budget. A hidden roster
// takes several requests, and one signal keeps them all inside it.
const SUBMIT_ROSTER_READ_TIMEOUT_MS = 8000;

function mergeRefreshedSnapshot(saved, fresh) {
  if (!fresh) return saved || null;
  if (!saved) return fresh;
  return {
    ...saved,
    ...fresh,
    classId: String(fresh.classId || saved.classId || '').trim(),
    itemLevel: higherItemLevel(saved.itemLevel, fresh.itemLevel),
    combatScore: normalizeCombatScore(fresh.combatScore) || normalizeCombatScore(saved.combatScore),
    world: String(fresh.world || saved.world || '').trim(),
  };
}

const DECISION_SEVERITY = Object.freeze({
  approved: AlertSeverity.SUCCESS,
  rejected: AlertSeverity.ERROR,
  duplicate: AlertSeverity.WARNING,
  failed: AlertSeverity.WARNING,
  noted: AlertSeverity.SUCCESS,
});

const DECISION_OUTCOME_RULES = Object.freeze([
  { applies: (rejected, result) => rejected && Boolean(result?.isDuplicate), decision: 'duplicate' },
  { applies: (rejected) => Boolean(rejected), decision: 'rejected' },
  { applies: (_rejected, result) => result?.ok === false, decision: 'failed' },
  { applies: (_rejected, result) => Boolean(result?.isNoted), decision: 'noted' },
]);

function resolveDecisionOutcome(rejected, result) {
  return DECISION_OUTCOME_RULES.find((rule) => rule.applies(rejected, result))?.decision || 'approved';
}

/**
 * Build the requester's decision card in the /la-list add card grammar:
 * `List · Decision · Name`, one hero line, then list, raid and scope. The
 * report's reason stays off it because the card is posted in a public
 * channel.
 * @param {object} payload - the pending add or edit request
 * @param {'approved'|'rejected'|'duplicate'|'failed'|'noted'} decision - the outcome
 * @param {string} lang - guild language
 * @param {object|null} snapshot - the character's roster snapshot, for its class icon
 * @returns {import('discord.js').EmbedBuilder} the decision card
 */
function buildDecisionEmbed(payload, decision, lang, snapshot) {
  const labelCap = t(`dialogue.broadcast.list.${payload.type}`, lang);
  return buildAlertEmbed({
    severity: DECISION_SEVERITY[decision],
    title: t('dialogue.approval.public.title', lang, {
      list: labelCap,
      decision: t(`dialogue.approval.public.decisions.${decision}`, lang),
      name: escapeLinkBrackets(payload.name),
    }),
    description: t(`dialogue.approval.public.${payload.action === 'edit' ? 'edit' : 'add'}.${decision}`, lang, {
      name: formatLinkedCharacter(payload.name, snapshot),
      list: labelCap,
      scope: formatListScopeTag(payload.type, payload.scope, lang),
    }),
    fields: buildListEntryInlineFields({
      type: payload.type,
      raid: payload.raid,
      scope: payload.scope,
      entry: { name: payload.name },
      icon: listTypeIcon(payload.type),
      labelCap,
      lang,
    }),
    footer: decision === 'rejected' ? t('dialogue.approval.public.rejectedFooter', lang) : undefined,
  });
}

/**
 * Build the approval DM service bag.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - Discord client
 *   for user DM fetching + message edits across the approver fan-out.
 * @returns {{
 *   sendListAddApprovalToApprovers: Function,
 *   sendBulkApprovalToApprovers: Function,
 *   syncApproverDmMessages: Function,
 *   notifyRequesterAboutDecision: Function,
 *   findRosterSnapshot: Function,
 * }}
 */
export function createApprovalServices({
  client,
  getUserLanguageFn = getUserLanguage,
  getGuildLanguageFn = getGuildLanguage,
  getApproverRecipientIdsFn = getApproverRecipientIds,
  getSeniorApproverIdsFn = getSeniorApproverIds,
  UserPreferenceModel = UserPreference,
  GuildConfigModel = GuildConfig,
  RosterSnapshotModel = RosterSnapshot,
  buildRosterCharactersFn = buildRosterCharacters,
  upsertRosterSnapshotsFn = upsertRosterSnapshots,
}) {
  const findRosterSnapshot = (name) => findSnapshot(name, { RosterSnapshotModel });

  // Always attempt one bounded live roster read before rendering an approval
  // card so Item level, CP, and Server reflect lostark.bible now and refresh
  // the cached snapshot; a failed or slow read falls back to any saved record.
  async function findOrReadRosterSnapshot(name) {
    const savedPromise = findRosterSnapshot(name);
    let roster = null;
    try {
      roster = await buildRosterCharactersFn(name, {
        signal: AbortSignal.timeout(SUBMIT_ROSTER_READ_TIMEOUT_MS),
        hiddenRosterFallback: true,
        retryOnRateLimit: false,
      });
    } catch (err) {
      console.warn('[list] Roster read for the approval card failed (non-fatal):', err.message);
    }
    const saved = await savedPromise;
    if (!roster?.hasValidRoster) return saved || null;
    try {
      await upsertRosterSnapshotsFn(roster.rosterCharacters, name);
    } catch (err) {
      console.warn('[list] Snapshot save after approval roster read failed (non-fatal):', err.message);
    }
    const key = normalizeNameKey(name);
    const fresh = roster.rosterCharacters.find((record) => normalizeNameKey(record?.name) === key) || null;
    return mergeRefreshedSnapshot(saved, fresh);
  }

  async function deliverApprovalDms({ approverIds, buildMessage, logPrefix }) {
    const deliveredApproverIds = [];
    const deliveredDmMessages = [];

    await Promise.all(
      approverIds.map(async (approverId) => {
        try {
          const user = await client.users.fetch(approverId);
          if (!user || user.bot) return;
          const lang = await getUserLanguageFn(user.id, { UserPreferenceModel });
          const sentMessage = await user.send(await buildMessage(lang, user));
          deliveredApproverIds.push(user.id);
          deliveredDmMessages.push({
            approverId: user.id,
            channelId: sentMessage.channelId,
            messageId: sentMessage.id,
          });
        } catch (err) {
          console.warn(`${logPrefix} Failed to DM approver ${approverId}:`, err.message);
        }
      })
    );

    if (deliveredApproverIds.length === 0) {
      return {
        success: false,
        reason: 'Unable to DM configured approvers. Check user IDs/privacy settings.',
      };
    }

    return { success: true, deliveredApproverIds, deliveredDmMessages };
  }

  async function sendListAddApprovalToApprovers(guild, payload, options = {}) {
    const { beforeDeliver, ...embedOptions } = options;
    const approverIds = getApproverRecipientIdsFn();
    if (approverIds.length === 0) {
      return { success: false, reason: 'No approver user IDs configured. Set SENIOR_APPROVER_IDS or OFFICER_APPROVER_IDS in env.' };
    }

    const snapshot = await findOrReadRosterSnapshot(payload.name);
    if (typeof beforeDeliver === 'function') {
      await beforeDeliver({ approverIds, snapshot });
    }
    const delivery = await deliverApprovalDms({
      approverIds,
      logPrefix: '[list]',
      buildMessage: (lang) => ({
        embeds: [buildListAddApprovalEmbed(guild, payload, { ...embedOptions, snapshot, lang })],
        components: [buildListAddApprovalActionRow(payload, lang)],
      }),
    });
    // The requester's sent-for-approval card reuses this read.
    return { ...delivery, snapshot };
  }

  async function sendBulkApprovalToApprovers(guild, pending) {
    const approverIds = getSeniorApproverIdsFn();
    if (approverIds.length === 0) {
      return {
        success: false,
        reason: 'No Senior approver user IDs configured. Set SENIOR_APPROVER_IDS in env.',
      };
    }

    const buildRow = (lang) => new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`multiaddapprove_approve:${pending.requestId}`)
          .setLabel(t('common.actions.approveAdd', lang, { count: pending.rows.length }))
          .setStyle(ButtonStyle.Success)
          .setEmoji('✅'),
        new ButtonBuilder()
          .setCustomId(`multiaddapprove_reject:${pending.requestId}`)
          .setLabel(t('common.actions.reject', lang))
          .setStyle(ButtonStyle.Danger)
          .setEmoji('✖️')
      );

    // Per-type breakdown summarizes the pending batch before the detailed
    // rows. Blacklist-heavy batches receive a stronger visual warning than
    // all-whitelist batches.
    const typeCounts = { black: 0, white: 0, watch: 0 };
    let serverScopedCount = 0;
    for (const r of pending.rows) {
      if (typeCounts[r.type] !== undefined) typeCounts[r.type]++;
      if (r.scope === 'server') serverScopedCount++;
    }
    // Color follows the largest list type: blacklist red (it also wins
    // ties), watchlist yellow (over whitelist on a tie), whitelist green.
    // Approvers reading a stack of DMs scan colors first.
    const { color } = [
      { matches: typeCounts.black >= typeCounts.white && typeCounts.black >= typeCounts.watch, color: COLORS.danger },
      { matches: typeCounts.watch >= typeCounts.white, color: COLORS.warning },
      { matches: true, color: COLORS.success },
    ].find((rule) => rule.matches);

    const buildBulkEmbed = (lang) => {
      const breakdownParts = [
        typeCounts.black ? `⛔ **${typeCounts.black}**` : '',
        typeCounts.watch ? `⚠️ **${typeCounts.watch}**` : '',
        typeCounts.white ? `✅ **${typeCounts.white}**` : '',
        serverScopedCount > 0
          ? `🏠 **${serverScopedCount}** ${t('dialogue.approval.bulk.local', lang)}`
          : '',
      ].filter(Boolean);

      const previewLines = pending.rows.slice(0, 20).map((row, index) => {
        const reasonShort = storedText(row.reason, 40);
        const scopeTag = row.scope === 'server' ? ` \`[${t('dialogue.approval.scopeTag.local', lang)}]\`` : '';
        const raidTag = row.raid ? ` \`${codeSpanText(row.raid)}\`` : '';
        return `\`${String(index + 1).padStart(2, ' ')}.\` ${listTypeIcon(row.type)} **${escapeLinkBrackets(row.name)}**${scopeTag}${raidTag} · ${reasonShort}`;
      });
      if (pending.rows.length > 20) {
        previewLines.push(`*${t('dialogue.approval.bulk.more', lang, { count: pending.rows.length - 20 })}*`);
      }
      const headerLine = breakdownParts.length > 0
        ? `**${t('dialogue.approval.bulk.outcome', lang, { breakdown: breakdownParts.join(' · ') })}**`
        : t('dialogue.approval.bulk.reviewing', lang, { count: pending.rows.length });

      return createArtistEmbed()
        .setTitle(`📋 ${t('dialogue.approval.bulk.title', lang, { count: pending.rows.length })}`)
        .setDescription([headerLine, '', previewLines.join('\n').slice(0, 3800)].join('\n'))
        .setColor(color)
        .addFields(
          { name: `👤 ${t('dialogue.approval.fields.requestedBy', lang)}`, value: formatRequesterValue(pending.requesterDisplayName || pending.requesterTag, pending.requesterId, t('dialogue.common.unknown', lang)), inline: false },
          { name: `🏠 ${t('dialogue.approval.fields.server', lang)}`, value: escapeEmbedText(guild?.name || pending.guildId || t('dialogue.common.unknown', lang)), inline: true },
          { name: `📊 ${t('dialogue.approval.fields.total', lang)}`, value: String(pending.rows.length), inline: true },
          { name: `🆔 ${t('dialogue.approval.fields.requestId', lang)}`, value: `\`${pending.requestId.slice(0, 8)}\``, inline: true },
        )
        .setFooter({ text: `🛡️ ${t('dialogue.approval.footer', lang)}` })
        .setTimestamp(new Date());
    };

    return deliverApprovalDms({
      approverIds,
      logPrefix: '[multiadd]',
      buildMessage: (lang) => ({
        embeds: [buildBulkEmbed(lang)],
        components: [buildRow(lang)],
      }),
    });
  }

  async function syncApproverDmMessages(payload, messageOptionsOrBuilder, options = {}) {
    const refs = payload.approverDmMessages || [];
    if (refs.length === 0) return;

    const excludeMessageId = options.excludeMessageId || '';

    await Promise.all(
      refs.map(async (ref) => {
        if (!ref?.channelId || !ref?.messageId) return;
        if (excludeMessageId && ref.messageId === excludeMessageId) return;

        try {
          const dmChannel = await client.channels.fetch(ref.channelId);
          if (!dmChannel || !dmChannel.isTextBased()) return;

          const messageOptions = typeof messageOptionsOrBuilder === 'function'
            ? await messageOptionsOrBuilder(
                await getUserLanguageFn(ref.approverId, { UserPreferenceModel }),
                ref,
              )
            : messageOptionsOrBuilder;
          if (typeof dmChannel.messages?.edit === 'function') {
            await dmChannel.messages.edit(ref.messageId, messageOptions);
          } else {
            const dmMessage = await dmChannel.messages.fetch(ref.messageId);
            await dmMessage.edit(messageOptions);
          }
        } catch (err) {
          console.warn(`[list] Failed to sync approver DM ${ref.messageId}:`, err.message);
        }
      })
    );
  }

  /**
   * Reply in the origin channel's language, preserving duplicate and save-failure
   * outcomes. An officer's approval alone does not mean the write succeeded.
   * @param {object} payload Pending request and origin-message references.
   * @param {{ok?: boolean, isDuplicate?: boolean, isNoted?: boolean}|null} result Execution outcome.
   * @param {boolean} rejected Whether the officer declined to apply the request.
   * @param {object} [options] Optional preloaded `{ snapshot }` to skip a repeat snapshot read.
   */
  async function notifyRequesterAboutDecision(payload, result, rejected = false, options = {}) {
    // Auto-whitelist proposals originate outside a Discord channel, so there is
    // no origin message to reply to; approver DMs and list broadcasts still run.
    if (!payload?.guildId || !payload?.channelId) return;
    try {
      const guild = await client.guilds.fetch(payload.guildId);
      const channel = await guild.channels.fetch(payload.channelId);

      if (!channel || !channel.isTextBased()) return;

      const hasPreloadedSnapshot = Object.hasOwn(options, 'snapshot');
      const [lang, snapshot] = await Promise.all([
        getGuildLanguageFn(guild.id, { GuildConfigModel }),
        hasPreloadedSnapshot ? options.snapshot : findRosterSnapshot(payload.name),
      ]);
      const decision = resolveDecisionOutcome(rejected, result);

      const decisionPayload = {
        // Keep only the ping outside the card; all readable copy belongs to
        // the guild-language embed so the requester still gets notified.
        content: `<@${payload.requestedByUserId}>`,
        allowedMentions: { users: [payload.requestedByUserId] },
        embeds: [buildDecisionEmbed(payload, decision, lang, snapshot)],
        components: [],
      };

      if (payload.requestMessageId && 'messages' in channel) {
        try {
          const requestMessage = await channel.messages.fetch(payload.requestMessageId);
          await requestMessage.reply(decisionPayload);
          return;
        } catch (err) {
          console.warn('[list] Failed to reply on original request message, falling back to channel send:', err.message);
        }
      }

      await channel.send(decisionPayload);
    } catch (err) {
      console.warn('[list] Failed to notify requester in origin channel:', err.message);
    }
  }

  return {
    sendListAddApprovalToApprovers,
    sendBulkApprovalToApprovers,
    syncApproverDmMessages,
    notifyRequesterAboutDecision,
    findRosterSnapshot,
  };
}
