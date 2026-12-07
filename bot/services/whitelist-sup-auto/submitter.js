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
import PendingApproval from '../../models/PendingApproval.js';
import TrustedUser from '../../models/TrustedUser.js';
import Watchlist from '../../models/Watchlist.js';
import Whitelist from '../../models/Whitelist.js';
import WhitelistSupAutoState from '../../models/WhitelistSupAutoState.js';
import { CASE_INSENSITIVE_COLLATION } from '../../models/collation.js';
import { buildNameRosterQuery } from '../../utils/listEntryMap.js';
import { normalizeNameKey } from '../../utils/names.js';
import { persistDeliveredApproval } from '../../handlers/list/services/mutationFlow.js';
import {
  DEFAULT_AGGREGATION_MODE,
  evaluateSupportCandidate,
  formatAutoWhitelistReason,
} from './evaluator.js';
import { getWhitelistSupAutoConfig } from './store.js';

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
  return [...gates]
    .sort((a, b) => String(a.gate).localeCompare(String(b.gate)))
    .map((entry) => ({
      gate: entry.gate,
      brandTenths: entry.brandTenths,
      buffAtkTenths: entry.buffAtkTenths,
      identityTenths: entry.identityTenths,
      identityZ2Tenths: entry.identityZ2Tenths ?? null,
    }));
}

