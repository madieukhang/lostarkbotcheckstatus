/**
 * services/whitelist-sup-auto/submitter.js
 * Evaluates support buff candidates against the shared config, enforces
 * collision/cooldown/pending-approval guards, tracks per-raid gate progress
 * (every gate of one eligible clear must qualify), and raises a race-safe
 * PendingApproval DM to approvers.
 */

import { randomUUID } from 'node:crypto';

import { connectDB } from '../../db.js';
import Blacklist from '../../models/Blacklist.js';
import GuildConfig from '../../models/GuildConfig.js';
import PendingApproval from '../../models/PendingApproval.js';
import TrustedUser from '../../models/TrustedUser.js';
import Watchlist from '../../models/Watchlist.js';
import Whitelist from '../../models/Whitelist.js';
import WhitelistSupAutoNearMissBudget, {
  BlacklistSupAutoBudget,
  DEFAULT_BLACKLIST_DAILY_CAP,
  DEFAULT_NEAR_MISS_DAILY_CAP,
  formatVnDayKey,
} from '../../models/WhitelistSupAutoNearMissBudget.js';
import WhitelistSupAutoState, {
  BlacklistSupAutoState,
} from '../../models/WhitelistSupAutoState.js';
import { CASE_INSENSITIVE_COLLATION } from '../../models/collation.js';
import { buildNameRosterQuery } from '../../utils/listEntryMap.js';
import { normalizeNameKey } from '../../utils/names.js';
import {
  deliverAndPersistApproval,
  persistDeliveredApproval,
} from '../../handlers/list/services/mutationFlow.js';
import {
  DEFAULT_AGGREGATION_MODE,
  evaluateBlacklistCandidate,
  evaluateSupportCandidate,
  formatAutoBlacklistReason,
  formatAutoWhitelistReason,
  formatNearMissReason,
  formatTenthsPercent,
  resolveEligibleRaid,
} from './evaluator.js';
import {
  getBlacklistSupAutoConfig,
  getWhitelistSupAutoConfig,
} from './store.js';
import { getGuildLanguage } from '../i18n/index.js';

export const PROPOSAL_LEASE_MS = 60_000;
const MAX_STORED_GATE_ENTRIES = 24;
const GATE_PROGRESS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const RESEND_INITIAL_DELAY_MS = 24 * 60 * 60 * 1000 + 10 * 60 * 1000;
const RESEND_WEEKLY_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
const RESEND_FAST_SEND_LIMIT = 3;

// Ordered proposal gates checked once every required gate of a raid is recorded.
// First match wins: disabled/cooldown skips outrank awaiting_resend and budget deferrals.
const PROPOSAL_GATE_RULES = Object.freeze([
  {
    matches: (ctx) => ctx.proposalTier === 'near' && !(ctx.nearMissMarginTenths > 0),
    status: 'skipped',
    reason: 'near_miss_disabled',
  },
  {
    matches: (ctx) => ctx.proposalTier === 'near' && ctx.nearMissCooldownActive,
    status: 'skipped',
    reason: 'near_miss_cooldown',
  },
  {
    matches: (ctx) => ctx.awaitingResend,
    status: 'skipped',
    reason: 'awaiting_resend',
  },
  {
    matches: (ctx) => ctx.isHistorical && !ctx.canProposeHistorical,
    status: 'deferred',
    reason: 'historical_budget_exhausted',
  },
  {
    matches: (ctx) => !ctx.isHistorical && ctx.proposalTier === 'pass' && !ctx.canProposePass,
    status: 'deferred',
    reason: 'proposal_budget_exhausted',
  },
]);

/**
 * Compute the next resend timestamp after sending `sentCount` cards so far.
 * Cards 1 and 2 wait 24h 10m; card 3 and onward wait 7 days.
 * @param {number} sentCount - total cards sent including the one just delivered
 * @param {Date} now - send timestamp
 * @returns {Date}
 */
export function computeNextResendAt(sentCount, now) {
  const delayMs = sentCount < RESEND_FAST_SEND_LIMIT
    ? RESEND_INITIAL_DELAY_MS
    : RESEND_WEEKLY_DELAY_MS;
  return new Date(now.getTime() + delayMs);
}

/**
 * Return the newest valid `clearedAt` epoch ms across stored auto gates, or null.
 * @param {Array<object>} autoGates
 * @returns {number | null}
 */
function newestAutoGateClearedMs(autoGates) {
  let newest = null;
  for (const gate of autoGates || []) {
    if (!gate?.clearedAt) continue;
    const ms = new Date(gate.clearedAt).getTime();
    if (Number.isFinite(ms) && ms > 0 && (newest === null || ms > newest)) {
      newest = ms;
    }
  }
  return newest;
}

/**
 * Whether an unanswered proposal's underlying logs are older than 30 days.
 * Counts from the newest `clearedAt` on its gates, falling back to `firstSentAt`.
 * @param {object | null | undefined} unanswered
 * @param {Date} now
 * @returns {boolean}
 */
export function isUnansweredExpired(unanswered, now) {
  if (!unanswered) return true;
  const newestCleared = newestAutoGateClearedMs(unanswered.autoGates);
  const firstSentMs = unanswered.firstSentAt ? new Date(unanswered.firstSentAt).getTime() : NaN;
  const anchorMs = newestCleared ?? (Number.isFinite(firstSentMs) ? firstSentMs : NaN);
  if (!Number.isFinite(anchorMs)) return true;
  return now.getTime() - anchorMs > GATE_PROGRESS_RETENTION_MS;
}

/**
 * Whether an incoming full clear during the resend wait should replace the stored
 * unanswered card data: never weaker (near cannot replace pass) and never older.
 * @param {object} existing - stored `unanswered` subdoc
 * @param {{ proposalTier: 'pass'|'near', autoGates: object[], isHistorical: boolean, now: Date }} incoming
 * @returns {boolean}
 */
