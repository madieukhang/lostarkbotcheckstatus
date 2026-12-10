/**
 * handlers/list/add/approvalEdit.js
 * Approver-side Edit button and modal on single approval DM cards.
 * Lets assigned approvers edit the reason and attach or replace an evidence
 * screenshot before approving, then redraws every approver's DM in place.
 */

import {
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import { connectDB } from '../../../db.js';
import PendingApproval from '../../../models/PendingApproval.js';
import UserPreference from '../../../models/UserPreference.js';
import { LIST_REASON_MAX_LENGTH } from '../../../models/listEntrySchema.js';
import { getUserLanguage, t } from '../../../services/i18n/index.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import { buildImageQuotaAlert, takeEvidenceUploads } from '../../../utils/evidenceQuota.js';
import { rehostImage } from '../../../utils/imageRehost.js';
import {
  deferUpdate,
  followUpAlert,
  replyAlert,
} from '../../../utils/interactionReplies.js';
import { getInteractionDisplayName } from '../../../utils/names.js';
import {
  buildListAddApprovalEmbed,
  isAutoWhitelistRequest,
} from '../helpers.js';
import {
  buildListAddApprovalActionRow,
  createApprovalMessageUpdater,
} from '../services/approvals.js';
import { buildApprovalAccessAlert } from '../services/approvalInteraction.js';
import {
  PENDING_APPROVAL_ACCESS,
  resolvePendingApprovalAccess,
  isAwaitingDecision,
} from '../services/pendingApprovalAccess.js';

export const APPROVAL_EDIT_IDS = Object.freeze({
  buttonPrefix: 'listadd_edit:',
  modalPrefix: 'listadd_edit_modal:',
  reason: 'approval_edit_reason',
  image: 'approval_edit_image',
});

// Single approval requests only; bulk batches have no shared reason or evidence.
const SINGLE_APPROVAL_FILTER = Object.freeze({
  action: { $in: ['add', 'edit', null] },
});

const MODAL_TITLE_LIMIT = 45;

// A request waiting on the duplicate keep or add-to-history choice counts as
// busy: an edit would redraw that card back to a pending approval card.
function isApprovalBusy(payload, nowMs) {
  if (payload?.processingAction || payload?.duplicateEntryId) return true;
  if (!payload?.processingUntil) return false;
  return new Date(payload.processingUntil).getTime() > nowMs;
}

const submittedText = (fields, id) => (
  fields?.fields?.has(id) ? String(fields.getTextInputValue(id) ?? '').trim() : ''
);

const submittedFile = (fields, id) => (
  fields?.fields?.has(id) ? fields.getUploadedFiles(id)?.first() ?? null : null
);

/**
 * Build the 2-slot modal that edits a pending approval's reason and optional
 * evidence screenshot. Member requests pre-fill their current reason; unedited
 * auto-whitelist proposals start blank so approvers can attach an image alone
 * or type a short note without clearing the generated summary first.
 * @param {object} payload - pending approval document
 * @param {string} [lang='en'] - approver language
 * @returns {ModalBuilder}
 */
export function buildApprovalEditModal(payload, lang = 'en') {
  const shouldPrefillReason = !isAutoWhitelistRequest(payload) || Boolean(payload.reasonEdited);
  const initialReason = shouldPrefillReason
    ? String(payload.reason || '').slice(0, LIST_REASON_MAX_LENGTH)
    : '';
  const reasonInput = new TextInputBuilder()
    .setCustomId(APPROVAL_EDIT_IDS.reason)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setPlaceholder(t('dialogue.approval.editModal.reasonPlaceholder', lang))
    .setMaxLength(LIST_REASON_MAX_LENGTH);
  if (initialReason) reasonInput.setValue(initialReason);

  const hasEvidence = Boolean(payload.imageMessageId || payload.imageUrl);
  const imageUpload = new FileUploadBuilder()
    .setCustomId(APPROVAL_EDIT_IDS.image)
    .setRequired(false)
    .setMinValues(0)
    .setMaxValues(1);

  return new ModalBuilder()
    .setCustomId(`${APPROVAL_EDIT_IDS.modalPrefix}${payload.requestId}`)
    .setTitle(t('dialogue.approval.editModal.title', lang, { name: payload.name }).slice(0, MODAL_TITLE_LIMIT))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(t('dialogue.approval.editModal.reasonLabel', lang))
        .setTextInputComponent(reasonInput),
      new LabelBuilder()
        .setLabel(t(`dialogue.approval.editModal.${hasEvidence ? 'imageReplaceLabel' : 'imageLabel'}`, lang))
        .setFileUploadComponent(imageUpload),
    );
}

