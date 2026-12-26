/**
 * services/whitelist-sup-auto/resend.js
 * Periodic runner that resends unanswered auto-whitelist approval cards on the
 * agreed schedule (days 1 and 2, then every 7 days) until an approver answers
 * or the card's newest clear log passes the 30-day retention window.
 */

import { randomUUID } from 'node:crypto';

import { connectDB } from '../../db.js';
import GuildConfig from '../../models/GuildConfig.js';
import PendingApproval from '../../models/PendingApproval.js';
import WhitelistSupAutoState, {
  BlacklistSupAutoState,
} from '../../models/WhitelistSupAutoState.js';
import {
  deliverAndPersistApproval,
  persistDeliveredApproval,
} from '../../handlers/list/services/mutationFlow.js';
import { buildSupersededApprovalMessage } from '../../handlers/list/approvalCards.js';
import { getGuildLanguage } from '../i18n/index.js';
import { createCleanupScheduler } from '../setup/cleanupRuntime.js';
import {
  getBlacklistSupAutoConfig,
  getWhitelistSupAutoConfig,
} from './store.js';
import {
  PROPOSAL_LEASE_MS,
  buildAutoBlacklistApprovalPayload,
  buildAutoWhitelistApprovalPayload,
  computeNextResendAt,
  createAutoWhitelistGuards,
  isUnansweredExpired,
  normalizeDmMessageRefs,
} from './submitter.js';

const RESEND_INTERVAL_MS = 30 * 60 * 1000;
const RESEND_MAX_PER_RUN = 5;
const RESEND_RETRY_DELAY_MS = 30 * 60 * 1000;

const isActiveCooldown = (until, now) => Boolean(until && new Date(until).getTime() > now.getTime());

/**
 * Create the periodic resender for unanswered auto-whitelist proposals.
 * @param {object} deps
 * @param {import('discord.js').Client} [deps.client]
 * @param {string} [deps.ownerGuildId]
 * @param {Function} deps.sendListAddApprovalToApprovers
 * @param {Function} [deps.syncApproverDmMessages]
 * @param {Function} [deps.buildSupersededMessageFn]
 * @param {object} [deps.models]
 * @param {Function} [deps.getConfigFn]
 * @param {Function} [deps.persistDeliveredApprovalFn]
 * @param {Function} [deps.connectDBFn]
 * @param {() => Date} [deps.nowFn]
 * @param {(guildId: string) => Promise<string>} [deps.resolveReasonLanguageFn]
 * @param {number} [deps.maxPerRun]
 * @param {Console} [deps.logger]
 * @returns {{ runResendPass: () => Promise<object> }}
 */
