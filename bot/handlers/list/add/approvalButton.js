/**
 * handlers/list/add/approvalButton.js
 * Apply or reject pending add/edit requests using the shared approval lifecycle.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';

import { buildAlertEmbed, NoticeKind } from '../../../utils/alertEmbed.js';
import { t } from '../../../services/i18n/index.js';
import {
  buildApprovalRetryRow,
  buildDecidedApprovalPayload,
} from '../helpers.js';
import { createApprovalDecisionHandler, handleApprovalClaimError } from '../services/approvalInteraction.js';
import { handleApprovedEditRequest } from './editApproval.js';
import { createApprovalMessageUpdater } from '../services/approvals.js';
import { clearAutoProposalSchedule, stampAutoProposalRejection } from '../services/autoProposalState.js';
import { buildDuplicateApprovalEmbed } from '../duplicate-ui.js';
import { buildNoteHistoryButton } from '../notes/entryNotes.js';
import { statMapFromRosterCharacters } from '../trackedAltsRender.js';
import {
  clearBlacklistAutoUnanswered,
  clearSupportAutoUnanswered,
  stampBlacklistAutoRejectionCooldown,
  stampSupportAutoNearMissRejectionCooldown,
  stampSupportAutoRejectionCooldown,
} from '../../../services/whitelist-sup-auto/store.js';

/**
 * Build the Approve / Reject handler for single add and edit requests.
 * @param {object} deps
 * @param {Function} deps.syncApproverDmMessages - fan-out updates to
 *   every approver DM so the same decision view stays in sync
 * @param {Function} deps.executeListAddToDatabase - shared add executor
 * @param {Function} deps.broadcastListChange - guild-broadcast notifier
 * @param {Function} deps.notifyRequesterAboutDecision - notify the origin channel
 *   with the final outcome (approved / rejected / edited)
 * @param {Function} [deps.findRosterSnapshot] - roster snapshot by name, for
 *   the class icons on the duplicate and decided cards; without it they
 *   have none
 * @param {Function} [deps.onAutoWhitelistRejected] - stamps rejection cooldown
 *   when an approver rejects an auto-whitelist support proposal
 * @param {Function} [deps.onAutoWhitelistNearMissRejected] - stamps near-miss
 *   cooldown when an approver skips a near-miss proposal
 * @param {Function} [deps.onAutoWhitelistCleared] - clears any pending resend
 *   schedule when an approver accepts an auto-whitelist proposal
 * @param {Function} [deps.onAutoBlacklistRejected] - stamps the auto-blacklist
 *   cooldown when an approver skips a blacklist proposal
 * @param {Function} [deps.onAutoBlacklistCleared] - clears the auto-blacklist
 *   resend schedule when an approver accepts a blacklist proposal
 * @returns {Function} handleListAddApprovalButton(interaction)
 */
