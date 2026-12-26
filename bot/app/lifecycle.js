/**
 * app/lifecycle.js
 * Boot-time `ready` handler factory · wires DB connect, index sync,
 * slash-command registration, monitor + auto-check + emoji bootstrap
 * in the order they must run. Non-fatal subsystems (index sync, emoji
 * bootstrap) catch their own rejections so a transient failure doesn't
 * crash the boot path.
 */

import { startMonitor } from '../monitor/monitor.js';
import { setupAutoCheck } from '../handlers/list/auto-check.js';
import { bootstrapClassEmoji, bootstrapSupportEmoji } from '../services/discord/emoji-bootstrap.js';
import { startAutoCheckCleanup } from '../services/setup/autoCheckCleanup.js';
import { startListNotifyCleanup } from '../services/setup/listNotifyCleanup.js';
import { startEvidenceSweep } from '../services/setup/evidenceSweep.js';
import { connectDB } from '../db.js';
import Blacklist from '../models/Blacklist.js';
import TrustedUser from '../models/TrustedUser.js';
import ServerMonitorState from '../models/ServerMonitorState.js';
import { backfillTrustedRosterLinks } from '../services/maintenance/trustedBackfill.js';
import { backfillListNameKeys } from '../services/maintenance/nameKeyBackfill.js';
import { registerCommands } from './command-registration.js';
import config from '../config.js';
import {
  getBlacklistSupAutoConfig,
  getWhitelistSupAutoConfig,
} from '../services/whitelist-sup-auto/store.js';
import { createAutoWhitelistSubmitter } from '../services/whitelist-sup-auto/submitter.js';
import { startAutoWhitelistResend } from '../services/whitelist-sup-auto/resend.js';
import { createApprovalServices } from '../handlers/list/services/approvals.js';
import { startWhitelistSupAutoHttpServer } from '../services/whitelist-sup-auto/httpServer.js';
import { readServerStatus } from '../monitor/stateStore.js';

const MIN_INTERNAL_API_SECRET_LENGTH = 16;

/**
 * Start the optional internal auto-whitelist HTTP bridge when
 * INTERNAL_API_SECRET (>= 16 chars) is configured. Stays off otherwise and
 * logs one startup line reporting the chosen state.
 * @param {import('discord.js').Client} client
 * @param {object} [options]
 * @returns {object | null}
 */
export function startWhitelistSupAutoBridge(client, {
  secret = config.internalApiSecret,
  port = config.internalApiPort,
  host = config.internalApiHost,
  ownerGuildId = config.ownerGuildId,
  logger = console,
  getConfigFn = getWhitelistSupAutoConfig,
  getBlacklistConfigFn,
  createSubmitterFn = createAutoWhitelistSubmitter,
  createApprovalServicesFn = createApprovalServices,
  startHttpServerFn = startWhitelistSupAutoHttpServer,
  startResendFn = startAutoWhitelistResend,
} = {}) {
  const trimmed = String(secret || '').trim();
  if (!trimmed) {
    logger.log('[whitelist-sup-auto] INTERNAL_API_SECRET not set; internal HTTP bridge disabled.');
    return null;
  }
  if (trimmed.length < MIN_INTERNAL_API_SECRET_LENGTH) {
    logger.warn(
      `[whitelist-sup-auto] INTERNAL_API_SECRET shorter than ${MIN_INTERNAL_API_SECRET_LENGTH} chars; internal HTTP bridge disabled.`,
    );
    return null;
  }

  const resolvedBlacklistConfigFn = typeof getBlacklistConfigFn === 'function'
    ? getBlacklistConfigFn
    : (getConfigFn === getWhitelistSupAutoConfig
        ? getBlacklistSupAutoConfig
        : async () => ({ enabled: false }));

  try {
    // Proposals reach the approvers through the same DM sender as /la-list add.
    const {
      sendListAddApprovalToApprovers,
      syncApproverDmMessages,
    } = createApprovalServicesFn({ client });
    const submitter = createSubmitterFn({
      client,
      ownerGuildId,
      sendListAddApprovalToApprovers,
      getConfigFn,
      getBlacklistConfigFn: resolvedBlacklistConfigFn,
    });
    const handle = startHttpServerFn({
      secret: trimmed,
      port,
      host,
      getConfig: getConfigFn,
      getBlacklistConfig: resolvedBlacklistConfigFn,
      evaluateCandidates: submitter.evaluateCandidates,
      // RaidManage skips its world-event reminders while this server is down.
      getServerStatus: () => readServerStatus({ server: config.targetServers[0] }),
      log: logger,
    });
    if (!handle) {
      logger.warn('[whitelist-sup-auto] internal HTTP bridge did not start.');
      return null;
    }
    const resendHandle = startResendFn({
      client,
      ownerGuildId,
      sendListAddApprovalToApprovers,
      syncApproverDmMessages,
      getConfigFn,
      getBlacklistConfigFn: resolvedBlacklistConfigFn,
      logger,
    });
    void handle.ready?.catch((err) => {
      resendHandle?.stop?.();
      logger.error(
        '[whitelist-sup-auto] HTTP server failed to start (continuing without bridge):',
        err?.message || err,
      );
    });
    const stopServer = handle.stop?.bind(handle);
    return {
      ...handle,
      stop: async () => {
        resendHandle?.stop?.();
        return stopServer?.();
      },
    };
  } catch (err) {
    logger.error(
      '[whitelist-sup-auto] HTTP server failed to initialize (continuing without bridge):',
      err?.message || err,
    );
    return null;
  }
}

