import { randomUUID } from 'node:crypto';

import { connectDB } from '../../../db.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import { editAlert, editAlertAfterSavedWrite, editEmbed } from '../../../utils/interactionReplies.js';
import { t } from '../../../services/i18n/index.js';
import { canChangeEntryWithoutApproval, isRequesterAutoApprover } from '../helpers.js';
import { attachNoteControls } from '../notes/pendingNotes.js';

export function buildListMutationPayload({
  requestId = randomUUID(),
  interaction = null,
  guildId = interaction?.guild?.id || '',
  channelId = interaction?.channelId || '',
  requester = interaction?.user,
  requestedByDisplayName = requester?.username || '',
  lang,
  createdAt = Date.now(),
  ...fields
}) {
  return {
    requestId,
    guildId,
    channelId,
    ...fields,
    requestedByUserId: requester?.id || '',
    requestedByTag: requester?.tag || '',
    requestedByName: requester?.username || '',
    requestedByDisplayName,
    ...(lang === undefined ? {} : { lang }),
    createdAt,
  };
}

export async function persistDeliveredApproval(PendingApprovalModel, payload, delivery) {
  return PendingApprovalModel.create({
    ...payload,
    approverIds: delivery.deliveredApproverIds,
    approverDmMessages: delivery.deliveredDmMessages,
  });
}

async function cleanupPlaceholderApproval(PendingApprovalModel, requestId, logPrefix) {
  if (!requestId || typeof PendingApprovalModel?.deleteOne !== 'function') return;
  await PendingApprovalModel.deleteOne({ requestId }).catch((err) => {
    console.warn(`${logPrefix} Failed to clean up placeholder approval:`, err?.message || err);
  });
}

/**
 * Persist a PendingApproval record before sending approver DMs so fast clicks
 * during peer DM delivery never fail as expired and a DB failure never leaves
 * orphan interactive DMs. Cleans up the placeholder if delivery fails, and
 * patches delivered DM references once DMs are sent. Falls back to post-send
 * persistence when an injected sender does not invoke `options.beforeDeliver`.
 *
 * @param {object} options
 * @param {object} options.PendingApprovalModel
 * @param {object} options.guild
 * @param {object} options.payload
 * @param {Function} options.sendListAddApprovalToApprovers
 * @param {object} [options.sendOptions]
 * @param {Function|null} [options.connectDBFn]
 * @param {Function} [options.persistDeliveredApprovalFn]
 * @param {Function|null} [options.onDelivered]
 * @param {string} [options.logPrefix='[list]']
 * @returns {Promise<object>} delivery result
 */
export async function deliverAndPersistApproval({
  PendingApprovalModel,
  guild,
  payload,
  sendListAddApprovalToApprovers,
  sendOptions = {},
  connectDBFn = null,
  persistDeliveredApprovalFn = persistDeliveredApproval,
  onDelivered = null,
  logPrefix = '[list]',
}) {
  let prePersisted = false;
  let delivery;
  try {
    delivery = await sendListAddApprovalToApprovers(guild, payload, {
      ...sendOptions,
      beforeDeliver: async ({ approverIds }) => {
        if (connectDBFn) await connectDBFn();
        await PendingApprovalModel.create({
          ...payload,
          approverIds,
          approverDmMessages: [],
        });
        prePersisted = true;
      },
    });
  } catch (err) {
    if (prePersisted) {
      await cleanupPlaceholderApproval(PendingApprovalModel, payload?.requestId, logPrefix);
    }
    throw err;
  }

  if (!delivery?.success) {
    if (prePersisted) {
      await cleanupPlaceholderApproval(PendingApprovalModel, payload?.requestId, logPrefix);
    }
    return delivery;
  }

  await onDelivered?.(delivery);

  if (prePersisted) {
    if (typeof PendingApprovalModel?.updateOne === 'function') {
      await PendingApprovalModel.updateOne(
        { requestId: payload.requestId },
        {
          $set: {
            approverIds: delivery.deliveredApproverIds,
            approverDmMessages: delivery.deliveredDmMessages,
          },
        },
      ).catch((err) => {
        console.warn(`${logPrefix} Approval DMs sent, but saving DM references failed:`, err?.message || err);
      });
    }
    return delivery;
  }

  if (connectDBFn) await connectDBFn();
  await persistDeliveredApprovalFn(PendingApprovalModel, payload, delivery);
  return delivery;
}

/**
 * Build the failure notice for a request no approver received.
 * @param {string} copyKey - locale key holding the title, description and tip
 * @param {{reason?: string}} delivery - sendListAddApprovalToApprovers result
 * @param {string} lang - reply language
 * @returns {object} buildAlertEmbed options; the delivery reason, when known,
 *   becomes the detail field
 */
