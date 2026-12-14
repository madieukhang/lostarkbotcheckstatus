/**
 * services/whitelist-sup-auto/submitter.js
 * Evaluates support buff candidates against the shared config, enforces
 * collision/cooldown/pending-approval guards, tracks per-raid gate progress
 * (Option A: every gate of one eligible clear must pass), and raises a
 * race-safe PendingApproval DM to approvers.
 */

import { randomUUID } from 'node:crypto';

import { connectDB } from '../../db.js';
import Blacklist from '../../models/Blacklist.js';
import GuildConfig from '../../models/GuildConfig.js';
import PendingApproval from '../../models/PendingApproval.js';
import TrustedUser from '../../models/TrustedUser.js';
import Watchlist from '../../models/Watchlist.js';
import Whitelist from '../../models/Whitelist.js';
import WhitelistSupAutoState from '../../models/WhitelistSupAutoState.js';
import { CASE_INSENSITIVE_COLLATION } from '../../models/collation.js';
import { buildNameRosterQuery } from '../../utils/listEntryMap.js';
import { normalizeNameKey } from '../../utils/names.js';
import { archiveImageBuffer } from '../../utils/imageRehost.js';
import { buildListAddApprovalEmbed } from '../../handlers/list/helpers.js';
import { buildListAddApprovalActionRow } from '../../handlers/list/services/approvals.js';
import { persistDeliveredApproval } from '../../handlers/list/services/mutationFlow.js';
import { isAwaitingDecision } from '../../handlers/list/services/pendingApprovalAccess.js';
import {
  DEFAULT_AGGREGATION_MODE,
  evaluateSupportCandidate,
  formatAutoWhitelistReason,
  formatTenthsPercent,
  resolveEligibleRaid,
} from './evaluator.js';
import { getWhitelistSupAutoConfig } from './store.js';
import { getGuildLanguage } from '../i18n/index.js';

const PROPOSAL_LEASE_MS = 60_000;
const MAX_STORED_GATE_ENTRIES = 24;

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function defaultWeekKey(now = new Date()) {
  // Lost Ark weekly reset is Wednesday 10:00 UTC. Aligning to the most recent
  // Wednesday 10:00 UTC keeps G1 and G2 within one raid week under one key.
  const utcMs = now.getTime();
  const day = now.getUTCDay(); // 0=Sun..3=Wed..6=Sat
  const daysSinceWed = (day + 4) % 7;
  const reset = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() - daysSinceWed,
    10,
    0,
    0,
    0,
  ));
  if (reset.getTime() > utcMs) {
    reset.setUTCDate(reset.getUTCDate() - 7);
  }
  return reset.toISOString().slice(0, 10);
}

/**
 * The buff averages of each gate of a proposal, G1 first, as the approval
 * card's buff table reads them.
 * @param {Array<object>} gates - the raid's gate progress entries
 * @returns {Array<{gate: string, brandTenths: number, buffAtkTenths: number, identityTenths: number, identityZ2Tenths: number|null}>}
 */
function toAutoGates(gates) {
  // Two syncs reporting one gate at once can store it twice; the newest copy,
  // pushed last, wins.
  const byGate = new Map(gates.map((entry) => [entry.gate, entry]));
  return [...byGate.values()]
    .sort((a, b) => String(a.gate).localeCompare(String(b.gate)))
    .map((entry) => ({
      gate: entry.gate,
      brandTenths: entry.brandTenths,
      buffAtkTenths: entry.buffAtkTenths,
      identityTenths: entry.identityTenths,
      identityZ2Tenths: entry.identityZ2Tenths ?? null,
      logsUrl: typeof entry.logsUrl === 'string' ? entry.logsUrl.trim() : '',
    }));
}

/**
 * Record one passed gate with two atomic updates, so syncs that report gates
 * of the same support at once never overwrite each other's entries. The pull
 * drops prior raid weeks (a stale clear cannot complete Option A with a new
 * week's gate) and an older copy of this gate; the push keeps the newest
 * MAX_STORED_GATE_ENTRIES.
 * @param {import('mongoose').Model} StateModel - WhitelistSupAutoState model
 * @param {object} options
 * @param {string} options.nameKey - normalized support name
 * @param {object} options.fields - name and class to keep current
 * @param {object} options.incoming - the gate entry to record
 * @returns {Promise<object|null>} the state after the push
 */