function shouldReplaceUnanswered(existing, { proposalTier, autoGates, isHistorical, now }) {
  if (!existing) return false;
  if (existing.tier === 'pass' && proposalTier === 'near') return false;

  const existingCleared = newestAutoGateClearedMs(existing.autoGates);
  const existingFirstSent = existing.firstSentAt ? new Date(existing.firstSentAt).getTime() : NaN;
  const existingRefMs = existingCleared ?? (Number.isFinite(existingFirstSent) ? existingFirstSent : 0);

  const incomingCleared = newestAutoGateClearedMs(autoGates);
  if (incomingCleared !== null) {
    return incomingCleared >= existingRefMs;
  }
  if (isHistorical) return false;
  return now.getTime() >= existingRefMs;
}

/**
 * Normalize delivered DM message references for persistence on `unanswered`.
 * @param {Array<object>} dmMessages
 * @returns {Array<{ approverId: string, channelId: string, messageId: string }>}
 */
export function normalizeDmMessageRefs(dmMessages) {
  if (!Array.isArray(dmMessages)) return [];
  return dmMessages
    .filter((ref) => ref?.channelId && ref?.messageId)
    .map(({ approverId, channelId, messageId }) => ({
      approverId: String(approverId || ''),
      channelId: String(channelId || ''),
      messageId: String(messageId || ''),
    }));
}

/**
 * Build the PendingApproval payload shared by first-send proposals and resends.
 * @param {object} args
 * @returns {object}
 */
export function buildAutoWhitelistApprovalPayload({
  requestId,
  ownerGuildId = '',
  supportName,
  proposalTier,
  autoGates,
  raidLabel,
  source,
  reportedByDiscordId = '',
  reasonLang,
  autoSendCount = 1,
  now,
}) {
  const normalizedSource = source === 'public' ? 'public' : 'local';
  const sourceLabel = normalizedSource === 'public' ? 'Public log' : 'Local log';
  const logsUrl = (autoGates || []).map((entry) => entry?.logsUrl).find(Boolean) || '';
  const requesterId = /^\d{15,22}$/.test(String(reportedByDiscordId || '').trim())
    ? String(reportedByDiscordId).trim()
    : 'auto-whitelist';
  const reason = proposalTier === 'near'
    ? formatNearMissReason({ gates: autoGates, source: normalizedSource, lang: reasonLang })
    : formatAutoWhitelistReason({ source: normalizedSource, lang: reasonLang });

  return {
    requestId,
    guildId: ownerGuildId || '',
    channelId: '',
    type: 'white',
    name: supportName,
    reason,
    autoProposalTier: proposalTier,
    autoSendCount,
    autoGates,
    raid: raidLabel,
    logsUrl,
    imageUrl: '',
    imageMessageId: '',
    imageChannelId: '',
    scope: 'global',
    action: 'add',
    source: normalizedSource === 'public' ? 'auto-whitelist-public' : 'auto-whitelist-local',
    requestedByUserId: requesterId,
    requestedByTag: `Auto-whitelist (${sourceLabel})`,
    requestedByName: 'Auto-whitelist',
    requestedByDisplayName: `Auto-whitelist (${sourceLabel})`,
    createdAt: now,
  };
}

/**
 * Build the PendingApproval payload for an auto-blacklist first send or resend.
 * @param {object} args
 * @returns {object}
 */
export function buildAutoBlacklistApprovalPayload({
  requestId,
  ownerGuildId = '',
  supportName,
  autoGates,
  raidLabel,
  source,
  reportedByDiscordId = '',
  reasonLang,
  autoSendCount = 1,
  now,
}) {
  const normalizedSource = source === 'public' ? 'public' : 'local';
  const sourceLabel = normalizedSource === 'public' ? 'Public log' : 'Local log';
  const logsUrl = (autoGates || []).map((entry) => entry?.logsUrl).find(Boolean) || '';
  const requesterId = /^\d{15,22}$/.test(String(reportedByDiscordId || '').trim())
    ? String(reportedByDiscordId).trim()
    : 'auto-blacklist';
  const reason = formatAutoBlacklistReason({ source: normalizedSource, lang: reasonLang });

  return {
    requestId,
    guildId: ownerGuildId || '',
    channelId: '',
    type: 'black',
    name: supportName,
    reason,
    autoProposalTier: '',
    autoSendCount,
    autoGates,
    raid: raidLabel,
    logsUrl,
    imageUrl: '',
    imageMessageId: '',
    imageChannelId: '',
    scope: 'global',
    action: 'add',
    source: normalizedSource === 'public' ? 'auto-blacklist-public' : 'auto-blacklist-local',
    requestedByUserId: requesterId,
    requestedByTag: `Auto-blacklist (${sourceLabel})`,
    requestedByName: 'Auto-blacklist',
    requestedByDisplayName: `Auto-blacklist (${sourceLabel})`,
    createdAt: now,
  };
}

/**
 * Build list-collision, pending-approval, and owner-guild lookup helpers shared
 * by the live submitter and the unanswered-card resender.
 * @param {object} deps
 * @returns {{ findExistingListCollision: Function, hasPendingWhitelistProposal: Function, resolveOwnerGuild: Function }}
 */