export function buildDeliveryFailedAlert(copyKey, delivery, lang) {
  return {
    kind: NoticeKind.FAILURE,
    ...t(copyKey, lang),
    fields: [{
      name: t('dialogue.common.fields.details', lang),
      value: delivery?.reason ? `\`${delivery.reason}\`` : '',
      inline: false,
    }],
  };
}

/**
 * Show a list-add result on the deferred reply: its embeds when it has any,
 * otherwise its content as a done or input notice.
 *
 * @param {object} interaction - the deferred interaction to answer
 * @param {object} result - executor result with `ok`, `content`, `embeds`
 *   and `components`
 * @param {object} [deps] - injectable reply helpers for tests
 * @returns {Promise<unknown>} the reply helper's result
 */
export async function renderListAddExecutionResult(
  interaction,
  result,
  {
    editEmbedFn = editEmbed,
    editAlertFn = editAlert,
  } = {},
) {
  if ((result.embeds?.length ?? 0) > 0) {
    return editEmbedFn(interaction, result.embeds, {
      content: null,
      components: result.components ?? [],
    });
  }

  return editAlertFn(interaction, {
    kind: result.ok ? NoticeKind.DONE : NoticeKind.INPUT,
    description: result.content,
  }, {
    content: null,
    components: result.components ?? [],
  });
}

/**
 * Execute the shared decision boundary for a list-add mutation.
 *
 * Officers and server-scoped blacklist writes execute immediately. Every other
 * request must be delivered to at least one approver before it is persisted.
 * A server-scoped request that finds a duplicate the requester did not add in
 * this server also goes to approval, since its note controls would change
 * that entry.
 * Surface-specific copy stays in the caller's callbacks, so the approval
 * contract carries no UI of its own.
 * After the write succeeds, or the request is saved for approval, a failure
 * to show the confirmation card, or of `onQueued`, is logged and answered with
 * a plain notice that the write is saved, and does not throw. A failure to show
 * a refused write (`result.ok` false) still throws.
 *
 * @param {object} options - the `...Fn` options are injectable dependencies
 *   for tests
 * @param {object} options.interaction - the deferred interaction to answer
 * @param {object} options.payload - list-add payload from buildListMutationPayload
 * @param {string} options.lang - reply language
 * @param {object} options.PendingApprovalModel - the model the delivered
 *   approval is saved to
 * @param {Function} options.executeListAddToDatabase - writes the entry and
 *   reports isDuplicate and existingEntry
 * @param {Function} options.sendListAddApprovalToApprovers - DMs the approvers
 * @param {Function} [options.onDeliveryFailed] - called when no approver got the DM
 * @param {Function} [options.onQueued] - called after the pending approval is saved
 * @returns {Promise<{status: 'executed', result: object}|{status: 'delivery-failed'|'queued', delivery: object}>}
 */
export async function submitListMutation({
  interaction,
  payload,
  lang,
  PendingApprovalModel,
  sendListAddApprovalToApprovers,
  executeListAddToDatabase,
  onDeliveryFailed = null,
  onQueued = null,
  connectDBFn = connectDB,
  isRequesterAutoApproverFn = isRequesterAutoApprover,
  renderExecutionResultFn = renderListAddExecutionResult,
}) {
  const autoApproved =
    isRequesterAutoApproverFn(payload.requestedByUserId)
    || payload.scope === 'server';

  if (autoApproved) {
    const result = await executeListAddToDatabase(payload);
    const needsApproval = result.isDuplicate
      && !canChangeEntryWithoutApproval(payload, result.existingEntry, isRequesterAutoApproverFn);
    if (!needsApproval) {
      try {
        await renderExecutionResultFn(interaction, attachNoteControls(result, payload, lang));
      } catch (err) {
        // The entry is already written, so only a render failure of a
        // refusal still counts as a failed submission.
        if (!result.ok) throw err;
        console.warn('[list] Add result card failed after the write:', err.message);
        await editAlertAfterSavedWrite(interaction, t('dialogue.common.savedCardFailed', lang));
      }
      return { status: 'executed', result };
    }
  }

  const delivery = await deliverAndPersistApproval({
    PendingApprovalModel,
    guild: interaction.guild,
    payload,
    sendListAddApprovalToApprovers,
    connectDBFn,
    logPrefix: '[list]',
  });
  if (!delivery?.success) {
    await onDeliveryFailed?.(delivery);
    return { status: 'delivery-failed', delivery };
  }

  try {
    await onQueued?.(delivery);
  } catch (err) {
    // The approvers were messaged and the request is saved; the request stays queued.
    console.warn('[list] Queued card failed after the request was saved:', err.message);
    await editAlertAfterSavedWrite(interaction, t('dialogue.common.queuedCardFailed', lang));
  }
  return { status: 'queued', delivery };
}