async function recordGateProgress(StateModel, { nameKey, fields, incoming }) {
  const pullStale = () => StateModel.updateOne(
    { nameKey },
    {
      $set: fields,
      $setOnInsert: { nameKey },
      $pull: { gateProgress: { $or: [
        { weekKey: { $ne: incoming.weekKey } },
        { raid: incoming.raid, gate: incoming.gate },
      ] } },
    },
    { upsert: true },
  );
  try {
    await pullStale();
  } catch (err) {
    // Two first writes for one support can both try to insert; the loser
    // finds the new document on its retry.
    if (err?.code !== 11000) throw err;
    await pullStale();
  }
  return StateModel.findOneAndUpdate(
    { nameKey },
    { $push: { gateProgress: { $each: [incoming], $slice: -MAX_STORED_GATE_ENTRIES } } },
    { returnDocument: 'after' },
  ).lean();
}

function formatBelowThresholdMetrics(metrics) {
  if (!metrics) return '';
  const base = `${formatTenthsPercent(metrics.brandTenths)}/${formatTenthsPercent(metrics.buffAtkTenths)}/${formatTenthsPercent(metrics.identityTenths)}`;
  return metrics.identityZ2Tenths != null
    ? `${base}/${formatTenthsPercent(metrics.identityZ2Tenths)}`
    : base;
}

function formatEvaluateLogItem(entry) {
  const name = entry.supportName || '?';
  const raid = entry.raid || '?';
  const gate = entry.gate || '?';
  const statusTag = entry.reason ? `${entry.status}/${entry.reason}` : entry.status;
  if (entry.reason === 'below_threshold' && entry.metrics) {
    return `${name} ${raid} ${gate}: ${statusTag} (${formatBelowThresholdMetrics(entry.metrics)})`;
  }
  if (Array.isArray(entry.remainingGates) && entry.remainingGates.length > 0) {
    return `${name} ${raid} ${gate}: ${statusTag} (remaining=${entry.remainingGates.join(',')})`;
  }
  return `${name} ${raid} ${gate}: ${statusTag}`;
}

/**
 * Create the candidate batch evaluator + approval submitter.
 * @param {object} deps
 * @param {import('discord.js').Client} [deps.client]
 * @param {Function} deps.sendListAddApprovalToApprovers
 * @param {object} [deps.models]
 * @param {Function} [deps.getConfigFn]
 * @param {Function} [deps.persistDeliveredApprovalFn]
 * @param {Function} [deps.connectDBFn]
 * @param {() => Date} [deps.nowFn]
 * @param {'unweighted'|'weighted'} [deps.aggregationMode]
 * @param {string} [deps.ownerGuildId]
 * @param {(guildId: string) => Promise<string>} [deps.resolveReasonLanguageFn] - language of the stored default reason
 * @param {Console} [deps.logger]
 * @returns {{ evaluateCandidates: Function }}
 */
