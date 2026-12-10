import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { createArtistEmbed } from '../../../utils/artistVoice.js';

import {
  buildMultiaddTemplate,
  MULTIADD_MAX_ROWS,
} from '../../../services/multiadd/index.js';
import { COLORS } from '../../../utils/ui.js';
import { buildAlertEmbed, NoticeKind } from '../../../utils/alertEmbed.js';
import { escapeLinkBrackets, storedText } from '../../../utils/discordText.js';
import { t } from '../../../services/i18n/index.js';
import { listTypeIcon } from '../helpers.js';

export async function buildTemplateReply(lang = 'en') {
  const buffer = await buildMultiaddTemplate();
  const attachment = new AttachmentBuilder(buffer, {
    name: 'multiadd_template.xlsx',
    description: t('dialogue.multiadd.template.attachmentDescription', lang),
  });

  const templateEmbed = createArtistEmbed()
    .setTitle(`📋 ${t('dialogue.multiadd.template.title', lang)}`)
    .setDescription(t('dialogue.multiadd.template.description', lang, { count: MULTIADD_MAX_ROWS }))
    .setColor(COLORS.info)
    .addFields(
      {
        name: `✅ ${t('dialogue.multiadd.template.required', lang)}`,
        value: '`name` · `type` · `reason` · `raid`',
        inline: true,
      },
      {
        name: `🔹 ${t('dialogue.multiadd.template.optional', lang)}`,
        value: '`logs` · `image` · `scope`',
        inline: true,
      },
      {
        name: `💡 ${t('dialogue.multiadd.template.tips', lang)}`,
        value: t('dialogue.multiadd.template.tipsValue', lang),
        inline: false,
      }
    )
    .setFooter({
      text: t('dialogue.multiadd.template.footer', lang, { count: MULTIADD_MAX_ROWS }),
    });

  return {
    embeds: [templateEmbed],
    files: [attachment],
  };
}

export function buildNoValidRowsEmbed(errors, lang = 'en') {
  return buildAlertEmbed({
    kind: NoticeKind.INPUT,
    title: t('dialogue.multiadd.errors.noRows.title', lang),
    description: errors.length > 0
      ? errors.slice(0, 15).join('\n').slice(0, 4000)
      : t('dialogue.multiadd.errors.noRows.empty', lang),
    tip: t('dialogue.multiadd.errors.noRows.tip', lang),
  });
}

/**
 * Build the multiadd preview: the first 20 parsed rows, any validation
 * errors, and the confirm and cancel buttons.
 * @param {{rows: object[], errors: string[]}} parsed - the parsed sheet
 * @param {string} requestId - ID the confirm and cancel buttons carry
 * @param {string} [lang='en'] - reply language
 * @returns {{
 *   embeds: import('discord.js').EmbedBuilder[],
 *   components: import('discord.js').ActionRowBuilder[],
 * }} the preview message
 */
export function buildPreviewReply(parsed, requestId, lang = 'en') {
  const previewLines = parsed.rows.slice(0, 20).map((row, index) => {
    const reasonShort = storedText(row.reason, 50);
    const scopeTag = row.scope === 'server' ? ' `[S]`' : '';
    return `\`${String(index + 1).padStart(2, ' ')}.\` ${listTypeIcon(row.type)} **${escapeLinkBrackets(row.name)}**${scopeTag} · ${reasonShort}`;
  });
  if (parsed.rows.length > 20) {
    previewLines.push(`*${t('dialogue.multiadd.preview.more', lang, { count: parsed.rows.length - 20 })}*`);
  }

  const rowWord = (count) => t(`dialogue.multiadd.preview.${count === 1 ? 'rowOne' : 'rowMany'}`, lang);
  const headerLine = parsed.errors.length > 0
    ? t('dialogue.multiadd.preview.withErrors', lang, {
        valid: parsed.rows.length,
        validWord: rowWord(parsed.rows.length),
        errors: parsed.errors.length,
        errorWord: t(`dialogue.multiadd.preview.${parsed.errors.length === 1 ? 'errorOne' : 'errorMany'}`, lang),
      })
    : t('dialogue.multiadd.preview.ready', lang, { count: parsed.rows.length, rowWord: rowWord(parsed.rows.length) });

  const previewEmbed = createArtistEmbed()
    .setTitle(`📋 ${t('dialogue.multiadd.preview.title', lang, { count: parsed.rows.length, rowWord: rowWord(parsed.rows.length) })}`)
    .setDescription([headerLine, '', previewLines.join('\n')].join('\n').slice(0, 4096))
    .setColor(COLORS.info)
    .setFooter({ text: t('dialogue.multiadd.preview.sessionFooter', lang) })
    .setTimestamp();

  if (parsed.errors.length > 0) {
    const errText = parsed.errors.slice(0, 10).join('\n').slice(0, 1024);
    const suffix = parsed.errors.length > 10 ? `\n*${t('dialogue.multiadd.summary.more', lang, { count: parsed.errors.length - 10 })}*` : '';
    previewEmbed.addFields({
      name: `⚠️ ${t('dialogue.multiadd.preview.validationErrors', lang, { count: parsed.errors.length })}`,
      value: (errText + suffix).slice(0, 1024),
    });
  }

  const confirmRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`multiadd_confirm:${requestId}`)
      .setLabel(t('common.actions.confirmAddCompact', lang, { count: parsed.rows.length }))
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(`multiadd_cancel:${requestId}`)
      .setLabel(t('common.actions.cancel', lang))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('✖️')
  );

  return {
    embeds: [previewEmbed],
    components: [confirmRow],
  };
}

/**
 * Build the Retry + Cancel/Reject button row shown when Bible outages leave
 * retryable rows pending on a bulk add batch.
 * @param {object} options
 * @param {string} options.retryCustomId - button customId for retrying remaining rows
 * @param {string} options.dismissCustomId - button customId for cancelling/rejecting remaining rows
 * @param {string} options.dismissLabelKey - locale key for the dismiss button label
 * @param {number} options.dismissStyle - ButtonStyle for the dismiss button
 * @param {number} options.count - number of remaining retryable rows
 * @param {string} [options.lang='en'] - viewer locale
 * @returns {import('discord.js').ActionRowBuilder}
 */
export function buildMultiaddRetryRow({
  retryCustomId,
  dismissCustomId,
  dismissLabelKey,
  dismissStyle,
  count,
  lang = 'en',
}) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(retryCustomId)
      .setLabel(t('common.actions.retryRows', lang, { count }))
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🔄'),
    new ButtonBuilder()
      .setCustomId(dismissCustomId)
      .setLabel(t(dismissLabelKey, lang))
      .setStyle(dismissStyle)
      .setEmoji('✖️'),
  );
}