export function createAutoWhitelistGuards({ client = null, ownerGuildId = '', models = {} } = {}) {
  const TrustedModel = models.TrustedUser || TrustedUser;
  const BlacklistModel = models.Blacklist || Blacklist;
  const WatchlistModel = models.Watchlist || Watchlist;
  const WhitelistModel = models.Whitelist || Whitelist;
  const PendingModel = models.PendingApproval || PendingApproval;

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
        model.findOne(query).collation(CASE_INSENSITIVE_COLLATION).select('_id').lean(),
      ),
    );
    const matchIndex = hits.findIndex(Boolean);
    return matchIndex >= 0 ? collisionSources[matchIndex].reason : null;
  }

  async function hasPendingWhitelistProposal(supportName) {
    const exactRegex = new RegExp(`^${escapeRegex(supportName)}$`, 'i');
    // Check both lists so one support name never has two open approval cards at once.
    const existing = await PendingModel.findOne({
      action: 'add',
      type: { $in: ['white', 'black'] },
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

  return {
    findExistingListCollision,
    hasPendingWhitelistProposal,
    resolveOwnerGuild,
  };
}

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

function parseClearedAt(candidate) {
  const raw = candidate?.clearedAtMs ?? candidate?.clearedAt;
  if (raw == null || raw === '') return null;
  const ms = raw instanceof Date ? raw.getTime() : Number(raw);
  if (Number.isFinite(ms) && ms > 0) return new Date(ms);
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return new Date(parsed);
  }
  return null;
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
      ...(entry.clearedAt ? { clearedAt: new Date(entry.clearedAt) } : {}),
      ...(entry.tier ? { tier: entry.tier } : {}),
      ...(entry.branch ? { branch: entry.branch } : {}),
      ...(entry.thresholdsTenths
        ? {
            thresholdsTenths: {
              brand: entry.thresholdsTenths.brand,
              buffAtk: entry.thresholdsTenths.buffAtk,
              identity: entry.thresholdsTenths.identity,
              identityZ2: entry.thresholdsTenths.identityZ2 ?? null,
            },
          }
        : {}),
      ...(entry.shortfallHundredths != null ? { shortfallHundredths: entry.shortfallHundredths } : {}),
      ...(entry.deaths != null ? { deaths: entry.deaths } : {}),
    }));
}

/**
 * Record one qualifying gate with two atomic updates, so syncs that report
 * gates of the same support at once never overwrite each other's entries. The
 * pull drops entries older than the 30-day retention window and any prior copy
 * of the same week + raid + gate, preserving current-week gates when an
 * older-week lookback gate arrives; the push keeps the newest MAX_STORED_GATE_ENTRIES.
 * @param {import('mongoose').Model} StateModel - WhitelistSupAutoState model
 * @param {object} options
 * @param {string} options.nameKey - normalized support name
 * @param {object} options.fields - name and class to keep current
 * @param {object} options.incoming - the gate entry to record
 * @param {Date} [options.now] - clock for 30-day pruning cutoff
 * @returns {Promise<object|null>} the state after the push
 */