export function createAutoWhitelistSubmitter({
  client = null,
  sendListAddApprovalToApprovers,
  syncApproverDmMessages = async () => {},
  findRosterSnapshot = async () => null,
  archiveImageBufferFn = archiveImageBuffer,
  models = {},
  getConfigFn = getWhitelistSupAutoConfig,
  persistDeliveredApprovalFn = persistDeliveredApproval,
  connectDBFn = connectDB,
  nowFn = () => new Date(),
  aggregationMode = DEFAULT_AGGREGATION_MODE,
  ownerGuildId = '',
  // The default reason is stored once, in the owner server's language, as Notify uses.
  resolveReasonLanguageFn = (guildId) => getGuildLanguage(guildId, { GuildConfigModel: GuildConfig }),
  logger = console,
} = {}) {
  if (typeof sendListAddApprovalToApprovers !== 'function') {
    throw new Error('[whitelist-sup-auto] sendListAddApprovalToApprovers is required');
  }

  const TrustedModel = models.TrustedUser || TrustedUser;
  const BlacklistModel = models.Blacklist || Blacklist;
  const WatchlistModel = models.Watchlist || Watchlist;
  const WhitelistModel = models.Whitelist || Whitelist;
  const PendingModel = models.PendingApproval || PendingApproval;
  const StateModel = models.WhitelistSupAutoState || WhitelistSupAutoState;

  const collisionSources = [
    { model: TrustedModel, reason: 'trusted' },
    { model: BlacklistModel, reason: 'already_blacklisted' },
    { model: WatchlistModel, reason: 'already_watchlisted' },
    { model: WhitelistModel, reason: 'already_whitelisted' },
  ];

  async function findExistingListCollision(supportName) {
    const query = buildNameRosterQuery([supportName]);
    const hits = await Promise.all(
      collisionSources.map(({ model }) =>
        model.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean()
      ),
    );
    const matchIndex = hits.findIndex(Boolean);
    return matchIndex >= 0 ? collisionSources[matchIndex].reason : null;
  }

  async function hasPendingWhitelistProposal(supportName) {
    const exactRegex = new RegExp(`^${escapeRegex(supportName)}$`, 'i');
    const existing = await PendingModel.findOne({
      action: 'add',
      type: 'white',
      name: exactRegex,
    }).select('_id').lean();
    return Boolean(existing);
  }

  async function resolveOwnerGuild() {
    if (!ownerGuildId || !client?.guilds) return null;
    try {
      return client.guilds.cache?.get(ownerGuildId) || await client.guilds.fetch(ownerGuildId);
    } catch {
      return null;
    }
  }

  async function processSingleCandidate(candidate, sharedConfig, batchContext) {
    const { source, weekKey, reportedByDiscordId, now, canPropose = true, logItems = null } = batchContext;
    const recordLog = (outcome, meta = {}) => {
      logItems?.push({
        supportName: outcome.supportName,
        raid: outcome.raid || meta.raid || '',
        gate: outcome.gate || meta.gate || '',
        status: outcome.status,
        reason: outcome.reason || '',
        remainingGates: outcome.remainingGates || null,
        metrics: meta.metrics || null,
      });
      return outcome;
    };

    const evaluation = evaluateSupportCandidate(candidate, sharedConfig, { aggregationMode });
    if (!evaluation.ok || !evaluation.passed) {
      const resolvedRaid = resolveEligibleRaid(candidate?.raidKey, candidate?.difficulty)?.label
        || [candidate?.raidKey, candidate?.difficulty].filter(Boolean).join(':');
      const rawGate = String(candidate?.gate || '').trim().toUpperCase();
      return recordLog(
        {
          supportName: String(candidate?.support?.name || '').trim(),
          status: 'skipped',
          reason: evaluation.reason || 'below_threshold',
        },
        { raid: resolvedRaid, gate: rawGate, metrics: evaluation.metrics || null },
      );
    }

    const { supportName, className, raidLabel, requiredGates, gate, metrics } = evaluation;
    const nameKey = normalizeNameKey(supportName);

    const collision = await findExistingListCollision(supportName);
    if (collision) {
      return recordLog({ supportName, status: 'skipped', reason: collision }, { raid: raidLabel, gate });
    }

    if (await hasPendingWhitelistProposal(supportName)) {
      return recordLog({ supportName, status: 'skipped', reason: 'pending_exists' }, { raid: raidLabel, gate });
    }

    const currentState = await StateModel.findOne({ nameKey }).lean();
    if (currentState?.rejectedUntil && new Date(currentState.rejectedUntil).getTime() > now.getTime()) {
      return recordLog({ supportName, status: 'skipped', reason: 'rejection_cooldown' }, { raid: raidLabel, gate });
    }

    const incomingGate = {
      weekKey,
      raid: raidLabel,
      gate,
      encounterId: String(candidate?.encounterId || ''),
      source,
      brandTenths: metrics.brandTenths,
      buffAtkTenths: metrics.buffAtkTenths,
      identityTenths: metrics.identityTenths,
      identityZ2Tenths: metrics.identityZ2Tenths ?? null,
      bardBreakdown: metrics.bardBreakdown || '',
      logsUrl: typeof candidate?.logsUrl === 'string' ? candidate.logsUrl.trim() : '',
      seenAt: now,
    };
    const updatedState = await recordGateProgress(StateModel, {
      nameKey,
      fields: { name: supportName, className },
      incoming: incomingGate,
    });

    const raidGates = (updatedState?.gateProgress || []).filter(
      (entry) => entry.weekKey === weekKey && entry.raid === raidLabel,
    );
    const passedGateSet = new Set(raidGates.map((entry) => entry.gate));
    const remainingGates = requiredGates.filter((required) => !passedGateSet.has(required));
    if (remainingGates.length > 0) {
      return recordLog({
        supportName,
        status: 'gate_recorded',
        raid: raidLabel,
        gate,
        remainingGates,
      });
    }

    if (!canPropose) {
      return recordLog({
        supportName,
        status: 'deferred',
        reason: 'proposal_budget_exhausted',
        raid: raidLabel,
        gate,
      });
    }

    // Atomically claim the proposal lease so concurrent syncs from party mates
    // cannot send duplicate approver DMs for the same cleared raid.
    const leaseUntil = new Date(now.getTime() + PROPOSAL_LEASE_MS);
    const claimed = await StateModel.findOneAndUpdate(
      {
        nameKey,
        $or: [
          { proposalInFlightUntil: null },
          { proposalInFlightUntil: { $lte: now } },
        ],
      },
      { $set: { proposalInFlightUntil: leaseUntil } },
      { returnDocument: 'after' },
    ).lean();
    if (!claimed) {
      return recordLog({ supportName, status: 'skipped', reason: 'proposal_in_flight' }, { raid: raidLabel, gate });
    }
    // Clear only the lease this sync holds: once it lapses, another sync may
    // have claimed a new one.
    const releaseLease = () => StateModel.updateOne(
      { nameKey, proposalInFlightUntil: leaseUntil },
      { $set: { proposalInFlightUntil: null } },
    );

    try {
      if (await hasPendingWhitelistProposal(supportName)) {
        await releaseLease();
        return recordLog({ supportName, status: 'skipped', reason: 'pending_exists' }, { raid: raidLabel, gate });
      }

      const autoGates = toAutoGates(raidGates);
      const logsUrl = autoGates.map((entry) => entry.logsUrl).find(Boolean) || '';
      const requestId = randomUUID();
      const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
      const reasonLang = await resolveReasonLanguageFn(ownerGuildId);
      const requesterId = /^\d{15,22}$/.test(reportedByDiscordId) ? reportedByDiscordId : 'auto-whitelist';
      const payload = {
        requestId,
        guildId: ownerGuildId || '',
        channelId: '',
        type: 'white',
        name: supportName,
        reason: formatAutoWhitelistReason({ source, lang: reasonLang }),
        autoGates,
        raid: raidLabel,
        logsUrl,
        imageUrl: '',
        imageMessageId: '',
        imageChannelId: '',
        scope: 'global',
        action: 'add',
        source: source === 'public' ? 'auto-whitelist-public' : 'auto-whitelist-local',
        requestedByUserId: requesterId,
        requestedByTag: `Auto-whitelist (${sourceLabel})`,
        requestedByName: 'Auto-whitelist',
        requestedByDisplayName: `Auto-whitelist (${sourceLabel})`,
        createdAt: now,
      };

      const ownerGuild = (await resolveOwnerGuild()) || { name: `Auto-whitelist (${sourceLabel})` };
      const delivery = await sendListAddApprovalToApprovers(ownerGuild, payload);
      if (!delivery?.success) {
        await releaseLease();
        return recordLog(
          {
            supportName,
            status: 'delivery_failed',
            reason: delivery?.reason || 'approver_dm_failed',
          },
          { raid: raidLabel, gate },
        );
      }

      await persistDeliveredApprovalFn(PendingModel, payload, delivery);
      // Pull only this raid's gates; a gate another sync recorded meanwhile stays.
      await StateModel.updateOne(
        { nameKey },
        {
          $pull: { gateProgress: { weekKey, raid: raidLabel } },
          $set: { lastProposalRequestId: requestId, lastProposalAt: now },
        },
      );
      await releaseLease();

      const captureGates = sharedConfig.captureEvidence === true && source === 'public'
        ? autoGates
            .filter((entry) => entry.logsUrl)
            .map((entry) => ({ gate: entry.gate, logsUrl: entry.logsUrl }))
        : [];
      return recordLog(
        {
          supportName,
          status: 'proposed',
          requestId,
          raid: raidLabel,
          ...(captureGates.length > 0
            ? {
                evidenceCapture: {
                  requestId,
                  supportName,
                  raid: raidLabel,
                  gates: captureGates,
                },
              }
            : {}),
        },
        { gate },
      );
    } catch (err) {
      await releaseLease().catch((releaseErr) => {
        logger?.warn?.('[whitelist-sup-auto] Lease cleanup failed after proposal error:', releaseErr?.message || releaseErr);
      });
      throw err;
    }
  }

  /**
   * Evaluate a batch of support candidates from Local Reader or Public logs.
   * @param {{ source?: 'local'|'public', weekKey?: string, candidates: object[] }} batch
   * @returns {Promise<{ enabled: boolean, results: object[] }>}
   */
  async function evaluateCandidates(batch = {}) {
    await connectDBFn();
    const now = nowFn();
    const source = batch.source === 'public' ? 'public' : 'local';
    const weekKey = String(batch.weekKey || '').trim() || defaultWeekKey(now);
    const candidates = Array.isArray(batch.candidates) ? batch.candidates : [];

    const sharedConfig = await getConfigFn();
    if (!sharedConfig.enabled) {
      logger?.log?.(`[whitelist-sup-auto] evaluate source=${source} week=${weekKey} enabled=false count=${candidates.length}`);
      return { enabled: false, results: [] };
    }

    const reportedByDiscordId = String(batch.reportedByDiscordId || '').trim();
    const maxProposals = Number.isInteger(batch.maxProposals) && batch.maxProposals >= 0
      ? batch.maxProposals
      : null;

    let remainingProposals = maxProposals;
    const results = [];
    const logItems = [];
    for (const candidate of candidates) {
      const outcome = await processSingleCandidate(candidate, sharedConfig, {
        source,
        weekKey,
        reportedByDiscordId,
        now,
        canPropose: remainingProposals === null || remainingProposals > 0,
        logItems,
      });
      if (outcome.status === 'proposed' && remainingProposals !== null) {
        remainingProposals = Math.max(0, remainingProposals - 1);
      }
      results.push(outcome);
    }
    const itemsText = logItems.map(formatEvaluateLogItem).join('; ');
    logger?.log?.(`[whitelist-sup-auto] evaluate source=${source} week=${weekKey} count=${results.length} items=[${itemsText}]`);
    return { enabled: true, results };
  }

  const AUTO_SOURCES = ['auto-whitelist-public', 'auto-whitelist-local'];

  function hasPendingEvidenceOrLease(doc, now) {
    if (doc?.imageMessageId || doc?.imageUrl) return true;
    if (doc?.processingAction) return true;
    return Boolean(doc?.processingUntil && new Date(doc.processingUntil).getTime() > now.getTime());
  }

  /**
   * Archive a stitched support buff screenshot for a pending auto-whitelist
   * proposal and redraw every approver DM in place. Never overwrites evidence
   * an approver already attached via Edit and never races an active decision.
   * @param {{ requestId: string, buffer: Buffer, filename?: string }} input
   * @returns {Promise<{ ok: boolean, status: string, imageMessageId?: string }>}
   */
  async function attachProposalEvidence({ requestId, buffer, filename = 'sup-buffs.png' } = {}) {
    const trimmedId = String(requestId || '').trim();
    if (!trimmedId || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { ok: false, status: 'invalid_input' };
    }
    await connectDBFn();
    const now = nowFn();
    const current = await PendingModel.findOne({
      requestId: trimmedId,
      source: { $in: AUTO_SOURCES },
    }).lean();
    if (!current) return { ok: true, status: 'not_found' };
    if (hasPendingEvidenceOrLease(current, now)) {
      return { ok: true, status: 'skipped_existing_or_busy' };
    }

    const archived = await archiveImageBufferFn(buffer, client, {
      entryName: current.name,
      addedBy: current.requestedByDisplayName || 'Auto-whitelist',
      listType: 'white',
      filename,
      contentType: 'image/png',
      pending: true,
    });
    if (!archived?.messageId) {
      return { ok: false, status: 'archive_failed' };
    }

    const updated = await PendingModel.findOneAndUpdate(
      {
        requestId: trimmedId,
        source: { $in: AUTO_SOURCES },
        imageMessageId: { $in: ['', null] },
        imageUrl: { $in: ['', null] },
        processingAction: { $in: ['', null] },
        $or: [{ processingUntil: null }, { processingUntil: { $lte: now } }],
      },
      {
        $set: {
          imageUrl: archived.freshUrl || '',
          imageMessageId: archived.messageId,
          imageChannelId: archived.channelId || '',
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) return { ok: true, status: 'raced' };

    const ownerGuild = (await resolveOwnerGuild())
      || { name: updated.requestedByDisplayName || 'Auto-whitelist' };
    const snapshot = await Promise.resolve(findRosterSnapshot(updated.name)).catch((err) => {
      logger?.warn?.('[whitelist-sup-auto] Snapshot lookup after evidence attach failed (non-fatal):', err?.message || err);
      return null;
    });
    if (!(await isAwaitingDecision(PendingModel, trimmedId, nowFn()))) {
      return { ok: true, status: 'attached', imageMessageId: archived.messageId };
    }
    await syncApproverDmMessages(updated, (targetLang) => ({
      content: null,
      embeds: [buildListAddApprovalEmbed(ownerGuild, updated, { snapshot, lang: targetLang })],
      components: [buildListAddApprovalActionRow(updated, targetLang)],
    }));
    return { ok: true, status: 'attached', imageMessageId: archived.messageId };
  }

  return { evaluateCandidates, attachProposalEvidence };
}