function validateEditSubmit({ submittedReason, uploadedImage, reasonChanged, hasNewImage, lang }) {
  const rules = [
    {
      invalid: () => submittedReason.length > LIST_REASON_MAX_LENGTH,
      alert: () => ({
        kind: NoticeKind.INPUT,
        ...t('dialogue.listAdd.command.reasonTooLong', lang, { max: LIST_REASON_MAX_LENGTH }),
      }),
    },
    {
      invalid: () => Boolean(uploadedImage?.contentType && !uploadedImage.contentType.startsWith('image/')),
      alert: () => ({
        kind: NoticeKind.INPUT,
        ...t('dialogue.listAdd.command.invalidImage', lang, { type: uploadedImage.contentType }),
      }),
    },
    {
      invalid: () => !reasonChanged && !hasNewImage,
      alert: () => ({
        kind: NoticeKind.EMPTY,
        ...t('dialogue.approval.editModal.noChanges', lang),
      }),
    },
  ];
  const violation = rules.find(({ invalid }) => invalid());
  return violation ? violation.alert() : null;
}

/**
 * Build the Edit button and modal-submit handlers for single approval DMs.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - Discord client for guild lookup and image archive
 * @param {Function} deps.syncApproverDmMessages - fan-out updater for sibling approver DMs
 * @param {Function} [deps.findRosterSnapshot] - cached RosterSnapshot lookup for card redraws
 * @param {object} [deps.PendingApprovalModel] - mongoose model override for tests
 * @param {object} [deps.UserPreferenceModel] - mongoose model override for tests
 * @param {Function} [deps.rehostImageFn] - image archive helper
 * @param {Function} [deps.takeEvidenceUploadsFn] - per-user upload rate limiter
 * @param {Function} [deps.now] - clock returning epoch milliseconds
 * @returns {{handleListAddEditButton: Function, handleListAddEditModal: Function}}
 */
