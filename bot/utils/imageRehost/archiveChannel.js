/**
 * utils/imageRehost/archiveChannel.js
 * Discord evidence-channel resolution, archive upload with audit embed,
 * and fresh signed-URL probing shared by archive-write and display-heal flows.
 */

import { AttachmentBuilder } from 'discord.js';
import config from '../../config.js';
import { getGuildConfig } from '../scope.js';
import { AlertSeverity, buildAlertEmbed } from '../alertEmbed.js';
import { isKnownArchiveMessage } from '../evidenceStore.js';

/**
 * Resolve the configured evidence channel ID, or null if not configured.
 * Always reads from the OWNER guild's GuildConfig (not per-guild) · there
 * is one bot-wide evidence channel.
 */
export async function getEvidenceChannelId() {
  if (!config.ownerGuildId) return null;
  const ownerConfig = await getGuildConfig(config.ownerGuildId);
  return ownerConfig?.evidenceChannelId || null;
}

/**
 * Whether a broadcast button may open an archive message. Its custom id
 * names the channel and message, so it is trusted only for the evidence
 * channel, or for a message the database knows (one archived while an
 * earlier evidence channel was set).
 * @param {{channelId: string, messageId: string}} ids - from the custom id
 * @param {object} [deps]
 * @param {Function} [deps.getChannelIdFn] - the evidence channel, or null
 * @param {Function} [deps.isKnownFn] - whether the database knows a message id
 * @returns {Promise<boolean>} true when the message may be shown
 */
export async function isEvidenceArchiveMessage(
  { channelId, messageId },
  { getChannelIdFn = getEvidenceChannelId, isKnownFn = isKnownArchiveMessage } = {}
) {
  const evidenceChannelId = await getChannelIdFn();
  if (evidenceChannelId && channelId === evidenceChannelId) return true;
  return isKnownFn(messageId);
}

/**
 * Upload one image to the evidence channel with its audit embed.
 * @param {string} channelId - the evidence channel
 * @param {object} post
 * @param {Buffer} post.buffer - image bytes
 * @param {string} post.filename - attachment name
 * @param {string} [post.title] - first audit line
 * @param {string[]} [post.details] - further audit lines
 * @param {Client} client - the bot client
 * @returns {Promise<{messageId: string, channelId: string, freshUrl: string}>}
 * @throws {Error} when the channel cannot be fetched, is not a text channel,
 *   or refuses the message
 */
export async function postToEvidenceChannel(channelId, { buffer, filename, title, details = [] }, client) {
  let channel;
  try {
    channel = await client.channels.fetch(channelId);
  } catch (err) {
    throw new Error(`cannot fetch evidence channel ${channelId}: ${err.message}`);
  }
  if (!channel || !channel.isTextBased?.()) {
    throw new Error(`evidence channel ${channelId} is not a text channel`);
  }

  let sentMessage;
  try {
    // Mentions stay disabled to avoid archive-channel pings. The upload time
    // stays in the description because a title shows <t:...> as raw text.
    sentMessage = await channel.send({
      embeds: [buildAlertEmbed({
        severity: AlertSeverity.INFO,
        titleIcon: '📎',
        title,
        description: [...details, `<t:${Math.floor(Date.now() / 1000)}:f>`].join('\n'),
        timestamp: false,
      })],
      files: [new AttachmentBuilder(buffer, { name: filename })],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    throw new Error(`channel.send failed: ${err.code ? `[${err.code}] ` : ''}${err.message}`);
  }

  return {
    messageId: sentMessage.id,
    channelId: channel.id,
    freshUrl: sentMessage.attachments?.first()?.url || '',
  };
}

// Discord answers that the archive copy no longer exists or can no longer be
// read by the bot: Unknown Channel, Unknown Message, Missing Access.
const ARCHIVE_GONE_CODES = new Set([10003, 10008, 50001]);

/**
 * Fetch an archive message's freshly signed image link, and tell a copy that
 * is gone from a fetch that failed for now. Only a gone copy may be replaced
 * from the database; a timeout, 5xx or 429 is not gone.
 * @param {string} messageId - evidence-channel message
 * @param {string} channelId - its channel
 * @param {Client} client - the bot client
 * @returns {Promise<{url: string, gone: boolean}>} url is '' when no link was
 *   read; gone is true only when Discord says the copy cannot be read again
 */
export async function probeArchiveImage(messageId, channelId, client) {
  if (!messageId || !channelId) return { url: '', gone: false };

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased?.()) return { url: '', gone: true };

    // A cached message holds the URL signed when it was cached, which may
    // have expired; only a REST fetch returns a newly signed one. The result
    // stays out of the cache because the next refresh fetches again anyway.
    const message = await channel.messages.fetch({ message: messageId, force: true, cache: false });
    const url = message.attachments?.first()?.url || '';
    return { url, gone: !url };
  } catch (err) {
    // A deleted message or channel is an expected outcome and is not logged.
    if (err.code !== 10008 /* Unknown Message */ && err.code !== 10003 /* Unknown Channel */) {
      console.warn(`[imageRehost] Refresh failed for ${channelId}/${messageId}:`, err.message);
    }
    return { url: '', gone: ARCHIVE_GONE_CODES.has(err.code) };
  }
}