function mergeGateProgress(existingEntries, incoming, weekKey) {
  // Keep only the current raid week's entries so stale clears from prior weeks
  // cannot satisfy Option A together with a new week's gate.
  const currentWeek = (existingEntries || []).filter((entry) => entry.weekKey === weekKey);
  const filtered = currentWeek.filter(
    (entry) => !(entry.raid === incoming.raid && entry.gate === incoming.gate),
  );
  filtered.push(incoming);
  return filtered.slice(-MAX_STORED_GATE_ENTRIES);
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
 * @returns {{ evaluateCandidates: Function }}
 */
export function createAutoWhitelistSubmitter({
  client = null,
  sendListAddApprovalToApprovers,
  models = {},
  getConfigFn = getWhitelistSupAutoConfig,
  persistDeliveredApprovalFn = persistDeliveredApproval,
  connectDBFn = connectDB,
  nowFn = () => new Date(),
  aggregationMode = DEFAULT_AGGREGATION_MODE,
  ownerGuildId = '',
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

  async function findExistingListCollision(supportName) {
    const query = buildNameRosterQuery([supportName]);
    const [trusted, blacklisted, watchlisted, whitelisted] = await Promise.all([
      TrustedModel.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean(),
      BlacklistModel.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean(),
      WatchlistModel.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean(),
      WhitelistModel.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean(),
    ]);
    if (trusted) return 'trusted';
    if (blacklisted) return 'already_blacklisted';
    if (watchlisted) return 'already_watchlisted';
    if (whitelisted) return 'already_whitelisted';
    return null;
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
    const { source, weekKey, reportedByDiscordId, now, canPropose = true } = batchContext;
    const evaluation = evaluateSupportCandidate(candidate, sharedConfig, { aggregationMode });
    if (!evaluation.ok) {
      return {
        supportName: String(candidate?.support?.name || '').trim(),
        status: 'skipped',
        reason: evaluation.reason,
      };
    }

    const { supportName, className, raidLabel, requiredGates, gate, metrics } = evaluation;
    const nameKey = normalizeNameKey(supportName);

    const collision = await findExistingListCollision(supportName);
    if (collision) {
      return { supportName, status: 'skipped', reason: collision };
    }

    if (await hasPendingWhitelistProposal(supportName)) {
      return { supportName, status: 'skipped', reason: 'pending_exists' };
    }

    const currentState = await StateModel.findOne({ nameKey }).lean();
    if (currentState?.rejectedUntil && new Date(currentState.rejectedUntil).getTime() > now.getTime()) {
      return { supportName, status: 'skipped', reason: 'rejection_cooldown' };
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
    const nextProgress = mergeGateProgress(currentState?.gateProgress, incomingGate, weekKey);
    const updatedState = await StateModel.findOneAndUpdate(
      { nameKey },
      {
        $set: {
          name: supportName,
          className,
          gateProgress: nextProgress,
        },
        $setOnInsert: { nameKey },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();

    const raidGates = (updatedState?.gateProgress || []).filter(
      (entry) => entry.weekKey === weekKey && entry.raid === raidLabel,
    );
    const passedGateSet = new Set(raidGates.map((entry) => entry.gate));
    const remainingGates = requiredGates.filter((required) => !passedGateSet.has(required));
    if (remainingGates.length > 0) {
      return {
        supportName,
        status: 'gate_recorded',
        raid: raidLabel,
        gate,
        remainingGates,
      };
    }

    if (!canPropose) {
      return {
        supportName,
        status: 'deferred',
        reason: 'proposal_budget_exhausted',
        raid: raidLabel,
        gate,
      };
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
      return { supportName, status: 'skipped', reason: 'proposal_in_flight' };
    }

    try {
      if (await hasPendingWhitelistProposal(supportName)) {
        await StateModel.updateOne({ nameKey }, { $set: { proposalInFlightUntil: null } });
        return { supportName, status: 'skipped', reason: 'pending_exists' };
      }

      const logsUrl = raidGates.map((entry) => entry.logsUrl).find(Boolean) || '';
      const requestId = randomUUID();
      const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
      const requesterId = /^\d{15,22}$/.test(reportedByDiscordId) ? reportedByDiscordId : 'auto-whitelist';
      const payload = {
        requestId,
        guildId: ownerGuildId || '',
        channelId: '',
        type: 'white',
        name: supportName,
        reason: formatAutoWhitelistReason({ raidLabel, gates: raidGates, source }),
        autoGates: toAutoGates(raidGates),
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
        await StateModel.updateOne({ nameKey }, { $set: { proposalInFlightUntil: null } });
        return {
          supportName,
          status: 'delivery_failed',
          reason: delivery?.reason || 'approver_dm_failed',
        };
      }

      await persistDeliveredApprovalFn(PendingModel, payload, delivery);
      const remainingProgress = (claimed.gateProgress || []).filter(
        (entry) => !(entry.weekKey === weekKey && entry.raid === raidLabel),
      );
      await StateModel.updateOne(
        { nameKey },
        {
          $set: {
            gateProgress: remainingProgress,
            proposalInFlightUntil: null,
            lastProposalRequestId: requestId,
            lastProposalAt: now,
          },
        },
      );

      return {
        supportName,
        status: 'proposed',
        requestId,
        raid: raidLabel,
      };
    } catch (err) {
      await StateModel.updateOne({ nameKey }, { $set: { proposalInFlightUntil: null } }).catch(() => {});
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
    const sharedConfig = await getConfigFn();
    if (!sharedConfig.enabled) {
      return { enabled: false, results: [] };
    }

    const now = nowFn();
    const source = batch.source === 'public' ? 'public' : 'local';
    const weekKey = String(batch.weekKey || '').trim() || defaultWeekKey(now);
    const reportedByDiscordId = String(batch.reportedByDiscordId || '').trim();
    const maxProposals = Number.isInteger(batch.maxProposals) && batch.maxProposals >= 0
      ? batch.maxProposals
      : null;
    const candidates = Array.isArray(batch.candidates) ? batch.candidates : [];

    let remainingProposals = maxProposals;
    const results = [];
    for (const candidate of candidates) {
      const outcome = await processSingleCandidate(candidate, sharedConfig, {
        source,
        weekKey,
        reportedByDiscordId,
        now,
        canPropose: remainingProposals === null || remainingProposals > 0,
      });
      if (outcome.status === 'proposed' && remainingProposals !== null) {
        remainingProposals = Math.max(0, remainingProposals - 1);
      }
      results.push(outcome);
    }
    return { enabled: true, results };
  }

  return { evaluateCandidates };
}
