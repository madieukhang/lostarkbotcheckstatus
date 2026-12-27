import {
  channelBelongsToGuild,
  getChannelGuildId,
} from './guildBoundary.js';

function pinnedMessages(response) {
  const items = response?.items || response;
  if (!items) return [];
  const pins = typeof items.values === 'function'
    ? [...items.values()]
    : Array.isArray(items)
      ? items
      : [];
  return pins.map((pin) => pin?.message || pin).filter(Boolean);
}

// A board's title opens with an application emoji once the icons are uploaded.
// Ownership is read from the words alone, so a board pinned before the upload,
// or before an icon changed, is still recognised.
const titleWords = (title) => String(title || '').replace(/<a?:\w+:\d+>/g, '').trim();

/**
 * Transactional pinned-welcome lifecycle shared by setup-managed channels.
 * A fresh guide is sent, pinned, and persisted before any tracked/orphaned
 * predecessor is removed. A failed pin or DB write rolls the fresh message
 * back, leaving the prior guide and config intact.
 */
export function createPinnedWelcomeService({
  GuildConfigModel,
  buildWelcomeEmbed,
  buildWelcomeComponents = () => [],
  getGuildLanguageFn,
  channelGuard,
  supportedLanguageCodes,
  messageIdField,
  channelIdField,
  logLabel = 'channel welcome',
  logger = console,
  createOutcome = () => ({}),
  beforeSend = null,
} = {}) {
  const titleSignatures = new Set(
    supportedLanguageCodes
      .map((lang) => {
        try {
          const embed = buildWelcomeEmbed(lang, {});
          return titleWords(embed?.toJSON?.()?.title || embed?.data?.title);
        } catch {
          return '';
        }
      })
      .filter(Boolean)
  );

  function isOwnedWelcome(message, botUserId) {
    if (!message || message.author?.id !== botUserId) return false;
    return titleSignatures.has(titleWords(message.embeds?.[0]?.title));
  }

  async function loadStoredConfig(guildId) {
    try {
      return await GuildConfigModel.findOne({ guildId }).lean();
    } catch (err) {
      logger.warn?.(`[${logLabel}] config read failed:`, err?.message || err);
      return null;
    }
  }

  async function collectStaleRefs(channel, botUserId, stored) {
    const refs = new Map();
    let pinScanSucceeded = false;
    let hadOwnedWelcomePin = false;
    const pinnedMessageIds = new Set();
    const add = (refChannelId, messageId, message = null) => {
      if (!refChannelId || !messageId) return;
      refs.set(refChannelId + ':' + messageId, {
        channelId: refChannelId,
        messageId,
        message,
      });
    };

    add(stored?.[channelIdField] || channel.id, stored?.[messageIdField]);

    try {
      const response = await channel.messages.fetchPins();
      pinScanSucceeded = true;
      for (const message of pinnedMessages(response)) {
        if (message.id) pinnedMessageIds.add(String(message.id));
        // The tracked board counts whatever its title says: a new text must
        // not read as "no board yet", which starts the first cleanup.
        const isTracked = message.id && String(message.id) === String(stored?.[messageIdField] || '');
        if (isTracked || isOwnedWelcome(message, botUserId)) {
          hadOwnedWelcomePin = true;
          add(channel.id, message.id, message);
        }
      }
    } catch (err) {
      logger.warn?.(`[${logLabel}] pin scan failed:`, err?.message || err);
    }
    return { refs, pinScanSucceeded, hadOwnedWelcomePin, pinnedMessageIds };
  }

  async function rollbackFresh(sent) {
    try {
      await sent.unpin();
    } catch (err) {
      logger.warn?.(`[${logLabel}] fresh unpin rollback failed:`, err?.message || err);
    }
    try {
      await sent.delete();
    } catch (err) {
      logger.warn?.(`[${logLabel}] fresh delete rollback failed:`, err?.message || err);
    }
  }

  async function resolveStaleMessage(ref, channel, client, guildId) {
    if (ref.message) return ref.message;
    try {
      const sourceChannel = ref.channelId === channel.id
        ? channel
        : await client?.channels?.fetch?.(ref.channelId);
      if (!channelBelongsToGuild(sourceChannel, guildId)) {
        logger.warn?.(
          `[${logLabel}] stale welcome guild boundary rejected: guild=${guildId || 'unknown'}` +
          ` channel=${ref.channelId || 'unknown'}` +
          ` channelGuild=${getChannelGuildId(sourceChannel) || 'unknown'}`
        );
        return null;
      }
      return await sourceChannel?.messages?.fetch?.(ref.messageId);
    } catch {
      return null;
    }
  }

  async function deleteStaleRefs(refs, channel, client, guildId, outcome) {
    for (const ref of refs.values()) {
      const message = await resolveStaleMessage(
        ref,
        channel,
        client,
        guildId
      );
      if (!message) continue;
      try {
        await message.delete();
        outcome.removedOldCount += 1;
      } catch {
        // Already gone or no longer accessible.
      }
    }
  }

  async function postWelcomeLocked(options) {
    const {
      botUserId,
      channel,
      client,
      configSet = {},
      guildId,
    } = options;
    const outcome = {
      posted: false,
      pinned: false,
      persisted: false,
      removedOldCount: 0,
      pinScanSucceeded: false,
      hadOwnedWelcomePin: false,
      guildBoundaryRejected: false,
      ...createOutcome(options),
    };
    if (!channelBelongsToGuild(channel, guildId)) {
      outcome.guildBoundaryRejected = true;
      logger.warn?.(
        `[${logLabel}] target channel guild boundary rejected: guild=${guildId || 'unknown'}` +
        ` channel=${channel?.id || 'unknown'}` +
        ` channelGuild=${getChannelGuildId(channel) || 'unknown'}`
      );
      return outcome;
    }
    const stored = await loadStoredConfig(guildId);
    const pinState = await collectStaleRefs(channel, botUserId, stored);
    outcome.pinScanSucceeded = pinState.pinScanSucceeded;
    outcome.hadOwnedWelcomePin = pinState.hadOwnedWelcomePin;
    const lang = await getGuildLanguageFn(guildId, { GuildConfigModel });

    let extraPersistedState = {};
    if (typeof beforeSend === 'function') {
      extraPersistedState = await beforeSend({
        botUserId,
        channel,
        client,
        guildId,
        lang,
        options,
        outcome,
        pinState,
        stored,
      }) || {};
    }

    let sent;
    try {
      sent = await channel.send({
        embeds: [buildWelcomeEmbed(lang, options)],
        components: buildWelcomeComponents(lang),
      });
      outcome.posted = true;
      await sent.pin();
      outcome.pinned = true;
    } catch (err) {
      logger.warn?.(`[${logLabel}] send or pin failed:`, err?.message || err);
      if (sent) await rollbackFresh(sent);
      outcome.pinned = false;
      return outcome;
    }

    try {
      const persistedState = {
        ...(configSet && typeof configSet === 'object' ? configSet : {}),
        ...extraPersistedState,
        [messageIdField]: sent.id,
        [channelIdField]: channel.id,
      };
      await GuildConfigModel.findOneAndUpdate(
        { guildId },
        { $set: persistedState },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      );
      outcome.persisted = true;
      channelGuard.rememberWelcome(channel.id, sent.id);
      if (
        stored?.[channelIdField] &&
        stored?.[messageIdField] &&
        String(stored[messageIdField]) !== String(sent.id)
      ) {
        channelGuard.forgetWelcome(
          stored[channelIdField],
          stored[messageIdField]
        );
      }
    } catch (err) {
      logger.warn?.(`[${logLabel}] pin persistence failed:`, err?.message || err);
      await rollbackFresh(sent);
      outcome.pinned = false;
      return outcome;
    }

    await deleteStaleRefs(
      pinState.refs,
      channel,
      client,
      guildId,
      outcome
    );
    return outcome;
  }

  async function postWelcome(options) {
    return channelGuard.runExclusive(
      options?.channel?.id,
      () => postWelcomeLocked(options)
    );
  }

  return {
    postWelcome,
    postWelcomeLocked,
  };
}