export function createListAddApprovalButtonHandler({
  syncApproverDmMessages,
  executeListAddToDatabase,
  broadcastListChange,
  notifyRequesterAboutDecision,
  findRosterSnapshot = async () => null,
  onAutoWhitelistRejected = stampSupportAutoRejectionCooldown,
  onAutoWhitelistNearMissRejected = stampSupportAutoNearMissRejectionCooldown,
  onAutoWhitelistCleared = clearSupportAutoUnanswered,
  onAutoBlacklistRejected = stampBlacklistAutoRejectionCooldown,
  onAutoBlacklistCleared = clearBlacklistAutoUnanswered,
}) {
  return createApprovalDecisionHandler(async ({ interaction, action, requestId, lang, payload, claim }) => {
    const isWatchlistApprove = action === 'listadd_approvewatch';
    const isApproveAction = action === 'listadd_approve' || isWatchlistApprove;
    const decisionPayload = isWatchlistApprove ? { ...payload, type: 'watch' } : payload;
    const updateApprovers = createApprovalMessageUpdater({
      interaction, payload: decisionPayload, lang, syncApproverDmMessages,
    });

    const buildProcessingPayload = (targetLang) => ({
      content: null,
      embeds: [buildAlertEmbed({
        kind: NoticeKind.PROGRESS,
        title: t('dialogue.approval.flow.processingTitle', targetLang),
        description: t(`dialogue.approval.flow.${isApproveAction ? 'processingApprove' : 'processingReject'}`, targetLang, { user: interaction.user.tag }),
      })],
      components: [buildApprovalRetryRow(action, requestId, targetLang)],
    });
    // The decision could not finish but the request is kept: the card offers
    // the same action again, and runClaimedApproval releases the lease.
    const buildRetryPayload = (detailFor) => (targetLang) => ({
      content: '',
      embeds: [buildAlertEmbed({
        kind: NoticeKind.FAILURE,
        ...t('dialogue.approval.flow.retryFailed', targetLang),
        fields: [{ name: t('dialogue.common.fields.details', targetLang), value: detailFor(targetLang), inline: false }],
      })],
      components: [buildApprovalRetryRow(action, requestId, targetLang)],
    });
    if (isApproveAction) {
      try {
        await updateApprovers(buildProcessingPayload);
      } catch (err) {
        // No decision has run yet. Clear processingAction so any button stays retryable.
        await claim.release({}, { clearDecision: true });
        throw err;
      }
    }

    if (!isApproveAction) {
      // Stamp cooldown and clear unanswered before deleting PendingApproval so
      // a concurrent resend run cannot slip into the gap between them.
      const [, snapshot] = await Promise.all([
        stampAutoProposalRejection(payload, {
          pass: onAutoWhitelistRejected,
          near: onAutoWhitelistNearMissRejected,
          black: onAutoBlacklistRejected,
        }),
        findRosterSnapshot(payload.name),
      ]);
      await claim.complete();
      const buildRejectedPayload = (targetLang) => buildDecidedApprovalPayload({
        client: interaction.client, payload, outcome: 'rejected', approver: interaction.user.tag, snapshot, lang: targetLang,
      });
      await updateApprovers(buildRejectedPayload, {
        alongside: () => notifyRequesterAboutDecision(payload, null, true, { snapshot }),
      });
      return;
    }

    try {
      // Edit approval · update/move existing entry by _id (not add new)
      if (payload.action === 'edit' && payload.existingEntryId) {
        await handleApprovedEditRequest({
          interaction,
          payload,
          syncApproverDmMessages,
          broadcastListChange,
          notifyRequesterAboutDecision,
          findRosterSnapshot,
          completeApproval: () => claim.complete(),
          beforeWrite: () => claim.assertOwned(),
          lang,
        });
        return;
      }

      const result = await executeListAddToDatabase(decisionPayload, { beforeWrite: () => claim.assertOwned() });

      // Duplicate found · show the comparison with the Add to history option
      if (!result.ok && result.isDuplicate) {
        const existing = result.existingEntry;
        const statMap = statMapFromRosterCharacters(await Promise.all([
          findRosterSnapshot(decisionPayload.name),
          findRosterSnapshot(existing.name),
        ]));
        const buildDuplicatePayload = (targetLang) => {
          // The custom id keeps its old name: the approval lease stores the
          // action string, and requests claimed under it must still resume.
          const overwriteRow = new ActionRowBuilder().addComponents([
            new ButtonBuilder().setCustomId(`listadd_overwrite:${requestId}`).setLabel(t('common.actions.addToHistory', targetLang)).setEmoji('📝').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`listadd_keep:${requestId}`).setLabel(t('common.actions.keepExisting', targetLang)).setStyle(ButtonStyle.Secondary),
            buildNoteHistoryButton(decisionPayload.type, existing, targetLang),
          ].filter(Boolean));
          return {
            content: null,
            embeds: [buildDuplicateApprovalEmbed(existing, decisionPayload, targetLang, statMap)],
            components: [overwriteRow],
          };
        };

        await updateApprovers(buildDuplicatePayload);
        // Publish the next controls while still holding the current decision;
        // only then release the request for the keep/overwrite phase.
        await claim.release(
          {
            duplicateEntryId: String(existing._id),
            ...(isWatchlistApprove ? { type: 'watch' } : {}),
          },
          { clearDecision: true },
        );
        // Don't delete PendingApproval · needed for overwrite flow
        return;
      }

      // A transient Bible failure decides nothing; keep the request for a retry.
      if (!result.ok && result.retryable) {
        await updateApprovers(buildRetryPayload((targetLang) => t('dialogue.search.bibleUnavailable.description', targetLang)));
        return;
      }

      // Clear any unanswered resend schedule alongside reading the refreshed
      // snapshot before deleting PendingApproval so neither a later removal
      // nor a terminal failure leaves a stale resend behind.
      const [, snapshot] = await Promise.all([
        clearAutoProposalSchedule(decisionPayload, { white: onAutoWhitelistCleared, black: onAutoBlacklistCleared }),
        findRosterSnapshot(decisionPayload.name),
      ]);
      // Success or non-duplicate error · clean up
      await claim.complete();
      const buildCompletedPayload = (targetLang) => buildDecidedApprovalPayload({
        client: interaction.client,
        payload: decisionPayload,
        outcome: result.ok ? 'approved' : 'returned',
        approver: interaction.user.tag,
        result: result.content,
        snapshot,
        lang: targetLang,
      });
      await updateApprovers(buildCompletedPayload, {
        alongside: () => notifyRequesterAboutDecision(decisionPayload, result, false, { snapshot }),
      });
    } catch (err) {
      if (await handleApprovalClaimError({ claim, interaction, error: err, lang, label: 'Decision' })) return;

      await updateApprovers(buildRetryPayload(() => `\`${err.message}\``));
    }
  });
}
