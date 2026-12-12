/**
 * handlers/list/auto-check.js
 * Listens for images, `check <names>`, or `roster <name>` messages in
 * designated channels and runs the shared blacklist/whitelist/watchlist check.
 *
 * Channel resolution (per message):
 *   1. Check GuildConfig in DB for this guild's autoCheckChannelId
 *   2. Fallback to AUTO_CHECK_CHANNEL_IDS env var (global)
 */

import { Events } from 'discord.js';
import config from '../../config.js';
import { getUserOcrMode } from '../../services/list-check/preferences.js';
import GuildConfig from '../../models/GuildConfig.js';
import {
  extractNamesFromImage,
  checkNamesAgainstLists,
  formatCheckResults,
  partitionListCheckResultsByVerification,
} from '../../services/list-check/service.js';
import { createNameSuggestionContext } from '../../services/roster/search.js';
import { getGuildConfig } from '../../utils/scope.js';
import { buildAlertEmbed, NoticeKind } from '../../utils/alertEmbed.js';
import { buildListCheckEmbed } from '../../utils/listCheckEmbed.js';
import { getGuildLanguage, t, tPick } from '../../services/i18n/index.js';
import { buildAutoCheckEvidenceRow, buildQueueFullAlert } from './check/index.js';
import { isAnalysisModeUnavailable } from './check/mode.js';
import { runRosterLookup } from '../roster/command.js';
import {
  claimAutoCheckMessage,
  completeAutoCheckMessage,
  resetMessageDedupeForTest,
  resolveAutoCheckRequest,
  userCooldowns,
} from './auto-check/parseAndDedupe.js';
import { createAutoCheckUi } from './auto-check/ui.js';
import {
  BUSY_REJECTION_NOTICE_KEYS,
  extractImageBatchNames,
  mergeUniqueNames,
  resetImageQueueForTest,
} from './auto-check/imageBatch.js';

export {
  parseAutoCheckText,
  parseAutoRosterText,
  claimAutoCheckMessage,
  completeAutoCheckMessage,
  isQuickAddCandidate,
} from './auto-check/parseAndDedupe.js';

/** Env-based channel set (global fallback) */
const envChannelSet = new Set(config.autoCheckChannelIds);

const AUTO_CHECK_MAX_BATCH_NAMES = 24;

/**
 * Wipe in-memory dedupe + cooldown state. Test seam only · lets each
 * test run start from a clean slate without restarting the module.
 * @returns {void}
 */
export function resetAutoCheckDedupeForTest() {
  resetMessageDedupeForTest();
  resetImageQueueForTest();
}

/**
 * Check if a channel is configured for auto-check
 * (either via DB GuildConfig or env var fallback).
 * @param {string} channelId
 * @param {string} guildId
 * @returns {Promise<boolean>}
 */
async function isAutoCheckChannel(channelId, guildId) {
  // DB config takes priority for this guild
  if (guildId) {
    try {
      const guildConfig = await getGuildConfig(guildId);
      if (guildConfig?.autoCheckChannelId) {
        return guildConfig.autoCheckChannelId === channelId;
      }
    } catch (err) {
      console.warn('[auto-check] Failed to query GuildConfig:', err.message);
    }
  }

  // Fallback to env var
  return envChannelSet.has(channelId);
}

/**
 * Build the MessageCreate handler for auto-check channels. Every `*Fn`
 * option replaces a service call so tests can run the handler offline.
 * @param {object} [deps]
 * @param {import('discord.js').Client} deps.client - bot client; its user id
 *   identifies the bot's own reactions
 * @param {Function} [deps.isAutoCheckChannelFn] - `(channelId, guildId) => Promise<boolean>`
 * @param {Function} [deps.getGuildLanguageFn] - resolves the guild's locale
 * @param {Function} [deps.getUserOcrModeFn] - resolves the sender's OCR mode
 * @param {Function} [deps.extractNamesFromImageFn] - OCR for one screenshot
 * @param {Function} [deps.checkNamesAgainstListsFn] - list check for typed or OCR names
 * @param {Function} [deps.formatCheckResultsFn] - formats results for the card
 * @param {Function} [deps.buildListCheckEmbedFn] - builds the result card
 * @param {Function} [deps.buildAutoCheckEvidenceRowFn] - builds the evidence button row
 * @param {Function} [deps.runRosterLookupFn] - runs a `roster <name>` request
 *   with `{name, guildId, lang, replyEditor}`; resolving to true marks the
 *   message ✅, false marks it ⚠️
 * @param {number} [deps.maxNames] - names checked per image or text request
 * @param {boolean} [deps.imageChecksEnabled] - whether screenshots are processed
 * @param {Function} [deps.waitFn] - `(delayMs) => Promise<void>` used while
 *   Gemini models cool down
 * @returns {(message: import('discord.js').Message) => Promise<void>} handler for one message
 */
