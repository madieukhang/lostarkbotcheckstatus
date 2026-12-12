/**
 * broadcastChannels.js
 * Which notify channels a list broadcast reaches: only the owner server for a
 * server-scope change, otherwise every configured and environment channel
 * except the origin server's. createBroadcastServices builds one per client.
 */

import config from '../../../config.js';
import GuildConfig from '../../../models/GuildConfig.js';

/**
 * Build the broadcast channel resolver for one Discord client.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - fetches environment notify channels
 * @returns {{ resolveBroadcastChannels: (originGuildId: string, options?: { onlyOwner?: boolean }) => Promise<Set<string>> }}
 */
export function createBroadcastChannelResolver({ client }) {
  async function findOwnerEnvNotifyChannel(channelIds) {
    for (const envId of config.listNotifyChannelIds) {
      try {
        const channel = await client.channels.fetch(envId);
        if (channel?.guild?.id !== config.ownerGuildId) continue;
        channelIds.add(envId);
        return;
      } catch { /* skip */ }
    }
  }

  async function resolveOwnerBroadcastChannels() {
    const channelIds = new Set();
    if (!config.ownerGuildId) return channelIds;
    try {
      const ownerConfig = await GuildConfig.findOne(
        { guildId: config.ownerGuildId },
        { _id: 0, globalNotifyEnabled: 1, listNotifyChannelId: 1 }
      ).lean();
      if (ownerConfig?.globalNotifyEnabled === false) return channelIds;
      if (ownerConfig?.listNotifyChannelId) channelIds.add(ownerConfig.listNotifyChannelId);
      else await findOwnerEnvNotifyChannel(channelIds);
    } catch (err) {
      console.warn('[list] Failed to query owner GuildConfig:', err.message);
    }
    return channelIds;
  }

  function indexConfiguredBroadcastChannels(guildConfigs, skipsGuild) {
    const channelIds = new Set();
    const disabledGuildIds = new Set();
    const dbNotifyGuildIds = new Set();
    for (const guildConfig of guildConfigs) {
      if (guildConfig.globalNotifyEnabled === false) disabledGuildIds.add(guildConfig.guildId);
      if (guildConfig.listNotifyChannelId) dbNotifyGuildIds.add(guildConfig.guildId);
      if (skipsGuild(guildConfig.guildId) || guildConfig.globalNotifyEnabled === false || !guildConfig.listNotifyChannelId) {
        continue;
      }
      channelIds.add(guildConfig.listNotifyChannelId);
    }
    return { channelIds, disabledGuildIds, dbNotifyGuildIds };
  }

  async function loadConfiguredBroadcastChannels(skipsGuild) {
    try {
      const guildConfigs = await GuildConfig.find({}, {
        _id: 0,
        guildId: 1,
        globalNotifyEnabled: 1,
        listNotifyChannelId: 1,
      }).lean();
      return indexConfiguredBroadcastChannels(guildConfigs, skipsGuild);
    } catch (err) {
      console.warn('[list] Failed to query GuildConfig for broadcast:', err.message);
      return { channelIds: new Set(), disabledGuildIds: new Set(), dbNotifyGuildIds: new Set() };
    }
  }

  async function appendEnvBroadcastChannels(state, skipsGuild) {
    for (const envId of config.listNotifyChannelIds) {
      if (state.channelIds.has(envId)) continue;
      try {
        const channel = await client.channels.fetch(envId);
        if (!channel?.isTextBased()) continue;
        const guildId = channel.guild?.id || '';
        if (skipsGuild(guildId)) continue;
        if (state.disabledGuildIds.has(guildId) || state.dbNotifyGuildIds.has(guildId)) continue;
        state.channelIds.add(envId);
      } catch { /* skip */ }
    }
  }

  async function resolveBroadcastChannels(originGuildId, { onlyOwner = false } = {}) {
    if (onlyOwner) return resolveOwnerBroadcastChannels();
    // A change is not posted back to the server it came from, except the
    // owner server, which receives every change.
    const isOwnerOrigin = originGuildId === config.ownerGuildId;
    const skipsGuild = (guildId) => guildId === originGuildId && !isOwnerOrigin;
    const state = await loadConfiguredBroadcastChannels(skipsGuild);
    await appendEnvBroadcastChannels(state, skipsGuild);
    return state.channelIds;
  }

  return { resolveBroadcastChannels };
}
