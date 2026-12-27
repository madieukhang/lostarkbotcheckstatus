/**
 * handlers/meta/help.js
 * /la-help, its menu, and the "see more" menu of the channel boards. The
 * pages themselves are services/help/pages.js. Owner-server pages are left
 * out everywhere else (`config.ownerGuildId`).
 */

import { MessageFlags } from 'discord.js';

import config from '../../config.js';
import { connectDB } from '../../db.js';
import UserPreference from '../../models/UserPreference.js';
import { buildHelpEmbed, buildHelpMenu } from '../../services/help/pages.js';
import { getUserLanguage, resolveLocale } from '../../services/i18n/index.js';
import { deferEphemeralReply, editPayload, updatePayload } from '../../utils/interactionReplies.js';
import { resetSelectMenu } from '../../utils/selectMenu.js';

function helpPayload(interaction, pageKey, lang) {
  const isOwnerGuild = interaction.guild?.id === config.ownerGuildId;
  return {
    embeds: [buildHelpEmbed(pageKey, lang, isOwnerGuild)],
    components: [buildHelpMenu(lang, isOwnerGuild)],
  };
}

async function readUserLanguage(interaction) {
  await connectDB();
  return getUserLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });
}

export async function handleHelpCommand(interaction) {
  await deferEphemeralReply(interaction);
  const requested = interaction.options.getString('lang');
  const lang = requested ? resolveLocale(requested) : await readUserLanguage(interaction);
  await editPayload(interaction, helpPayload(interaction, undefined, lang));
}

export async function handleHelpSelect(interaction) {
  const lang = resolveLocale(interaction.customId.split(':')[2]);
  await updatePayload(interaction, helpPayload(interaction, interaction.values?.[0], lang));
}

/**
 * A page picked on a channel board: answered to the picker alone, in the
 * picker's language. The board's menu is cleared first, since Discord sends
 * nothing when the same entry is picked twice in a row.
 * @param {import('discord.js').StringSelectMenuInteraction} interaction
 * @param {{ readLanguage?: Function }} [deps]
 */
export async function handleBoardMenuSelect(interaction, { readLanguage = readUserLanguage } = {}) {
  await resetSelectMenu(interaction, interaction.customId);
  const lang = await readLanguage(interaction);
  await interaction.followUp({
    ...helpPayload(interaction, interaction.values?.[0], lang),
    flags: MessageFlags.Ephemeral,
  });
}