export function startReadyBackgroundServices(client, {
  startMonitorFn = startMonitor,
  setupAutoCheckFn = setupAutoCheck,
  startAutoCheckCleanupFn = startAutoCheckCleanup,
  startListNotifyCleanupFn = startListNotifyCleanup,
  startEvidenceSweepFn = startEvidenceSweep,
} = {}) {
  startMonitorFn(client);
  setupAutoCheckFn(client);
  startAutoCheckCleanupFn(client);
  startListNotifyCleanupFn(client);
  startEvidenceSweepFn(client);
}

/**
 * Build the `ready` event handler. Returned async function takes no
 * args (matches discord.js event signature). The services it starts are
 * not idempotent, so bot.js registers it with `client.once`.
 * @param {import('discord.js').Client} client
 * @returns {() => Promise<void>}
 */
export function createReadyHandler(client, { onBridgeHandle = null } = {}) {
  return async () => {
    console.log(`[bot] Logged in as ${client.user.tag}`);
    await connectDB();
    // The unique serverName index is a correctness boundary: recovery-alert
    // claims are only cross-instance safe when every Railway container sees
    // the same singleton document for Thaemine.
    await ServerMonitorState.createIndexes();

    Blacklist.syncIndexes().catch((err) =>
      console.warn('[bot] Blacklist syncIndexes:', err.message),
    );
    TrustedUser.syncIndexes().catch((err) =>
      console.warn('[bot] TrustedUser syncIndexes:', err.message),
    );

    await registerCommands(client);
    startReadyBackgroundServices(client);

    const bridgeHandle = startWhitelistSupAutoBridge(client);
    if (bridgeHandle && typeof onBridgeHandle === 'function') {
      onBridgeHandle(bridgeHandle);
    }

    backfillListNameKeys().catch((err) =>
      console.warn('[bot] nameKey backfill rejected (non-fatal):', err?.message || err),
    );
    backfillTrustedRosterLinks().catch((err) =>
      console.warn('[bot] trusted roster backfill rejected (non-fatal):', err?.message || err),
    );

    // One after the other: both list and upload on the same application
    // emoji route, and running them together would share its rate limit.
    bootstrapClassEmoji(client)
      .catch((err) => console.warn('[bot] class-emoji bootstrap rejected (non-fatal):', err?.message || err))
      .then(() => bootstrapSupportEmoji(client))
      .catch((err) => console.warn('[bot] support-emoji bootstrap rejected (non-fatal):', err?.message || err));
  };
}