export function createAutoCheckMessageHandler({
  client,
  isAutoCheckChannelFn = isAutoCheckChannel,
  getGuildLanguageFn = getGuildLanguage,
  getUserOcrModeFn = getUserOcrMode,
  extractNamesFromImageFn = extractNamesFromImage,
  checkNamesAgainstListsFn = checkNamesAgainstLists,
  formatCheckResultsFn = formatCheckResults,
  buildListCheckEmbedFn = buildListCheckEmbed,
  buildAutoCheckEvidenceRowFn = buildAutoCheckEvidenceRow,
  runRosterLookupFn = runRosterLookup,
  maxNames = config.listcheckMaxNames,
  imageChecksEnabled = Boolean(config.geminiApiKey),
  waitFn = (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
} = {}) {
  const {
    removeSearchReaction,
    sendRequestOutcome,
    rejectInvalidTextRequest,
    setProgressMessage,
    imageLimitLine,
    buildPartialImageWarning,
    rejectEmptyNames,
    buildAutoCheckComponents,
    rejectUnverifiedBatch,
  } = createAutoCheckUi({ client, buildAutoCheckEvidenceRowFn });

  async function processAutoCheckRequest(message, request, requestUi, lang) {
    if (request.rosterRequest) {
      const { name } = request.rosterRequest;
      if (!name) {
        await message.reply({ embeds: [buildAlertEmbed({
          kind: NoticeKind.INPUT,
          ...t('dialogue.roster.text.invalid', lang),
        })] });
        return;
      }
      await setProgressMessage(message, requestUi, lang, 'roster', [t('dialogue.roster.text.progress', lang, { name })]);
      const succeeded = await runRosterLookupFn({
        name,
        guildId: message.guild.id,
        lang,
        replyEditor: { edit: (payload) => requestUi.progressMsg.edit(payload) },
      });
      await message.react(succeeded ? '✅' : '⚠️').catch(() => {});
      return;
    }
    const startedAt = requestUi.startedAt;
    const inputKind = request.images.length > 0 ? 'image' : 'text';
    const attachmentDetail = request.images.length > 0
      ? ` attachments=${request.images.length}`
      : '';
    console.log(
      `[auto-check] ${inputKind} request${attachmentDetail}`
      + ` from ${message.author.tag} in #${message.channel.name}, processing...`,
    );
    if (await rejectInvalidTextRequest(message, request.textRequest, lang)) return;
    await message.react('🔍').catch(() => {});

    const suggestionContext = createNameSuggestionContext({
      maxNetworkLookups: config.listcheckSuggestionLookupBudget,
    });
    let names;
    let failedImages;
    if (request.images.length > 0) {
      ({ names, failedImages } = await extractImageBatchNames({
        message,
        request,
        requestUi,
        lang,
        suggestionContext,
        extractNamesFromImageFn,
        waitFn,
        setProgressMessage,
        imageLimitLine,
      }));
    } else {
      names = [];
      failedImages = [];
      mergeUniqueNames(names, request.textRequest.names, new Set());
    }

    if (names.length === 0) {
      await rejectEmptyNames(message, request, requestUi, lang, failedImages);
      return;
    }

    const effectiveMaxNames = request.images.length > 0
      ? Math.min(maxNames * request.images.length, AUTO_CHECK_MAX_BATCH_NAMES)
      : maxNames;
    const limitedNames = names.slice(0, effectiveMaxNames);
    await setProgressMessage(message, requestUi, lang, 'checking', [
      tPick(request.textRequest ? 'dialogue.check.text.progress' : 'dialogue.check.progress', lang, {
        count: limitedNames.length,
        word: t(`dialogue.check.${limitedNames.length === 1 ? 'nameOne' : 'nameMany'}`, lang),
      }),
      imageLimitLine(request, lang),
    ]);
    const checkedResults = await checkNamesAgainstListsFn(limitedNames, {
      guildId: message.guild.id,
      inputSource: request.images.length > 0 ? 'ocr' : 'text',
      suggestionCache: suggestionContext.cache,
      suggestionContext,
    });
    const { verified: results, unverified } = partitionListCheckResultsByVerification(checkedResults);
    if (results.length === 0) {
      await rejectUnverifiedBatch(
        message,
        request,
        requestUi.progressMsg,
        unverified.length,
        failedImages,
        lang,
      );
      return;
    }

    const { embed } = buildListCheckEmbedFn({
      results,
      formattedLines: formatCheckResultsFn(results, lang),
      limitedNamesCount: limitedNames.length,
      ignoredCount: names.length - limitedNames.length,
      unverifiedCount: unverified.length,
      maxNames: effectiveMaxNames,
      mode: 'auto',
      lang,
      elapsedMs: Date.now() - startedAt,
    });
    const partialWarning = buildPartialImageWarning(request, failedImages, lang);
    await requestUi.progressMsg.edit({
      content: null,
      embeds: [embed, partialWarning].filter(Boolean),
      components: buildAutoCheckComponents(results, lang),
    });
    await Promise.all([
      removeSearchReaction(message),
      message.react(failedImages.length > 0 ? '⚠️' : '✅').catch(() => {}),
    ]);
  }

  return async function handleAutoCheckMessage(message) {
    if (message.author.bot) return;
    if (!message.guild) return;
    const request = resolveAutoCheckRequest(message, { imageChecksEnabled });
    if (!request) return;
    if (!claimAutoCheckMessage(message.id)) return;
    let shouldRememberMessage = false;
    let lang = 'en';
    const requestUi = { progressMsg: null, startedAt: Date.now() };

    try {
      // Check if this channel is configured for auto-check
      const isActive = await isAutoCheckChannelFn(message.channelId, message.guild.id);
      if (!isActive) return;
      shouldRememberMessage = true;
      const [resolvedLang, ocrMode] = await Promise.all([
        getGuildLanguageFn(message.guild.id, { GuildConfigModel: GuildConfig }),
        request.images.length > 0 ? getUserOcrModeFn(message.author.id) : null,
      ]);
      lang = resolvedLang;

      if (request.images.length > 0) {
        // Snapshot the sender's choice before queueing; one batch never changes
        // models halfway through because the user toggled their preference.
        // Fall back to Daily when Analysis is disabled so auto-check keeps working.
        request.mode = isAnalysisModeUnavailable(ocrMode) ? 'daily' : ocrMode;
      } else {
        // Text-only checks remain rate-limited. Screenshot work is queued
        // instead, so rapid image messages are never silently discarded.
        if (userCooldowns.remainingMs(message.author.id) > 0) return;
        userCooldowns.mark(message.author.id);
      }
      await processAutoCheckRequest(message, request, requestUi, lang);
    } catch (err) {
      const busyNoticeKey = BUSY_REJECTION_NOTICE_KEYS[err?.code];
      if (busyNoticeKey) {
        shouldRememberMessage = false;
        console.warn(`[auto-check] ${err.message} Rejecting ${message.id}.`);
        await Promise.all([
          removeSearchReaction(message),
          message.react('⚠️').catch(() => {}),
        ]);
        await sendRequestOutcome(message, requestUi, {
          content: null,
          embeds: [buildAlertEmbed(buildQueueFullAlert(busyNoticeKey, err.limit, lang))],
          components: [],
        });
        return;
      }
      const errorText = err?.message || String(err);
      console.error('[auto-check] Error processing request:', errorText);
      await Promise.all([
        removeSearchReaction(message),
        message.react('❌').catch(() => {}),
      ]);
      await sendRequestOutcome(message, requestUi, {
        content: null,
        embeds: [buildAlertEmbed({
          kind: NoticeKind.FAILURE,
          ...t('dialogue.check.autoFailed', lang),
          fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${errorText}\``, inline: false }],
        })],
        components: [],
      });
    } finally {
      completeAutoCheckMessage(message.id, { processed: shouldRememberMessage });
    }
  };
}

/**
 * Set up the auto-check message listener.
 * @param {import('discord.js').Client} client
 */
export function setupAutoCheck(client) {
  if (!config.geminiApiKey) {
    console.log('[auto-check] GEMINI_API_KEY not set · screenshot OCR disabled; text check remains active.');
  }

  if (envChannelSet.size > 0) {
    console.log(`[auto-check] Env fallback channels: ${[...envChannelSet].join(', ')}`);
  }
  console.log('[auto-check] Listener active (checks DB GuildConfig + env fallback per message).');
  client.on(Events.MessageCreate, createAutoCheckMessageHandler({ client }));
}
