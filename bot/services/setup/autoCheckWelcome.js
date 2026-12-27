import { EmbedBuilder } from 'discord.js';

import GuildConfig from '../../models/GuildConfig.js';
import { getArtistFaceUrl, withHelpIcon } from '../../models/HelpIcon.js';
import { buildPageMenu } from '../help/pages.js';
import {
  getGuildLanguage,
  getSupportedLanguages,
  t,
} from '../i18n/index.js';
import { getVietnamDayKey } from './autoCheckCleanup.js';
import { channelLifecycleGuard } from './channelLifecycleGuard.js';
import {
  cleanupChannelMessages,
  formatCleanupFailureReasons,
} from './channelCleanup.js';
import { createPinnedWelcomeService } from './pinnedWelcome.js';
import { COLORS } from '../../utils/ui.js';

export const AUTO_CHECK_BOARD_MENU_ID = 'la-board:auto-check';
const MENU_PAGES = ['check', 'list', 'scope', 'roster', 'officer'];

/**
 * The board pinned in the auto-check channel. The cleanup line is there only
 * while the daily cleanup is on.
 * @param {string} lang
 * @param {{cleanupEnabled?: boolean}} [options]
 * @returns {EmbedBuilder}
 */
export function buildAutoCheckWelcomeEmbed(lang, { cleanupEnabled = false } = {}) {
  const text = t('autoCheckWelcome', lang);
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(withHelpIcon('image', text.title))
    .setThumbnail(getArtistFaceUrl())
    .setDescription([text.lead, ...text.examples].join('\n'))
    .addFields({ name: withHelpIcon('shield', text.verdictsName), value: text.verdicts.join('\n') })
    .setFooter({ text: text.footer });
  if (cleanupEnabled) embed.addFields({ name: withHelpIcon('clean', text.cleanupName), value: text.cleanup });
  return embed;
}

/**
 * The "see more" menu of that board. handleBoardMenuSelect answers it.
 * @param {string} lang
 * @returns {import('discord.js').ActionRowBuilder[]}
 */
export function buildAutoCheckWelcomeComponents(lang) {
  return [buildPageMenu({
    customId: AUTO_CHECK_BOARD_MENU_ID,
    placeholder: t('autoCheckWelcome.more', lang),
    pages: MENU_PAGES,
    lang,
  })];
}

export function createAutoCheckWelcomeService({
  GuildConfigModel = GuildConfig,
  buildWelcomeEmbed = buildAutoCheckWelcomeEmbed,
  getGuildLanguageFn = getGuildLanguage,
  cleanupMessages = cleanupChannelMessages,
  getCleanupDayKey = getVietnamDayKey,
  channelGuard = channelLifecycleGuard,
  supportedLanguageCodes = getSupportedLanguages().map((entry) => entry.code),
  logger = console,
} = {}) {
  async function beforeSend({ channel, options, outcome, pinState, stored }) {
    const forceCleanup = options.forceCleanup === true;
    const shouldRunInitialCleanup =
      options.cleanupEnabled &&
      outcome.pinScanSucceeded &&
      !outcome.hadOwnedWelcomePin;

    if (forceCleanup || shouldRunInitialCleanup) {
      outcome.cleanupAttempted = true;
      try {
        const cleanup = await cleanupMessages(channel, {
          protectedMessageIds: new Set([
            ...pinState.pinnedMessageIds,
            stored?.autoCheckWelcomeMessageId,
            ...channelGuard.getProtectedMessageIds(channel.id),
          ].filter(Boolean)),
        });
        outcome.cleanupDeleted = Number(cleanup?.deleted) || 0;
        outcome.cleanupFailed = Number(cleanup?.failed) || 0;
        outcome.cleanupTruncated = Boolean(cleanup?.truncated);
        outcome.cleanupFailureReasons = cleanup?.failureReasons || {};
        outcome.cleanupComplete = outcome.cleanupFailed === 0 && !outcome.cleanupTruncated;
        if (!outcome.cleanupComplete) {
          const failureSummary = formatCleanupFailureReasons(outcome.cleanupFailureReasons);
          logger.warn?.(
            '[auto-check welcome] cleanup incomplete: deleted=' + outcome.cleanupDeleted +
            ' failed=' + outcome.cleanupFailed +
            ' truncated=' + outcome.cleanupTruncated +
            (failureSummary ? ' errors=' + failureSummary : '')
          );
        }
      } catch (err) {
        outcome.cleanupFailed = 1;
        logger.warn?.('[auto-check welcome] cleanup failed:', err?.message || err);
      }
    }

    return outcome.cleanupComplete
      ? { lastAutoCheckCleanupKey: getCleanupDayKey() }
      : {};
  }

  const service = createPinnedWelcomeService({
    GuildConfigModel,
    buildWelcomeEmbed: (lang, options) => buildWelcomeEmbed(lang, {
      cleanupEnabled: Boolean(options?.cleanupEnabled),
    }),
    buildWelcomeComponents: buildAutoCheckWelcomeComponents,
    getGuildLanguageFn,
    channelGuard,
    supportedLanguageCodes,
    messageIdField: 'autoCheckWelcomeMessageId',
    channelIdField: 'autoCheckWelcomeChannelId',
    logLabel: 'auto-check welcome',
    logger,
    createOutcome: () => ({
      cleanupAttempted: false,
      cleanupComplete: false,
      cleanupDeleted: 0,
      cleanupFailed: 0,
      cleanupTruncated: false,
      cleanupFailureReasons: {},
    }),
    beforeSend,
  });

  return {
    postWelcome: service.postWelcome,
  };
}

const productionWelcomeService = createAutoCheckWelcomeService();

export function postAutoCheckWelcome(options) {
  return productionWelcomeService.postWelcome(options);
}
