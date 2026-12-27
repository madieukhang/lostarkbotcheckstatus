import { EmbedBuilder } from 'discord.js';

import GuildConfig from '../../models/GuildConfig.js';
import { getArtistFaceUrl, withHelpIcon } from '../../models/HelpIcon.js';
import {
  getGuildLanguage,
  getSupportedLanguages,
  t,
} from '../i18n/index.js';
import { COLORS } from '../../utils/ui.js';
import { channelLifecycleGuard } from './channelLifecycleGuard.js';
import { createPinnedWelcomeService } from './pinnedWelcome.js';

/**
 * The board pinned in the list-notify channel. The cleanup line is there only
 * while the 30-minute cleanup is on.
 * @param {string} lang
 * @param {{cleanupEnabled?: boolean}} [options]
 * @returns {EmbedBuilder}
 */
export function buildListNotifyWelcomeEmbed(lang, { cleanupEnabled = false } = {}) {
  const text = t('listNotifyWelcome', lang);
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(withHelpIcon('bell', text.title))
    .setThumbnail(getArtistFaceUrl())
    .setDescription(text.lead)
    .setFooter({ text: text.footer });
  if (cleanupEnabled) embed.addFields({ name: withHelpIcon('clean', text.cleanupName), value: text.cleanup });
  return embed;
}

export function createListNotifyWelcomeService({
  GuildConfigModel = GuildConfig,
  buildWelcomeEmbed = buildListNotifyWelcomeEmbed,
  getGuildLanguageFn = getGuildLanguage,
  channelGuard = channelLifecycleGuard,
  supportedLanguageCodes = getSupportedLanguages().map((entry) => entry.code),
  logger = console,
} = {}) {
  return createPinnedWelcomeService({
    GuildConfigModel,
    buildWelcomeEmbed: (lang, options) => buildWelcomeEmbed(lang, {
      cleanupEnabled: Boolean(options?.cleanupEnabled),
    }),
    getGuildLanguageFn,
    channelGuard,
    supportedLanguageCodes,
    messageIdField: 'listNotifyWelcomeMessageId',
    channelIdField: 'listNotifyWelcomeChannelId',
    logLabel: 'list-notify welcome',
    logger,
  });
}

const productionWelcomeService = createListNotifyWelcomeService();

export function postListNotifyWelcome(options) {
  return productionWelcomeService.postWelcome(options);
}

export function postListNotifyWelcomeLocked(options) {
  return productionWelcomeService.postWelcomeLocked(options);
}
