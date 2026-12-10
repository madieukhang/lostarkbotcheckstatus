import { randomUUID } from 'node:crypto';

import { connectDB } from '../../../db.js';
import { parseMultiaddFile } from '../../../services/multiadd/index.js';
import { getInteractionDisplayName } from '../../../utils/names.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import {
  deferEphemeralReply,
  editAlert,
  editEmbed,
  editPayload,
} from '../../../utils/interactionReplies.js';
import UserPreference from '../../../models/UserPreference.js';
import { getUserLanguage, t } from '../../../services/i18n/index.js';
import {
  downloadMultiaddAttachment,
  validateMultiaddAttachment,
} from './attachment.js';
import { createMultiaddApprovalButtonHandler } from './approvalButton.js';
import { createMultiaddConfirmButtonHandler } from './confirmButton.js';
import {
  buildNoValidRowsEmbed,
  buildPreviewReply,
  buildTemplateReply,
} from './ui.js';

const MULTIADD_PENDING_TTL_MS = 5 * 60 * 1000;

export function createMultiaddHandlers({ client, services }) {
  const {
    sendBulkApprovalToApprovers,
    syncApproverDmMessages,
    broadcastBulkAdd,
    executeBulkMultiadd,
    buildBulkSummaryEmbed,
  } = services;

  const multiaddPending = new Map();

  function clearMultiaddPending(requestId) {
    const entry = multiaddPending.get(requestId);
    if (entry?.expiryTimer) clearTimeout(entry.expiryTimer);
    multiaddPending.delete(requestId);
  }

  function storeMultiaddPending(requestId, entry) {
    clearMultiaddPending(requestId);
    const expiryTimer = setTimeout(() => {
      multiaddPending.delete(requestId);
    }, MULTIADD_PENDING_TTL_MS);
    expiryTimer.unref?.();
    multiaddPending.set(requestId, { ...entry, expiryTimer });
  }

  async function handleTemplateAction(interaction, lang) {
    try {
      await editPayload(interaction, await buildTemplateReply(lang));
    } catch (err) {
      console.error('[multiadd] Template generation failed:', err);
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.multiadd.errors.template', lang),
        fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
      });
    }
  }

  async function handleFileAction(interaction, lang) {
    const file = interaction.options.getAttachment('file');
    const validationError = validateMultiaddAttachment(file, lang);
    if (validationError) {
      await editAlert(interaction, {
        kind: NoticeKind.INPUT,
        title: t('dialogue.multiadd.errors.invalidAttachment', lang),
        description: validationError,
      });
      return;
    }

    const download = await downloadMultiaddAttachment(file, lang);
    if (!download.ok) {
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        title: t('dialogue.multiadd.errors.download', lang),
        description: download.content,
      });
      return;
    }

    const parsed = await parseMultiaddFile(download.buffer);
    if (!parsed.ok) {
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.multiadd.errors.parse', lang),
        // Discord refuses an empty field value, so the field needs an error to show.
        fields: parsed.error ? [{ name: t('dialogue.common.fields.details', lang), value: `\`${parsed.error}\``, inline: false }] : [],
      });
      return;
    }

    if (parsed.rows.length === 0) {
      await editEmbed(interaction, buildNoValidRowsEmbed(parsed.errors, lang));
      return;
    }

    const requestId = randomUUID();
    await connectDB();
    storeMultiaddPending(requestId, {
      rows: parsed.rows,
      errors: parsed.errors,
      requesterId: interaction.user.id,
      requesterTag: interaction.user.tag,
      requesterName: interaction.user.username,
      requesterDisplayName: getInteractionDisplayName(interaction),
      guildId: interaction.guild.id,
      channelId: interaction.channelId,
    });

    await editPayload(interaction, buildPreviewReply(parsed, requestId, lang));
  }

  const actionHandlers = new Map([
    ['template', handleTemplateAction],
    ['file', handleFileAction],
  ]);

  async function handleListMultiaddCommand(interaction) {
    const action = interaction.options.getString('action', true);
    await deferEphemeralReply(interaction);
    const lang = await getUserLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });

    if (!interaction.guild) {
      await editAlert(interaction, {
        kind: NoticeKind.GUARD,
        ...t('dialogue.common.serverOnly', lang),
      });
      return;
    }

    await actionHandlers.get(action)(interaction, lang);
  }

  const sharedDeps = {
    client,
    multiaddPending,
    clearMultiaddPending,
    storeMultiaddPending,
    sendBulkApprovalToApprovers,
    syncApproverDmMessages,
    broadcastBulkAdd,
    executeBulkMultiadd,
    buildBulkSummaryEmbed,
  };

  return {
    handleListMultiaddCommand,
    handleMultiaddConfirmButton: createMultiaddConfirmButtonHandler(sharedDeps),
    handleMultiaddApprovalButton: createMultiaddApprovalButtonHandler(sharedDeps),
  };
}