export function createListAddEditHandlers({
  client,
  syncApproverDmMessages,
  findRosterSnapshot = async () => null,
  PendingApprovalModel = PendingApproval,
  UserPreferenceModel = UserPreference,
  rehostImageFn = rehostImage,
  takeEvidenceUploadsFn = takeEvidenceUploads,
  now = Date.now,
}) {
  async function loadEditableRequest(requestId, userId) {
    await connectDB();
    const [lang, access] = await Promise.all([
      getUserLanguage(userId, { UserPreferenceModel }),
      resolvePendingApprovalAccess({
        PendingApprovalModel,
        requestId,
        approverId: userId,
        filters: SINGLE_APPROVAL_FILTER,
      }),
    ]);
    if (!access.payload) {
      return { lang, payload: null, denial: buildApprovalAccessAlert(access.status, lang) };
    }
    if (isApprovalBusy(access.payload, now())) {
      return {
        lang,
        payload: null,
        denial: buildApprovalAccessAlert(PENDING_APPROVAL_ACCESS.processing, lang),
      };
    }
    return { lang, payload: access.payload, denial: null };
  }

  // Opening a modal must be the first response to the button click, so never defer first.
  async function handleListAddEditButton(interaction) {
    const requestId = interaction.customId.slice(APPROVAL_EDIT_IDS.buttonPrefix.length);
    const { lang, payload, denial } = await loadEditableRequest(requestId, interaction.user.id);
    if (denial) {
      await replyAlert(interaction, denial);
      return;
    }
    await interaction.showModal(buildApprovalEditModal(payload, lang));
  }

  async function handleListAddEditModal(interaction) {
    const requestId = interaction.customId.slice(APPROVAL_EDIT_IDS.modalPrefix.length);
    await deferUpdate(interaction);

    const { lang, payload, denial } = await loadEditableRequest(requestId, interaction.user.id);
    if (denial) {
      await followUpAlert(interaction, denial);
      return;
    }

    const submittedReason = submittedText(interaction.fields, APPROVAL_EDIT_IDS.reason);
    const uploadedImage = submittedFile(interaction.fields, APPROVAL_EDIT_IDS.image);
    const currentReason = String(payload.reason || '').trim();
    const reasonChanged = Boolean(submittedReason) && submittedReason !== currentReason;
    const hasNewImage = Boolean(uploadedImage?.url);

    const validationAlert = validateEditSubmit({
      submittedReason,
      uploadedImage,
      reasonChanged,
      hasNewImage,
      lang,
    });
    if (validationAlert) {
      await followUpAlert(interaction, validationAlert);
      return;
    }

    const editorName = getInteractionDisplayName(interaction);
    let rehostResult = null;
    if (hasNewImage) {
      if (!takeEvidenceUploadsFn(interaction.user.id, 1)) {
        await followUpAlert(interaction, buildImageQuotaAlert(lang));
        return;
      }
      rehostResult = await rehostImageFn(uploadedImage.url, client, {
        entryName: payload.name,
        addedBy: editorName,
        listType: payload.type || '',
        pending: true,
      });
    }

    const patch = {
      editedByUserId: interaction.user.id,
      editedByDisplayName: editorName,
      ...(reasonChanged ? { reason: submittedReason, reasonEdited: true } : {}),
      ...(hasNewImage
        ? {
            imageUrl: rehostResult?.freshUrl || uploadedImage.url,
            imageMessageId: rehostResult?.messageId || '',
            imageChannelId: rehostResult?.channelId || '',
          }
        : {}),
    };

    // Guard against another approver claiming or completing the request while the modal was open.
    const nowDate = new Date(now());
    const updated = await PendingApprovalModel.findOneAndUpdate(
      {
        ...SINGLE_APPROVAL_FILTER,
        requestId,
        approverIds: interaction.user.id,
        processingAction: { $in: [null, ''] },
        duplicateEntryId: { $in: [null, ''] },
        $or: [{ processingUntil: null }, { processingUntil: { $lte: nowDate } }],
      },
      { $set: patch },
      { returnDocument: 'after' },
    ).lean();

    if (!updated) {
      const current = await resolvePendingApprovalAccess({
        PendingApprovalModel,
        requestId,
        approverId: interaction.user.id,
        filters: SINGLE_APPROVAL_FILTER,
      });
      const status = current.payload ? PENDING_APPROVAL_ACCESS.processing : current.status;
      await followUpAlert(interaction, buildApprovalAccessAlert(status, lang));
      return;
    }

    const guild = client?.guilds?.cache?.get(updated.guildId)
      ?? { name: updated.guildId || updated.requestedByDisplayName || 'Auto-whitelist' };
    const snapshot = await Promise.resolve(findRosterSnapshot(updated.name)).catch((err) => {
      console.warn('[list] Snapshot lookup after approval edit failed (non-fatal):', err?.message || err);
      return null;
    });
    // The snapshot read leaves time for another approver to decide.
    if (!(await isAwaitingDecision(PendingApprovalModel, requestId, new Date(now())))) return;
    const buildUpdatedMessage = (targetLang) => ({
      content: null,
      embeds: [buildListAddApprovalEmbed(guild, updated, { snapshot, lang: targetLang })],
      components: [buildListAddApprovalActionRow(updated, targetLang)],
    });
    const updateApprovers = createApprovalMessageUpdater({
      interaction,
      payload: updated,
      lang,
      syncApproverDmMessages,
    });
    await updateApprovers(buildUpdatedMessage);
  }

  return {
    handleListAddEditButton,
    handleListAddEditModal,
  };
}
