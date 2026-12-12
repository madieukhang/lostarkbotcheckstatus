/**
 * handlers/list/auto-check/ui.js
 * Progress, rejection, partial-image warning, reaction cleanup, and result
 * action-row builders for auto-check message handling.
 */

import { buildAlertEmbed, NoticeKind } from '../../../utils/alertEmbed.js';
import { t } from '../../../services/i18n/index.js';
import { buildQuickAddRow } from '../quickadd/index.js';
import {
  AUTO_CHECK_MAX_IMAGES,
  isQuickAddCandidate,
} from './parseAndDedupe.js';

/**
 * Build the message UI helpers bound to one Discord client and evidence-row builder.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - bot client; its user id identifies bot reactions
 * @param {Function} deps.buildAutoCheckEvidenceRowFn - builds the evidence detail select row
 * @returns {{
 *   removeSearchReaction: Function,
 *   sendRequestOutcome: Function,
 *   rejectInvalidTextRequest: Function,
 *   setProgressMessage: Function,
 *   imageLimitLine: Function,
 *   buildPartialImageWarning: Function,
 *   rejectEmptyNames: Function,
 *   buildAutoCheckComponents: Function,
 *   rejectUnverifiedBatch: Function,
 * }}
 */
export function createAutoCheckUi({ client, buildAutoCheckEvidenceRowFn }) {
  async function removeSearchReaction(message) {
    await message.reactions.cache.get('🔍')?.users.remove(client.user.id).catch(() => {});
  }

  async function sendRequestOutcome(message, requestUi, payload) {
    const send = requestUi.progressMsg ? requestUi.progressMsg.edit(payload) : message.reply(payload);
    // The outcome is the last card the user sees; when Discord refuses it the
    // progress card stays up, so the refusal is logged rather than dropped.
    await send.catch((err) => console.warn('[auto-check] outcome card could not be shown:', err?.message || String(err)));
  }

  async function rejectInvalidTextRequest(message, textRequest, lang) {
    if (!textRequest || textRequest.invalidTokens.length === 0) return false;
    const tokens = textRequest.invalidTokens
      .slice(0, 5)
      .map((token) => `\`${String(token).slice(0, 40)}\``)
      .join(' · ');
    await message.reply({
      embeds: [buildAlertEmbed({
        kind: NoticeKind.INPUT,
        ...t('dialogue.check.text.invalid', lang),
        fields: [{ name: t('dialogue.common.fields.unreadable', lang), value: tokens, inline: false }],
      })],
    });
    await removeSearchReaction(message);
    return true;
  }

  // `stage` names the step under dialogue.check.progressTitles; the lines
  // carry the live counts below it.
  async function setProgressMessage(message, requestUi, lang, stage, lines) {
    const payload = {
      content: null,
      embeds: [buildAlertEmbed({
        kind: NoticeKind.PROGRESS,
        title: t(`dialogue.check.progressTitles.${stage}`, lang),
        description: lines.filter(Boolean).join('\n'),
      })],
      components: [],
    };
    if (requestUi.progressMsg) {
      await requestUi.progressMsg.edit(payload);
      return requestUi.progressMsg;
    }
    requestUi.progressMsg = await message.reply(payload);
    return requestUi.progressMsg;
  }

  function imageLimitLine(request, lang) {
    if (!request.ignoredImageCount) return null;
    return t('dialogue.check.imageIgnored', lang, {
      count: request.ignoredImageCount,
      limit: AUTO_CHECK_MAX_IMAGES,
    });
  }

  function buildPartialImageWarning(request, failedImages, lang) {
    if (failedImages.length === 0) return null;
    return buildAlertEmbed({
      kind: NoticeKind.PARTIAL,
      ...t('dialogue.check.partialImages', lang, {
        failed: failedImages.length,
        count: request.images.length,
      }),
      fields: [{
        name: t('dialogue.common.fields.unreadImages', lang),
        value: failedImages.map(({ index }) => `#${index}`).join(', '),
        inline: true,
      }],
    });
  }

  async function rejectEmptyNames(message, request, requestUi, lang, failedImages = []) {
    // Empty text is input to fix; an image with no names is an empty result.
    const alert = request.textRequest
      ? { kind: NoticeKind.INPUT, ...t('dialogue.check.text.empty', lang) }
      : { kind: NoticeKind.EMPTY, ...t('dialogue.check.noNames', lang) };
    const partialWarning = buildPartialImageWarning(request, failedImages, lang);
    const payload = {
      content: null,
      embeds: [buildAlertEmbed(alert), partialWarning].filter(Boolean),
      components: [],
    };
    if (requestUi.progressMsg) await requestUi.progressMsg.edit(payload);
    else await message.reply(payload);
    await removeSearchReaction(message);
  }

  function buildAutoCheckComponents(results, lang) {
    return [
      buildQuickAddRow(results.filter(isQuickAddCandidate), lang),
      buildAutoCheckEvidenceRowFn(results, lang),
    ].filter(Boolean);
  }

  async function rejectUnverifiedBatch(
    message,
    request,
    progressMsg,
    unverifiedCount,
    failedImages,
    lang,
  ) {
    const partialWarning = buildPartialImageWarning(request, failedImages, lang);
    await progressMsg.edit({
      content: null,
      embeds: [buildAlertEmbed({
        kind: NoticeKind.EMPTY,
        ...t('dialogue.check.noVerifiedNames', lang, { count: unverifiedCount }),
      }), partialWarning].filter(Boolean),
      components: [],
    });
    await removeSearchReaction(message);
    await message.react('⚠️').catch(() => {});
  }

  return {
    removeSearchReaction,
    sendRequestOutcome,
    rejectInvalidTextRequest,
    setProgressMessage,
    imageLimitLine,
    buildPartialImageWarning,
    rejectEmptyNames,
    buildAutoCheckComponents,
    rejectUnverifiedBatch,
  };
}