export function createAutoWhitelistResender({
  client = null,
  ownerGuildId = '',
  sendListAddApprovalToApprovers,
  syncApproverDmMessages = null,
  buildSupersededMessageFn = buildSupersededApprovalMessage,
  models = {},
  getConfigFn = getWhitelistSupAutoConfig,
  getBlacklistConfigFn,
  persistDeliveredApprovalFn = persistDeliveredApproval,
  connectDBFn = connectDB,
  nowFn = () => new Date(),
  resolveReasonLanguageFn = (guildId) => getGuildLanguage(guildId, { GuildConfigModel: GuildConfig }),
  maxPerRun = RESEND_MAX_PER_RUN,
  logger = console,
} = {}) {
  if (typeof sendListAddApprovalToApprovers !== 'function') {
    throw new Error('[whitelist-sup-auto] sendListAddApprovalToApprovers is required');
  }

  const resolvedGetBlacklistConfigFn = typeof getBlacklistConfigFn === 'function'
    ? getBlacklistConfigFn
    : () => getBlacklistSupAutoConfig({ connectDBFn });

  const PendingModel = models.PendingApproval || PendingApproval;
  const WhiteStateModel = models.WhitelistSupAutoState || WhitelistSupAutoState;
  const BlackStateModel = models.BlacklistSupAutoState || BlacklistSupAutoState;
  const {
    findExistingListCollision,
    hasPendingWhitelistProposal,
    resolveOwnerGuild,
  } = createAutoWhitelistGuards({ client, ownerGuildId, models });

  // One profile row per list: identical lease, re-verification, delivery, and
  // superseded-DM steps against each list's own settings and state collection.
  const resendProfiles = [
    {
      key: 'white',
      StateModel: WhiteStateModel,
      getConfigFn,
      checkNearMiss: true,
      fallbackGuildPrefix: 'Auto-whitelist',
      logPrefix: '[whitelist-sup-auto]',
      buildPayload: ({ requestId, supportName, unanswered, source, reasonLang, nextSentCount, now }) =>
        buildAutoWhitelistApprovalPayload({
          requestId,
          ownerGuildId,
          supportName,
          proposalTier: unanswered.tier === 'near' ? 'near' : 'pass',
          autoGates: unanswered.autoGates || [],
          raidLabel: unanswered.raid || '',
          source,
          reportedByDiscordId: unanswered.reportedByDiscordId || '',
          reasonLang,
          autoSendCount: nextSentCount,
          now,
        }),
    },
    {
      key: 'black',
      StateModel: BlackStateModel,
      getConfigFn: resolvedGetBlacklistConfigFn,
      checkNearMiss: false,
      fallbackGuildPrefix: 'Auto-blacklist',
      logPrefix: '[auto-blacklist]',
      buildPayload: ({ requestId, supportName, unanswered, source, reasonLang, nextSentCount, now }) =>
        buildAutoBlacklistApprovalPayload({
          requestId,
          ownerGuildId,
          supportName,
          autoGates: unanswered.autoGates || [],
          raidLabel: unanswered.raid || '',
          source,
          reportedByDiscordId: unanswered.reportedByDiscordId || '',
          reasonLang,
          autoSendCount: nextSentCount,
          now,
        }),
    },
  ];

  async function processOneState(profile, candidateDoc, sharedConfig) {
    const { StateModel } = profile;
    const nameKey = candidateDoc?.nameKey;
    if (!nameKey) return 'skipped';

    // Read a fresh clock per candidate so earlier slow sends cannot leave
    // later leases pre-expired when another process overlaps.
    const now = nowFn();
    // Claim with the short proposal lease without moving nextSendAt, so a
    // process that stops before sending leaves the schedule intact.
    const leaseUntil = new Date(now.getTime() + PROPOSAL_LEASE_MS);
    const claimed = await StateModel.findOneAndUpdate(
      {
        nameKey,
        'unanswered.nextSendAt': { $lte: now },
        $or: [
          { proposalInFlightUntil: null },
          { proposalInFlightUntil: { $lte: now } },
        ],
      },
      { $set: { proposalInFlightUntil: leaseUntil } },
      { returnDocument: 'after' },
    ).lean();
    if (!claimed?.unanswered) return 'skipped';

    let leaseReleased = false;
    const releaseLease = async () => {
      if (leaseReleased) return;
      leaseReleased = true;
      await StateModel.updateOne(
        { nameKey, proposalInFlightUntil: leaseUntil },
        { $set: { proposalInFlightUntil: null } },
      );
    };

    try {
      const unanswered = claimed.unanswered;
      if (profile.checkNearMiss && unanswered.tier === 'near' && !(sharedConfig.nearMissMarginTenths > 0)) {
        return 'skipped';
      }

      const supportName = String(claimed.name || '').trim();
      const [hasPending, collision] = await Promise.all([
        hasPendingWhitelistProposal(supportName),
        findExistingListCollision(supportName),
      ]);
      if (hasPending) return 'deferred';

      const hasSettledUnansweredGate = !profile.checkNearMiss
        && Boolean(unanswered.weekKey)
        && Array.isArray(claimed.settledNotLowGates)
        && Array.isArray(unanswered.autoGates)
        && unanswered.autoGates.some((gateEntry) => claimed.settledNotLowGates.some((settled) => (
          settled.weekKey === unanswered.weekKey
          && settled.raid === unanswered.raid
          && settled.gate === gateEntry.gate
        )));
      const shouldClear = Boolean(collision)
        || isActiveCooldown(claimed.rejectedUntil, now)
        || (profile.checkNearMiss && unanswered.tier === 'near' && isActiveCooldown(claimed.nearMissRejectedUntil, now))
        || isUnansweredExpired(unanswered, now)
        || hasSettledUnansweredGate;
      if (shouldClear) {
        await StateModel.updateOne({ nameKey }, { $unset: { unanswered: '' } });
        return 'cleared';
      }

      // Every answer clears unanswered before deleting PendingApproval, so one
      // re-read after the pending lookup catches any decision (or lost lease)
      // that completed between the claim and hasPendingWhitelistProposal.
      const stillDue = await StateModel.findOne({
        nameKey,
        proposalInFlightUntil: leaseUntil,
        'unanswered.nextSendAt': { $lte: now },
      }).select('_id').lean();
      if (!stillDue) return 'skipped';

      const nextSentCount = (Number(unanswered.sentCount) || 1) + 1;
      const requestId = randomUUID();
      const source = unanswered.source === 'public' ? 'public' : 'local';
      const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
      const reasonLang = await resolveReasonLanguageFn(ownerGuildId);
      const payload = profile.buildPayload({
        requestId,
        supportName,
        unanswered,
        source,
        reasonLang,
        nextSentCount,
        now,
      });

      const ownerGuild = (await resolveOwnerGuild()) || { name: `${profile.fallbackGuildPrefix} (${sourceLabel})` };
      const delivery = await deliverAndPersistApproval({
        PendingApprovalModel: PendingModel,
        guild: ownerGuild,
        payload,
        sendListAddApprovalToApprovers,
        persistDeliveredApprovalFn,
        logPrefix: profile.logPrefix,
      });

      if (!delivery?.success) {
        const retryAt = new Date(now.getTime() + RESEND_RETRY_DELAY_MS);
        try {
          await StateModel.updateOne(
            { nameKey, 'unanswered.firstSentAt': { $exists: true } },
            { $set: { 'unanswered.nextSendAt': retryAt } },
          );
        } catch (err) {
          logger?.warn?.(`${profile.logPrefix} Resend retry state update failed:`, err?.message || err);
        }
        return 'failed';
      }

      const nextSendAt = computeNextResendAt(nextSentCount, now);
      const previousDmMessages = normalizeDmMessageRefs(unanswered.lastDmMessages);
      const newDmMessages = normalizeDmMessageRefs(delivery?.deliveredDmMessages);
      try {
        await StateModel.updateOne(
          { nameKey, 'unanswered.firstSentAt': { $exists: true } },
          {
            $set: {
              lastProposalRequestId: requestId,
              lastProposalAt: now,
              'unanswered.sentCount': nextSentCount,
              'unanswered.nextSendAt': nextSendAt,
              'unanswered.lastDmMessages': newDmMessages,
            },
          },
        );
      } catch (err) {
        logger?.warn?.(`${profile.logPrefix} State update after resent proposal failed:`, err?.message || err);
      }
      await releaseLease().catch((err) => {
        logger?.warn?.(`${profile.logPrefix} Resend lease release failed:`, err?.message || err);
      });

      if (previousDmMessages.length > 0 && typeof syncApproverDmMessages === 'function') {
        await Promise.resolve(
          syncApproverDmMessages({ approverDmMessages: previousDmMessages }, buildSupersededMessageFn),
        ).catch((err) => {
          logger?.warn?.(`${profile.logPrefix} Failed to close previous approver DMs:`, err?.message || err);
        });
      }

      return 'sent';
    } finally {
      await releaseLease().catch((err) => {
        logger?.warn?.(`${profile.logPrefix} Resend lease release failed:`, err?.message || err);
      });
    }
  }

  async function runProfilePass(profile, summary) {
    const sharedConfig = await profile.getConfigFn();
    if (!sharedConfig?.enabled) return false;

    await connectDBFn();
    const now = nowFn();
    const dueFilter = {
      'unanswered.nextSendAt': { $lte: now },
      ...(profile.checkNearMiss && !(sharedConfig.nearMissMarginTenths > 0)
        ? { 'unanswered.tier': { $ne: 'near' } }
        : {}),
      $or: [
        { proposalInFlightUntil: null },
        { proposalInFlightUntil: { $lte: now } },
      ],
    };
    const fetchLimit = Math.max(maxPerRun * 4, maxPerRun);
    const dueStates = await profile.StateModel.find(dueFilter)
      .sort({ 'unanswered.nextSendAt': 1 })
      .limit(fetchLimit)
      .select('nameKey name')
      .lean();

    let attempts = 0;
    for (const candidateDoc of dueStates) {
      if (attempts >= maxPerRun) break;
      summary.checked += 1;
      try {
        const outcome = await processOneState(profile, candidateDoc, sharedConfig);
        if (Object.hasOwn(summary, outcome)) summary[outcome] += 1;
        if (outcome === 'sent' || outcome === 'failed') attempts += 1;
      } catch (err) {
        summary.failed += 1;
        attempts += 1;
        logger?.warn?.(
          `${profile.logPrefix} Resend failed for ${candidateDoc?.name || candidateDoc?.nameKey || '?'}:`,
          err?.message || err,
        );
      }
    }
    return true;
  }

  async function runResendPass() {
    const summary = {
      enabled: false,
      checked: 0,
      sent: 0,
      cleared: 0,
      deferred: 0,
      skipped: 0,
      failed: 0,
    };

    for (const profile of resendProfiles) {
      if (await runProfilePass(profile, summary)) {
        summary.enabled = true;
      }
    }

    if (summary.sent > 0 || summary.cleared > 0 || summary.failed > 0) {
      logger?.log?.(
        `[whitelist-sup-auto] resend pass checked=${summary.checked} sent=${summary.sent}`
        + ` cleared=${summary.cleared} deferred=${summary.deferred} failed=${summary.failed}`,
      );
    }

    return summary;
  }

  return { runResendPass };
}

/**
 * Start the non-overlapping 30-minute resend scheduler tied to the bridge lifecycle.
 * @param {object} deps
 * @returns {{ timer: NodeJS.Timeout, stop: () => void }}
 */
export function startAutoWhitelistResend({
  client,
  ownerGuildId = '',
  sendListAddApprovalToApprovers,
  syncApproverDmMessages = null,
  getConfigFn = getWhitelistSupAutoConfig,
  getBlacklistConfigFn = getBlacklistSupAutoConfig,
  logger = console,
  intervalMs = RESEND_INTERVAL_MS,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  const resender = createAutoWhitelistResender({
    client,
    ownerGuildId,
    sendListAddApprovalToApprovers,
    syncApproverDmMessages,
    getConfigFn,
    getBlacklistConfigFn,
    logger,
  });
  let stopped = false;
  const scheduler = createCleanupScheduler({
    runCleanup: async () => {
      if (stopped) return;
      await resender.runResendPass();
    },
    intervalMs,
    failureLabel: '[whitelist-sup-auto] resend scheduler failed:',
    logger,
    setIntervalFn,
  });
  const timer = scheduler.start(client);
  return {
    timer,
    stop() {
      stopped = true;
      if (timer) clearIntervalFn(timer);
    },
  };
}
