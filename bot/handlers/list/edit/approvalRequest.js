/**
 * handlers/list/edit/approvalRequest.js
 * Approval branch of /la-list edit, taken when shouldApplyListEditImmediately
 * returns false (a non-approver editing another user's entry, or moving an
 * entry into the global blacklist) · creates a PendingApproval doc
 * with kind="edit" and fans out the approval DM to approvers using
 * the SAME sendListAddApprovalToApprovers helper as /la-list add
 * (so the approver UX stays consistent across add + edit).
 */

import { connectDB } from '../../../db.js';
import PendingApproval from '../../../models/PendingApproval.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import { editAlert } from '../../../utils/interactionReplies.js';
import { getInteractionDisplayName } from '../../../utils/names.js';
import { t } from '../../../services/i18n/index.js';
import {
  buildDeliveryFailedAlert,
  buildListMutationPayload,
  deliverAndPersistApproval,
} from '../services/mutationFlow.js';

/**
 * Persist a /la-list edit request as a PendingApproval and fan out the
 * approval DM to every assigned approver.
 * @param {object} args - the edit-request context bag
 * @param {import('discord.js').Interaction} args.interaction
 * @param {Function} args.sendListAddApprovalToApprovers - reused
 *   approver DM broadcaster (handles both add + edit kinds)
 * @param {object} args.existing - the entry being edited
 * @param {'black'|'white'|'watch'} args.currentType
 * @param {string} args.targetType - destination list type
 *   · plus the rewritten payload fields (newReason, newRaid,
 *   newScope, newImage, additional_names, etc.)
 * @returns {Promise<void>}
 */
export async function sendListEditApprovalRequest({
  interaction,
  sendListAddApprovalToApprovers,
  existing,
  currentType,
  targetType,
  newReason,
  newRaid,
  newImageUrl,
  newImageRehost,
  newScope,
  editGuildDefaultScope,
  targetScope,
  additionalNames = [],
  changes,
  lang = 'en',
}) {
  const existingObj = existing.toObject?.() || existing;

  // Image fields for the approval payload: prefer rehosted refs over URL.
  // The command handler attempts newImageRehost once the edit passes its checks.
  const editImageFields = newImageUrl
    ? (newImageRehost
        ? { imageUrl: newImageRehost.freshUrl || '', imageMessageId: newImageRehost.messageId, imageChannelId: newImageRehost.channelId }
        : { imageUrl: newImageUrl, imageMessageId: '', imageChannelId: '' })
    : { imageUrl: existing.imageUrl || '', imageMessageId: existing.imageMessageId || '', imageChannelId: existing.imageChannelId || '' };

  const payload = buildListMutationPayload({
    interaction,
    requestedByDisplayName: getInteractionDisplayName(interaction),
    lang,
    action: 'edit',
    existingEntryId: String(existingObj._id),
    currentType,
    type: targetType,
    name: existing.name,
    reason: newReason || existing.reason,
    raid: newRaid || existing.raid,
    logsUrl: existing.logsUrl || '',
    additionalNames,
    ...editImageFields,
    // Persist the scope that approval routing evaluated, including list moves.
    scope: targetScope || newScope || existingObj.scope || editGuildDefaultScope,
  });

  // Each approver DM takes the edit title in that approver's language.
  const sent = await deliverAndPersistApproval({
    PendingApprovalModel: PendingApproval,
    guild: interaction.guild,
    payload,
    sendListAddApprovalToApprovers,
    connectDBFn: connectDB,
    logPrefix: '[list]',
  });

  if (!sent?.success) {
    await editAlert(interaction, buildDeliveryFailedAlert('dialogue.listEdit.approval.deliveryFailed', sent, lang));
    return;
  }

  // The request is saved and the approvers have it; a failed card edit now
  // is logged, so the member is not told to send it again.
  try {
    await editAlert(interaction, {
      kind: NoticeKind.DONE,
      title: t('dialogue.listEdit.approval.sent.title', lang),
      description: t('dialogue.listEdit.approval.sent.description', lang),
      fields: [{
        name: t('dialogue.listEdit.approval.sent.pending', lang, { count: changes.length }),
        value: changes.map((c) => `• ${c}`).join('\n').slice(0, 1024),
        inline: false,
      }],
    });
  } catch (err) {
    console.warn('[list] Edit request sent but its card could not be updated:', err.message);
  }
}