async function recordGateProgress(StateModel, { nameKey, fields, incoming, now = new Date() }) {
  const cutoffDate = new Date(now.getTime() - GATE_PROGRESS_RETENTION_MS);
  const pullStale = () => StateModel.updateOne(
    { nameKey },
    {
      $set: fields,
      $setOnInsert: { nameKey },
      $pull: { gateProgress: { $or: [
        { seenAt: { $lt: cutoffDate } },
        { weekKey: incoming.weekKey, raid: incoming.raid, gate: incoming.gate },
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

function isGateSettledNotLow(state, { weekKey, raid, gate, now }) {
  return (state?.settledNotLowGates || []).some((entry) => (
    entry.weekKey === weekKey
    && entry.raid === raid
    && entry.gate === gate
    && (!entry.seenAt || now.getTime() - new Date(entry.seenAt).getTime() <= GATE_PROGRESS_RETENTION_MS)
  ));
}

function buildSettledGateKey(nameKey, weekKey, raid, gate) {
  return `${nameKey}::${weekKey}::${raid}::${gate}`;
}

function isDuplicateKeyBulkError(err) {
  return err?.code === 11000
    || (Array.isArray(err?.writeErrors) && err.writeErrors.length > 0 && err.writeErrors.every((entry) => entry?.code === 11000));
}

function buildSettledNotLowBulkOps(settledByName, now) {
  const cutoffDate = new Date(now.getTime() - GATE_PROGRESS_RETENTION_MS);
  const ops = [];
  for (const [nameKey, bucket] of settledByName.entries()) {
    const entries = [...bucket.gates.values()];
    if (entries.length === 0) continue;
    const gateKeys = entries.map(({ weekKey, raid, gate }) => ({ weekKey, raid, gate }));
    ops.push({
      updateOne: {
        filter: { nameKey },
        update: {
          $set: { name: bucket.name, className: bucket.className },
          $setOnInsert: { nameKey },
          $pull: {
            gateProgress: { $or: [{ seenAt: { $lt: cutoffDate } }, ...gateKeys] },
            settledNotLowGates: { $or: [{ seenAt: { $lt: cutoffDate } }, ...gateKeys] },
          },
        },
        upsert: true,
      },
    });
    ops.push({
      updateOne: {
        filter: { nameKey },
        update: {
          $push: {
            settledNotLowGates: { $each: entries, $slice: -MAX_STORED_GATE_ENTRIES },
          },
        },
      },
    });

    const gatesByWeekRaid = new Map();
    for (const { weekKey, raid, gate } of entries) {
      const groupKey = `${weekKey}::${raid}`;
      if (!gatesByWeekRaid.has(groupKey)) {
        gatesByWeekRaid.set(groupKey, { weekKey, raid, gates: [] });
      }
      gatesByWeekRaid.get(groupKey).gates.push(gate);
    }
    for (const { weekKey, raid, gates } of gatesByWeekRaid.values()) {
      ops.push({
        updateOne: {
          filter: {
            nameKey,
            'unanswered.weekKey': weekKey,
            'unanswered.raid': raid,
            'unanswered.autoGates.gate': { $in: gates },
          },
          update: { $unset: { unanswered: '' } },
        },
      });
    }
  }
  return ops;
}

async function flushSettledNotLowGates(StateModel, settledByName, { now = new Date(), logger = console } = {}) {
  if (!settledByName || settledByName.size === 0) return;
  const ops = buildSettledNotLowBulkOps(settledByName, now);
  if (ops.length === 0) return;
  try {
    await StateModel.bulkWrite(ops, { ordered: true });
  } catch (err) {
    if (isDuplicateKeyBulkError(err)) {
      try {
        await StateModel.bulkWrite(ops, { ordered: true });
        return;
      } catch (retryErr) {
        logger?.warn?.('[auto-blacklist] Settled-gate bulkWrite failed after duplicate-key retry:', retryErr?.message || retryErr);
        return;
      }
    }
    logger?.warn?.('[auto-blacklist] Settled-gate bulkWrite failed:', err?.message || err);
  }
}

async function reserveNearMissDailySlot(BudgetModel, { now, cap = DEFAULT_NEAR_MISS_DAILY_CAP }) {
  const dayKey = formatVnDayKey(now);
  const ensureDoc = () => BudgetModel.updateOne(
    { dayKey },
    { $setOnInsert: { dayKey, count: 0, createdAt: now } },
    { upsert: true },
  );
  try {
    await ensureDoc();
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
  const claimed = await BudgetModel.findOneAndUpdate(
    { dayKey, count: { $lt: cap } },
    { $inc: { count: 1 } },
    { returnDocument: 'after' },
  ).lean();
  return claimed ? dayKey : null;
}

async function refundNearMissDailySlot(BudgetModel, dayKey) {
  if (!dayKey) return;
  await BudgetModel.updateOne(
    { dayKey, count: { $gt: 0 } },
    { $inc: { count: -1 } },
  );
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
  const rawTag = entry.reason ? `${entry.status}/${entry.reason}` : entry.status;
  const statusTag = entry.listType === 'black' ? `black:${rawTag}` : rawTag;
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
  models = {},
  getConfigFn = getWhitelistSupAutoConfig,
  getBlacklistConfigFn,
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

  const resolvedGetBlacklistConfigFn = typeof getBlacklistConfigFn === 'function'
    ? getBlacklistConfigFn
    : () => getBlacklistSupAutoConfig({ connectDBFn });

  const PendingModel = models.PendingApproval || PendingApproval;
  const StateModel = models.WhitelistSupAutoState || WhitelistSupAutoState;
  const BlackStateModel = models.BlacklistSupAutoState || BlacklistSupAutoState;
  const NearMissBudgetModel = models.WhitelistSupAutoNearMissBudget || WhitelistSupAutoNearMissBudget;
  const BlackBudgetModel = models.BlacklistSupAutoBudget || BlacklistSupAutoBudget;
  const {
    findExistingListCollision,
    hasPendingWhitelistProposal,
    resolveOwnerGuild,
  } = createAutoWhitelistGuards({ client, ownerGuildId, models });

  async function processSingleCandidate(candidate, sharedConfig, batchContext) {
    const {
      source,
      weekKey: batchWeekKey,
      isHistorical: batchIsHistorical = false,
      reportedByDiscordId,
      now,
      canProposePass = true,
      canProposeHistorical = true,
      logItems = null,
    } = batchContext;
    const candidateWeekKey = String(candidate?.weekKey || '').trim() || batchWeekKey;
    const isHistorical = batchIsHistorical || candidate?.isHistorical === true;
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
    if (!evaluation.ok) {
      const resolvedRaid = resolveEligibleRaid(candidate?.raidKey, candidate?.difficulty)?.label
        || [candidate?.raidKey, candidate?.difficulty].filter(Boolean).join(':');
      const rawGate = String(candidate?.gate || '').trim().toUpperCase();
      return recordLog(
        {
          supportName: String(candidate?.support?.name || '').trim(),
          status: 'skipped',
          reason: evaluation.reason,
        },
        { raid: resolvedRaid, gate: rawGate, metrics: evaluation.metrics || null },
      );
    }

    const {
      supportName,
      className,
      raidLabel,
      requiredGates,
      gate,
      metrics,
      tier: gateTier,
      matchedBranch,
      thresholdsTenths,
      shortfallHundredths,
    } = evaluation;
    const nameKey = normalizeNameKey(supportName);

    const [collision, hasPending, currentState] = await Promise.all([
      findExistingListCollision(supportName),
      hasPendingWhitelistProposal(supportName),
      StateModel.findOne({ nameKey }).lean(),
    ]);
    const isActive = (until) => Boolean(until && new Date(until).getTime() > now.getTime());
    const nearMissCooldownActive = isActive(currentState?.nearMissRejectedUntil);
    // First match wins.
    const skipReason = [
      collision,
      hasPending && 'pending_exists',
      isActive(currentState?.rejectedUntil) && 'rejection_cooldown',
      gateTier === 'near' && nearMissCooldownActive && 'near_miss_cooldown',
    ].find(Boolean);
    if (skipReason) {
      return recordLog({ supportName, status: 'skipped', reason: skipReason }, { raid: raidLabel, gate });
    }

    const incomingGate = {
      weekKey: candidateWeekKey,
      raid: raidLabel,
      gate,
      encounterId: String(candidate?.encounterId || ''),
      source,
      tier: gateTier,
      branch: matchedBranch,
      thresholdsTenths: {
        brand: thresholdsTenths.brand,
        buffAtk: thresholdsTenths.buffAtk,
        identity: thresholdsTenths.identity,
        identityZ2: thresholdsTenths.identityZ2 ?? null,
      },
      shortfallHundredths,
      brandTenths: metrics.brandTenths,
      buffAtkTenths: metrics.buffAtkTenths,
      identityTenths: metrics.identityTenths,
      identityZ2Tenths: metrics.identityZ2Tenths ?? null,
      logsUrl: typeof candidate?.logsUrl === 'string' ? candidate.logsUrl.trim() : '',
      clearedAt: parseClearedAt(candidate),
      seenAt: now,
    };
    const updatedState = await recordGateProgress(StateModel, {
      nameKey,
      fields: { name: supportName, className },
      incoming: incomingGate,
      now,
    });

    const raidGates = (updatedState?.gateProgress || []).filter(
      (entry) => entry.weekKey === candidateWeekKey && entry.raid === raidLabel,
    );
    const passedGateSet = new Set(raidGates.map((entry) => entry.gate));
    const remainingGates = requiredGates.filter((required) => !passedGateSet.has(required));
    if (remainingGates.length > 0) {
      return recordLog({
        supportName,
        status: 'gate_recorded',
        tier: gateTier,
        raid: raidLabel,
        gate,
        remainingGates,
      });
    }

    const autoGates = toAutoGates(raidGates);
    const proposalTier = autoGates.some((entry) => entry.tier === 'near') ? 'near' : 'pass';
    const activeUnanswered = updatedState?.unanswered && !isUnansweredExpired(updatedState.unanswered, now)
      ? updatedState.unanswered
      : null;
    const gateBlock = PROPOSAL_GATE_RULES.find((rule) => rule.matches({
      proposalTier,
      nearMissMarginTenths: sharedConfig.nearMissMarginTenths,
      nearMissCooldownActive,
      awaitingResend: Boolean(activeUnanswered),
      isHistorical,
      canProposeHistorical,
      canProposePass,
    }));
    if (gateBlock) {
      if (gateBlock.reason === 'awaiting_resend') {
        if (shouldReplaceUnanswered(activeUnanswered, { proposalTier, autoGates, isHistorical, now })) {
          // Guard with unanswered.firstSentAt so a concurrent approve/reject $unset
          // cannot turn this $set into a half-populated unanswered subdocument.
          await StateModel.updateOne(
            { nameKey, 'unanswered.firstSentAt': { $exists: true } },
            {
              $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } },
              $set: {
                'unanswered.raid': raidLabel,
                'unanswered.tier': proposalTier,
                'unanswered.source': source,
                'unanswered.reportedByDiscordId': reportedByDiscordId || '',
                'unanswered.autoGates': autoGates,
              },
            },
          );
        } else {
          await StateModel.updateOne(
            { nameKey },
            { $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } } },
          );
        }
      }
      return recordLog({
        supportName,
        status: gateBlock.status,
        reason: gateBlock.reason,
        tier: proposalTier,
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

    let reservedNearMissDayKey = null;
    try {
      if (await hasPendingWhitelistProposal(supportName)) {
        await releaseLease();
        return recordLog({ supportName, status: 'skipped', reason: 'pending_exists' }, { raid: raidLabel, gate });
      }

      if (proposalTier === 'near') {
        reservedNearMissDayKey = await reserveNearMissDailySlot(NearMissBudgetModel, { now });
        if (!reservedNearMissDayKey) {
          await releaseLease();
          return recordLog({
            supportName,
            status: 'deferred',
            reason: 'near_miss_budget_exhausted',
            tier: 'near',
            raid: raidLabel,
            gate,
          });
        }
      }

      const requestId = randomUUID();
      const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
      const reasonLang = await resolveReasonLanguageFn(ownerGuildId);
      const payload = buildAutoWhitelistApprovalPayload({
        requestId,
        ownerGuildId,
        supportName,
        proposalTier,
        autoGates,
        raidLabel,
        source,
        reportedByDiscordId,
        reasonLang,
        autoSendCount: 1,
        now,
      });

      const ownerGuild = (await resolveOwnerGuild()) || { name: `Auto-whitelist (${sourceLabel})` };
      const delivery = await deliverAndPersistApproval({
        PendingApprovalModel: PendingModel,
        guild: ownerGuild,
        payload,
        sendListAddApprovalToApprovers,
        persistDeliveredApprovalFn,
        // Once DMs are delivered to approvers, keep the daily slot spent even if
        // post-delivery persistence throws.
        onDelivered: () => { reservedNearMissDayKey = null; },
        logPrefix: '[whitelist-sup-auto]',
      });
      if (!delivery?.success) {
        if (reservedNearMissDayKey) {
          await refundNearMissDailySlot(NearMissBudgetModel, reservedNearMissDayKey);
          reservedNearMissDayKey = null;
        }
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
      // Pull only this raid's gates for this week; gates from other raids or weeks stay.
      // The card is already with the approvers, so a failed write here must not turn the
      // result into an error the caller's budget would not count.
      const cleanUps = await Promise.allSettled([
        StateModel.updateOne(
          { nameKey },
          {
            $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } },
            $set: {
              lastProposalRequestId: requestId,
              lastProposalAt: now,
              unanswered: {
                raid: raidLabel,
                tier: proposalTier,
                source,
                reportedByDiscordId: reportedByDiscordId || '',
                autoGates,
                sentCount: 1,
                firstSentAt: now,
                nextSendAt: computeNextResendAt(1, now),
                lastDmMessages: normalizeDmMessageRefs(delivery?.deliveredDmMessages),
              },
            },
          },
        ),
        releaseLease(),
      ]);
      for (const { reason } of cleanUps.filter(({ status }) => status === 'rejected')) {
        logger?.warn?.('[whitelist-sup-auto] State clean-up after a delivered proposal failed:', reason?.message || reason);
      }

      return recordLog(
        {
          supportName,
          status: 'proposed',
          tier: proposalTier,
          requestId,
          raid: raidLabel,
        },
        { gate },
      );
    } catch (err) {
      if (reservedNearMissDayKey) {
        await refundNearMissDailySlot(NearMissBudgetModel, reservedNearMissDayKey).catch((refundErr) => {
          logger?.warn?.('[whitelist-sup-auto] Near-miss budget refund failed after proposal error:', refundErr?.message || refundErr);
        });
      }
      await releaseLease().catch((releaseErr) => {
        logger?.warn?.('[whitelist-sup-auto] Lease cleanup failed after proposal error:', releaseErr?.message || releaseErr);
      });
      throw err;
    }
  }

  function judgeBlacklistCandidate(candidate, blacklistConfig, whitelistConfig) {
    const evaluation = evaluateBlacklistCandidate(candidate, blacklistConfig);
    if (!evaluation.ok && evaluation.reason !== 'not_low_enough') {
      return { kind: 'invalid', evaluation };
    }
    // A gate that passes or nearly passes the whitelist never counts for the
    // blacklist, whatever thresholds are configured on either page.
    const wlMatched = Boolean(
      evaluation.ok
      && whitelistConfig?.thresholds
      && evaluateSupportCandidate(
        candidate,
        { ...whitelistConfig, enabled: true },
        { aggregationMode },
      ).ok,
    );
    if (!evaluation.ok || wlMatched) {
      return { kind: 'not_low', evaluation };
    }
    return { kind: 'low', evaluation };
  }

  function collectBlacklistBatchJudgments(candidates, blacklistConfig, whitelistConfig, { weekKey, isHistorical, now }) {
    const judgedByIndex = new Map();
    const settledByName = new Map();
    const settledKeySet = new Set();

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (isHistorical || candidate?.isHistorical === true) continue;
      const candidateWeekKey = String(candidate?.weekKey || '').trim() || weekKey;
      try {
        const judged = judgeBlacklistCandidate(candidate, blacklistConfig, whitelistConfig);
        judgedByIndex.set(i, { ...judged, candidateWeekKey });
        if (judged.kind === 'not_low') {
          const { supportName, className, raidLabel, gate } = judged.evaluation;
          const nameKey = normalizeNameKey(supportName);
          const gateKey = `${candidateWeekKey}::${raidLabel}::${gate}`;
          if (!settledByName.has(nameKey)) {
            settledByName.set(nameKey, { name: supportName, className, gates: new Map() });
          }
          const bucket = settledByName.get(nameKey);
          bucket.name = supportName;
          bucket.className = className;
          bucket.gates.set(gateKey, { weekKey: candidateWeekKey, raid: raidLabel, gate, seenAt: now });
          settledKeySet.add(buildSettledGateKey(nameKey, candidateWeekKey, raidLabel, gate));
        }
      } catch (err) {
        judgedByIndex.set(i, { kind: 'error', error: err, candidateWeekKey });
      }
    }

    return { judgedByIndex, settledByName, settledKeySet };
  }

  async function processBlacklistCandidate(candidate, blacklistConfig, whitelistConfig, batchContext) {
    const {
      source,
      weekKey: batchWeekKey,
      reportedByDiscordId,
      now,
      logItems = null,
      judged = null,
      settledKeySet = null,
    } = batchContext;
    const candidateWeekKey = judged?.candidateWeekKey || String(candidate?.weekKey || '').trim() || batchWeekKey;
    const recordLog = (outcome, meta = {}) => {
      logItems?.push({
        supportName: outcome.supportName,
        raid: outcome.raid || meta.raid || '',
        gate: outcome.gate || meta.gate || '',
        status: outcome.status,
        reason: outcome.reason || '',
        listType: 'black',
        remainingGates: outcome.remainingGates || null,
        metrics: meta.metrics || null,
      });
      return outcome;
    };

    if (judged?.kind === 'error') throw judged.error;
    const resolvedJudged = judged || judgeBlacklistCandidate(candidate, blacklistConfig, whitelistConfig);
    if (resolvedJudged.kind !== 'low') return null;

    const { supportName, className, raidLabel, requiredGates, gate, metrics, thresholdsTenths, deaths } = resolvedJudged.evaluation;
    const nameKey = normalizeNameKey(supportName);
    if (settledKeySet?.has(buildSettledGateKey(nameKey, candidateWeekKey, raidLabel, gate))) {
      return null;
    }

    const [collision, hasPending, currentState, whiteState] = await Promise.all([
      findExistingListCollision(supportName),
      hasPendingWhitelistProposal(supportName),
      BlackStateModel.findOne({ nameKey }).lean(),
      StateModel.findOne({ nameKey }).select('unanswered').lean(),
    ]);
    const isRejected = Boolean(currentState?.rejectedUntil && new Date(currentState.rejectedUntil).getTime() > now.getTime());
    const isSettledNotLow = isGateSettledNotLow(currentState, {
      weekKey: candidateWeekKey,
      raid: raidLabel,
      gate,
      now,
    });
    const hasActiveWhiteUnanswered = Boolean(
      whiteState?.unanswered && !isUnansweredExpired(whiteState.unanswered, now),
    );
    if (collision || hasPending || isRejected || isSettledNotLow || hasActiveWhiteUnanswered) return null;

    const incomingGate = {
      weekKey: candidateWeekKey,
      raid: raidLabel,
      gate,
      encounterId: String(candidate?.encounterId || ''),
      source,
      thresholdsTenths: {
        brand: thresholdsTenths.brand,
        buffAtk: thresholdsTenths.buffAtk,
        identity: thresholdsTenths.identity,
        identityZ2: thresholdsTenths.identityZ2 ?? null,
      },
      brandTenths: metrics.brandTenths,
      buffAtkTenths: metrics.buffAtkTenths,
      identityTenths: metrics.identityTenths,
      identityZ2Tenths: metrics.identityZ2Tenths ?? null,
      logsUrl: typeof candidate?.logsUrl === 'string' ? candidate.logsUrl.trim() : '',
      clearedAt: parseClearedAt(candidate),
      ...(deaths !== undefined ? { deaths } : {}),
      seenAt: now,
    };
    const updatedState = await recordGateProgress(BlackStateModel, {
      nameKey,
      fields: { name: supportName, className },
      incoming: incomingGate,
      now,
    });

    const raidGates = (updatedState?.gateProgress || []).filter(
      (entry) => entry.weekKey === candidateWeekKey
        && entry.raid === raidLabel
        && !isGateSettledNotLow(updatedState, { weekKey: candidateWeekKey, raid: raidLabel, gate: entry.gate, now }),
    );
    const recordedGateSet = new Set(raidGates.map((entry) => entry.gate));
    const remainingGates = requiredGates.filter((required) => !recordedGateSet.has(required));
    if (remainingGates.length > 0) {
      return recordLog({
        supportName,
        status: 'gate_recorded',
        listType: 'black',
        raid: raidLabel,
        gate,
        remainingGates,
      });
    }

    const autoGates = toAutoGates(raidGates);
    const activeUnanswered = updatedState?.unanswered && !isUnansweredExpired(updatedState.unanswered, now)
      ? updatedState.unanswered
      : null;
    if (activeUnanswered) {
      if (shouldReplaceUnanswered(activeUnanswered, { proposalTier: 'black', autoGates, isHistorical: false, now })) {
        await BlackStateModel.updateOne(
          { nameKey, 'unanswered.firstSentAt': { $exists: true } },
          {
            $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } },
            $set: {
              'unanswered.weekKey': candidateWeekKey,
              'unanswered.raid': raidLabel,
              'unanswered.tier': 'black',
              'unanswered.source': source,
              'unanswered.reportedByDiscordId': reportedByDiscordId || '',
              'unanswered.autoGates': autoGates,
            },
          },
        );
      } else {
        await BlackStateModel.updateOne(
          { nameKey },
          { $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } } },
        );
      }
      return null;
    }

    const leaseUntil = new Date(now.getTime() + PROPOSAL_LEASE_MS);
    const claimed = await BlackStateModel.findOneAndUpdate(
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
    if (!claimed) return null;

    const releaseLease = () => BlackStateModel.updateOne(
      { nameKey, proposalInFlightUntil: leaseUntil },
      { $set: { proposalInFlightUntil: null } },
    );

    let reservedDayKey = null;
    try {
      if (await hasPendingWhitelistProposal(supportName)) {
        await releaseLease();
        return null;
      }

      reservedDayKey = await reserveNearMissDailySlot(BlackBudgetModel, {
        now,
        cap: DEFAULT_BLACKLIST_DAILY_CAP,
      });
      if (!reservedDayKey) {
        await releaseLease();
        return recordLog({
          supportName,
          status: 'deferred',
          reason: 'blacklist_budget_exhausted',
          listType: 'black',
          raid: raidLabel,
          gate,
        });
      }

      const requestId = randomUUID();
      const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
      const reasonLang = await resolveReasonLanguageFn(ownerGuildId);
      const payload = buildAutoBlacklistApprovalPayload({
        requestId,
        ownerGuildId,
        supportName,
        autoGates,
        raidLabel,
        source,
        reportedByDiscordId,
        reasonLang,
        autoSendCount: 1,
        now,
      });

      const ownerGuild = (await resolveOwnerGuild()) || { name: `Auto-blacklist (${sourceLabel})` };
      const delivery = await deliverAndPersistApproval({
        PendingApprovalModel: PendingModel,
        guild: ownerGuild,
        payload,
        sendListAddApprovalToApprovers,
        persistDeliveredApprovalFn,
        onDelivered: () => { reservedDayKey = null; },
        logPrefix: '[auto-blacklist]',
      });
      if (!delivery?.success) {
        if (reservedDayKey) {
          await refundNearMissDailySlot(BlackBudgetModel, reservedDayKey);
          reservedDayKey = null;
        }
        await releaseLease();
        return recordLog(
          {
            supportName,
            status: 'delivery_failed',
            reason: delivery?.reason || 'approver_dm_failed',
            listType: 'black',
          },
          { raid: raidLabel, gate },
        );
      }

      const cleanUps = await Promise.allSettled([
        BlackStateModel.updateOne(
          { nameKey },
          {
            $pull: { gateProgress: { weekKey: candidateWeekKey, raid: raidLabel } },
            $set: {
              lastProposalRequestId: requestId,
              lastProposalAt: now,
              unanswered: {
                weekKey: candidateWeekKey,
                raid: raidLabel,
                tier: 'black',
                source,
                reportedByDiscordId: reportedByDiscordId || '',
                autoGates,
                sentCount: 1,
                firstSentAt: now,
                nextSendAt: computeNextResendAt(1, now),
                lastDmMessages: normalizeDmMessageRefs(delivery?.deliveredDmMessages),
              },
            },
          },
        ),
        releaseLease(),
      ]);
      for (const { reason } of cleanUps.filter(({ status }) => status === 'rejected')) {
        logger?.warn?.('[auto-blacklist] State clean-up after a delivered proposal failed:', reason?.message || reason);
      }

      return recordLog(
        {
          supportName,
          status: 'proposed',
          listType: 'black',
          requestId,
          raid: raidLabel,
        },
        { gate },
      );
    } catch (err) {
      if (reservedDayKey) {
        await refundNearMissDailySlot(BlackBudgetModel, reservedDayKey).catch((refundErr) => {
          logger?.warn?.('[auto-blacklist] Daily budget refund failed after proposal error:', refundErr?.message || refundErr);
        });
      }
      await releaseLease().catch((releaseErr) => {
        logger?.warn?.('[auto-blacklist] Lease cleanup failed after proposal error:', releaseErr?.message || releaseErr);
      });
      throw err;
    }
  }

  /**
   * Evaluate a batch of support candidates from Local Reader or Public logs.
   * @param {{ source?: 'local'|'public', weekKey?: string, isHistorical?: boolean, maxProposals?: number, maxHistoricalProposals?: number, candidates: object[] }} batch
   * @returns {Promise<{ enabled: boolean, whitelistEnabled: boolean, blacklistEnabled: boolean, results: object[], passProposedCount: number, nearProposedCount: number, blacklistProposedCount: number, blacklistBudgetExhausted: boolean }>}
   */
  async function evaluateCandidates(batch = {}) {
    await connectDBFn();
    const now = nowFn();
    const source = batch.source === 'public' ? 'public' : 'local';
    const weekKey = String(batch.weekKey || '').trim() || defaultWeekKey(now);
    const isHistorical = batch.isHistorical === true;
    const candidates = Array.isArray(batch.candidates) ? batch.candidates : [];

    const [sharedConfig, blacklistConfig] = await Promise.all([
      getConfigFn(),
      resolvedGetBlacklistConfigFn(),
    ]);
    const whitelistEnabled = sharedConfig?.enabled === true;
    const blacklistEnabled = blacklistConfig?.enabled === true;
    if (!whitelistEnabled && !blacklistEnabled) {
      logger?.log?.(`[whitelist-sup-auto] evaluate source=${source} week=${weekKey} enabled=false count=${candidates.length}`);
      return {
        enabled: false,
        whitelistEnabled: false,
        blacklistEnabled: false,
        results: [],
        passProposedCount: 0,
        nearProposedCount: 0,
        blacklistProposedCount: 0,
        blacklistBudgetExhausted: false,
      };
    }

    const reportedByDiscordId = String(batch.reportedByDiscordId || '').trim();
    const maxProposals = Number.isInteger(batch.maxProposals) && batch.maxProposals >= 0
      ? batch.maxProposals
      : null;
    // Historical requests fail closed to 0 when maxHistoricalProposals is missing or invalid.
    const maxHistoricalProposals = Number.isInteger(batch.maxHistoricalProposals) && batch.maxHistoricalProposals >= 0
      ? batch.maxHistoricalProposals
      : 0;

    let remainingPassProposals = maxProposals;
    let remainingHistoricalProposals = maxHistoricalProposals;
    let passProposedCount = 0;
    let nearProposedCount = 0;
    let blacklistProposedCount = 0;
    let blacklistBudgetExhausted = false;
    const results = [];
    const logItems = [];

    // Pre-judge current-week candidates in memory and flush all not-low settled
    // gates in one bulkWrite so a 64-candidate batch pays one DB round-trip.
    const blacklistBatch = blacklistEnabled
      ? collectBlacklistBatchJudgments(candidates, blacklistConfig, sharedConfig, { weekKey, isHistorical, now })
      : null;
    if (blacklistBatch?.settledByName.size > 0) {
      await flushSettledNotLowGates(BlackStateModel, blacklistBatch.settledByName, { now, logger });
    }

    for (let idx = 0; idx < candidates.length; idx += 1) {
      const candidate = candidates[idx];
      const candidateHistorical = isHistorical || candidate?.isHistorical === true;
      if (whitelistEnabled) {
        let outcome;
        try {
          outcome = await processSingleCandidate(candidate, sharedConfig, {
            source,
            weekKey,
            isHistorical: candidateHistorical,
            reportedByDiscordId,
            now,
            canProposePass: remainingPassProposals === null || remainingPassProposals > 0,
            canProposeHistorical: remainingHistoricalProposals > 0,
            logItems,
          });
        } catch (err) {
          const supportName = String(candidate?.support?.name || '').trim();
          const reason = err?.message || 'candidate_error';
          logger?.warn?.(
            `[whitelist-sup-auto] candidate failed source=${source} week=${weekKey} support=${supportName || 'unknown'}:`,
            reason,
          );
          outcome = {
            supportName,
            status: 'error',
            reason,
          };
          logItems.push({
            supportName: supportName || 'unknown',
            status: 'error',
            reason,
            raid: '',
            gate: String(candidate?.gate || '').trim(),
          });
        }
        if (outcome.status === 'proposed') {
          if (outcome.tier === 'near') {
            nearProposedCount += 1;
          } else {
            passProposedCount += 1;
            if (!candidateHistorical && remainingPassProposals !== null) {
              remainingPassProposals = Math.max(0, remainingPassProposals - 1);
            }
          }
          if (candidateHistorical) {
            remainingHistoricalProposals = Math.max(0, remainingHistoricalProposals - 1);
          }
        }
        results.push(outcome);
      }

      if (blacklistEnabled && !candidateHistorical) {
        let blackOutcome = null;
        try {
          blackOutcome = await processBlacklistCandidate(candidate, blacklistConfig, sharedConfig, {
            source,
            weekKey,
            reportedByDiscordId,
            now,
            logItems,
            judged: blacklistBatch?.judgedByIndex.get(idx) || null,
            settledKeySet: blacklistBatch?.settledKeySet || null,
          });
        } catch (err) {
          const supportName = String(candidate?.support?.name || '').trim();
          const reason = err?.message || 'candidate_error';
          logger?.warn?.(
            `[auto-blacklist] candidate failed source=${source} week=${weekKey} support=${supportName || 'unknown'}:`,
            reason,
          );
          blackOutcome = {
            supportName,
            status: 'error',
            reason,
            listType: 'black',
          };
          logItems.push({
            supportName: supportName || 'unknown',
            status: 'error',
            reason,
            listType: 'black',
            raid: '',
            gate: String(candidate?.gate || '').trim(),
          });
        }
        if (blackOutcome) {
          if (blackOutcome.status === 'proposed') blacklistProposedCount += 1;
          if (blackOutcome.reason === 'blacklist_budget_exhausted') blacklistBudgetExhausted = true;
          results.push(blackOutcome);
        }
      }
    }
    const itemsText = logItems.map(formatEvaluateLogItem).join('; ');
    logger?.log?.(`[whitelist-sup-auto] evaluate source=${source} week=${weekKey} count=${candidates.length} items=[${itemsText}]`);
    return {
      enabled: true,
      whitelistEnabled,
      blacklistEnabled,
      results,
      passProposedCount,
      nearProposedCount,
      blacklistProposedCount,
      blacklistBudgetExhausted,
    };
  }

  return { evaluateCandidates };
}
