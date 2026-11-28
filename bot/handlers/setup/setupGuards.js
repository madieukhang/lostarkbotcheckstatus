import { ChannelType } from 'discord.js';

import { postAutoCheckWelcome } from '../../services/setup/autoCheckWelcome.js';
import { postListNotifyWelcome } from '../../services/setup/listNotifyWelcome.js';
import { checkBotPermissions } from '../../services/setup/channelPermissions.js';
import { resolveAutoCheckCleanupEnabled } from '../../services/setup/autoCheckCleanupPolicy.js';
import { channelBelongsToGuild } from '../../services/setup/guildBoundary.js';
import { NoticeKind } from '../../utils/alertEmbed.js';
import { editAlert } from '../../utils/interactionReplies.js';
import { t } from '../../services/i18n/index.js';

/**
 * Edit the deferred setup reply with a localized missing-option input notice.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 * @param {string} option - missing slash option name
 * @param {string} lang - reply language
 * @param {{editAlertFn?: Function}} [options]
 * @returns {Promise<void>}
 */
export async function reportMissingSetupOption(
  interaction,
  option,
  lang,
  { editAlertFn = editAlert } = {},
) {
  await editAlertFn(interaction, {
    kind: NoticeKind.INPUT,
    ...t('dialogue.setup.missingOption', lang, { option }),
  });
}

export async function requireSetupGuildTextChannel(
  interaction,
  lang,
  { editAlertFn = editAlert } = {},
) {
  const channel = interaction.options.getChannel('channel');
  if (!channel) {
    await reportMissingSetupOption(interaction, 'channel', lang, { editAlertFn });
    return null;
  }
  if (channel.type === ChannelType.GuildText) return channel;

  await editAlertFn(interaction, {
    kind: NoticeKind.INPUT,
    ...t('dialogue.common.wrongTextChannel', lang),
  });
  return null;
}

/**
 * Notice field listing the channel permissions the bot still lacks.
 * @param {string[]} missing - permission names from checkBotPermissions
 * @param {string} lang - reply language
 * @returns {{name: string, value: string, inline: boolean}} embed field
 */
export function missingPermissionsField(missing, lang) {
  return {
    name: t('dialogue.common.missingField', lang),
    value: missing.map((entry) => `• ${entry}`).join('\n'),
    inline: false,
  };
}

export async function reportMissingChannelPermissions(
  interaction,
  lang,
  channelId,
  missing,
  { editAlertFn = editAlert } = {},
) {
  await editAlertFn(interaction, {
    kind: NoticeKind.GUARD,
    ...t('dialogue.common.missingPermissions', lang, { channel: channelId }),
    fields: [missingPermissionsField(missing, lang)],
  });
}

/**
 * Check bot permissions on a channel and reply with the missing-permissions
 * guard notice when any required permission is absent.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 * @param {import('discord.js').GuildTextBasedChannel} channel
 * @param {object} permissionOptions - forwarded to checkBotPermissions
 * @param {string} lang - reply language
 * @param {{checkPermissionsFn?: Function, editAlertFn?: Function}} [deps]
 * @returns {Promise<boolean>} true when all required permissions are present
 */
export async function requireChannelPermissions(
  interaction,
  channel,
  permissionOptions,
  lang,
  { checkPermissionsFn = checkBotPermissions, editAlertFn = editAlert } = {},
) {
  const { ok, missing } = checkPermissionsFn(channel, interaction.guild, permissionOptions);
  if (ok) return true;
  await reportMissingChannelPermissions(interaction, lang, channel.id, missing, { editAlertFn });
  return false;
}

export async function resolveGuildTextChannel(interaction, channelId) {
  if (!channelId) return null;
  let channel = interaction.guild?.channels?.cache?.get(channelId) || null;
  if (!channel && interaction.guild?.channels?.fetch) {
    try {
      channel = await interaction.guild.channels.fetch(channelId);
    } catch {
      channel = null;
    }
  }
  return channel?.type === ChannelType.GuildText &&
    channelBelongsToGuild(channel, interaction.guild?.id)
    ? channel
    : null;
}

export async function resolveWelcomePinContext(
  interaction,
  guildConfig,
  {
    resolveChannelFn = resolveGuildTextChannel,
    checkPermissionsFn = checkBotPermissions,
    resolveCleanupFn = resolveAutoCheckCleanupEnabled,
    cleanupRequired = null,
  } = {},
) {
  const cleanupEnabled = resolveCleanupFn(guildConfig);
  const cleanupPermissionRequired = typeof cleanupRequired === 'boolean'
    ? cleanupRequired
    : cleanupEnabled;
  const channel = await resolveChannelFn(interaction, guildConfig?.autoCheckChannelId);
  const permissions = channel
    ? checkPermissionsFn(channel, interaction.guild, {
        cleanup: cleanupPermissionRequired,
        welcomePin: true,
      })
    : null;

  return { cleanupEnabled, channel, permissions };
}

export async function resolveListNotifyWelcomePinContext(
  interaction,
  guildConfig,
  {
    resolveChannelFn = resolveGuildTextChannel,
    checkPermissionsFn = checkBotPermissions,
  } = {},
) {
  const cleanupEnabled = guildConfig?.listNotifyCleanupEnabled === true;
  const channel = await resolveChannelFn(interaction, guildConfig?.listNotifyChannelId);
  const permissions = channel
    ? checkPermissionsFn(channel, interaction.guild, {
        cleanup: cleanupEnabled,
        welcomePin: true,
      })
    : null;

  return { cleanupEnabled, channel, permissions };
}

export async function postSetupWelcome(
  interaction,
  { channel, cleanupEnabled, configSet, forceCleanup = false },
  { postWelcomeFn = postAutoCheckWelcome } = {},
) {
  return postWelcomeFn({
    botUserId: interaction.client.user.id,
    channel,
    client: interaction.client,
    cleanupEnabled,
    ...(configSet ? { configSet } : {}),
    ...(forceCleanup ? { forceCleanup: true } : {}),
    guildId: interaction.guild.id,
  });
}

export async function postListNotifySetupWelcome(
  interaction,
  { channel, cleanupEnabled, configSet },
  { postWelcomeFn = postListNotifyWelcome } = {},
) {
  return postWelcomeFn({
    botUserId: interaction.client.user.id,
    channel,
    client: interaction.client,
    cleanupEnabled,
    ...(configSet ? { configSet } : {}),
    guildId: interaction.guild.id,
  });
}
