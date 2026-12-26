import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { openTestMongo } from './helpers/mongo.js';
import Blacklist from '../bot/models/Blacklist.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import UserPreference from '../bot/models/UserPreference.js';
import Watchlist from '../bot/models/Watchlist.js';
import Whitelist from '../bot/models/Whitelist.js';
import WhitelistSupAutoConfig from '../bot/models/WhitelistSupAutoConfig.js';
import WhitelistSupAutoNearMissBudget from '../bot/models/WhitelistSupAutoNearMissBudget.js';
import WhitelistSupAutoState from '../bot/models/WhitelistSupAutoState.js';
import {
  getWhitelistSupAutoConfig,
  setWhitelistSupAutoEnabled,
  setWhitelistSupAutoNearMissMargin,
  stampSupportAutoNearMissRejectionCooldown,
  stampSupportAutoRejectionCooldown,
} from '../bot/services/whitelist-sup-auto/store.js';
import { createAutoWhitelistSubmitter } from '../bot/services/whitelist-sup-auto/submitter.js';
import { createAutoWhitelistResender } from '../bot/services/whitelist-sup-auto/resend.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { createListAddOverwriteButtonHandler } from '../bot/handlers/list/add/overwriteButton.js';
import { buildSupersededApprovalMessage } from '../bot/handlers/list/approvalCards.js';
import { startWhitelistSupAutoBridge } from '../bot/app/lifecycle.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MIN_MS = 60 * 1000;

let mongo;
const noopConnect = async () => {};

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'wsa_resend', replSet: false });
  await mongoose.connect(mongo.uri);
  await Promise.all([
    Blacklist.init(),
    PendingApproval.init(),
    TrustedUser.init(),
    UserPreference.init(),
    Watchlist.init(),
    Whitelist.init(),
    WhitelistSupAutoConfig.init(),
    WhitelistSupAutoNearMissBudget.init(),
    WhitelistSupAutoState.init(),
  ]);
});

test.after(async () => {
  clearUserLanguageCache();
  await mongo?.close();
});

test.beforeEach(async () => {
  clearUserLanguageCache();
  await Promise.all([
    Blacklist.deleteMany({}),
    PendingApproval.deleteMany({}),
    TrustedUser.deleteMany({}),
    UserPreference.deleteMany({}),
    Watchlist.deleteMany({}),
    Whitelist.deleteMany({}),
    WhitelistSupAutoConfig.deleteMany({}),
    WhitelistSupAutoNearMissBudget.deleteMany({}),
    WhitelistSupAutoState.deleteMany({}),
  ]);
});

function goodCandidate(overrides = {}) {
  const support = overrides.support || { name: 'Aurelia', className: 'Paladin', spec: 'Blessed Aura' };
  return {
    encounterId: 'enc-1',
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    isBus: false,
    support,
    dpsRows: [
      { totalDmg: 10000, brandDmg: 9500, buffAtkDmg: 9600, identityDmg: 7000 },
      { totalDmg: 10000, brandDmg: 9400, buffAtkDmg: 9500, identityDmg: 6800 },
      { totalDmg: 10000, brandDmg: 9600, buffAtkDmg: 9700, identityDmg: 7200 },
    ],
    ...overrides,
  };
}

function nearCandidate(overrides = {}) {
  return goodCandidate({
    dpsRows: [
      { totalDmg: 10000, brandDmg: 9500, buffAtkDmg: 8950, identityDmg: 7000 },
      { totalDmg: 10000, brandDmg: 9500, buffAtkDmg: 8950, identityDmg: 7000 },
      { totalDmg: 10000, brandDmg: 9500, buffAtkDmg: 8950, identityDmg: 7000 },
    ],
    ...overrides,
  });
}

function makeHarness({ nowRef, failDelivery = () => false, beforeSend = null } = {}) {
  const sent = [];
  const superseded = [];
  let seq = 0;

  const sendListAddApprovalToApprovers = async (_guild, payload, options = {}) => {
    const approverIds = ['approver-1'];
    if (typeof beforeSend === 'function') await beforeSend(payload);
    if (typeof options.beforeDeliver === 'function') {
      await options.beforeDeliver({ approverIds, snapshot: null });
    }
    if (failDelivery(payload)) {
      return { success: false, reason: 'no approver reachable' };
    }
    seq += 1;
    const deliveredDmMessages = [
      { approverId: 'approver-1', channelId: 'dm-1', messageId: `msg-${seq}` },
    ];
    sent.push({ payload, deliveredDmMessages });
    return {
      success: true,
      deliveredApproverIds: approverIds,
      deliveredDmMessages,
    };
  };

  const syncApproverDmMessages = async (refContainer, builder) => {
    superseded.push({
      dmMessages: refContainer.approverDmMessages,
      builtVi: typeof builder === 'function' ? builder('vi') : builder,
    });
  };

  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    nowFn: () => nowRef.now,
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    resolveReasonLanguageFn: async () => 'vi',
    sendListAddApprovalToApprovers,
    logger: { log() {}, warn() {}, error() {} },
  });

  const resender = createAutoWhitelistResender({
    client: {},
    ownerGuildId: 'owner-guild-1',
    nowFn: () => nowRef.now,
    connectDBFn: noopConnect,
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    resolveReasonLanguageFn: async () => 'vi',
    sendListAddApprovalToApprovers,
    syncApproverDmMessages,
    buildSupersededMessageFn: buildSupersededApprovalMessage,
    logger: { log() {}, warn() {}, error() {} },
  });

  return { submitter, resender, sent, superseded };
}

async function proposeFirstCard(submitter, { name = 'Aurelia', clearedAtMs, weekKey = '2026-12-09', near = false } = {}) {
  const make = near ? nearCandidate : goodCandidate;
  const g1 = make({
    gate: 'G1',
    encounterId: `enc-${name}-1`,
    logsUrl: 'https://lostark.bible/logs/g1',
    support: { name, className: 'Paladin', spec: 'Blessed Aura' },
    ...(clearedAtMs ? { clearedAtMs } : {}),
  });
  const g2 = make({
    gate: 'G2',
    encounterId: `enc-${name}-2`,
    logsUrl: 'https://lostark.bible/logs/g2',
    support: { name, className: 'Paladin', spec: 'Blessed Aura' },
    ...(clearedAtMs ? { clearedAtMs } : {}),
  });
  return submitter.evaluateCandidates({
    source: 'public',
    weekKey,
    candidates: [g1, g2],
  });
}

test('1. unanswered for a day sends a second card with sentCount 2, autoSendCount 2, and closes the previous DM', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent, superseded } = makeHarness({ nowRef });

  const first = await proposeFirstCard(submitter, { clearedAtMs: day0.getTime() });
  assert.equal(first.results[1].status, 'proposed');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.autoSendCount, 1);

  const stateAfterFirst = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.equal(stateAfterFirst.unanswered?.sentCount, 1);
  assert.equal(new Date(stateAfterFirst.unanswered.nextSendAt).getTime(), day0.getTime() + DAY_MS + 10 * MIN_MS);
  assert.deepEqual(stateAfterFirst.unanswered.lastDmMessages, sent[0].deliveredDmMessages);

  // Simulate 24h TTL expiry of card 1 and advance past 24h 10m.
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 11 * MIN_MS);

  const run = await resender.runResendPass();
  assert.equal(run.sent, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.autoSendCount, 2);
  assert.notEqual(sent[1].payload.requestId, sent[0].payload.requestId);

  const savedPending = await PendingApproval.findOne({ requestId: sent[1].payload.requestId }).lean();
  assert.equal(savedPending.autoSendCount, 2);

  const stateAfterSecond = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.equal(stateAfterSecond.unanswered.sentCount, 2);
  assert.deepEqual(stateAfterSecond.unanswered.lastDmMessages, sent[1].deliveredDmMessages);
  assert.equal(superseded.length, 1);
  assert.deepEqual(superseded[0].dmMessages, sent[0].deliveredDmMessages);
});

test('2. after the third unanswered card nothing goes out on days 3 to 8 and card 4 sends on day 9', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { clearedAtMs: day0.getTime() });
  // Day 1 -> card 2
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);
  assert.equal((await resender.runResendPass()).sent, 1);
  assert.equal(sent.at(-1).payload.autoSendCount, 2);

  // Day 2 -> card 3
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(nowRef.now.getTime() + DAY_MS + 15 * MIN_MS);
  const card3SentAt = nowRef.now;
  assert.equal((await resender.runResendPass()).sent, 1);
  assert.equal(sent.at(-1).payload.autoSendCount, 3);

  // Days 3 to 8: card 3 expires, no resend happens before +7 days.
  await PendingApproval.deleteMany({});
  for (let offsetDays = 1; offsetDays <= 6; offsetDays += 1) {
    nowRef.now = new Date(card3SentAt.getTime() + offsetDays * DAY_MS);
    assert.equal((await resender.runResendPass()).sent, 0, `day +${offsetDays} after card 3 must stay quiet`);
  }

  // Day 9 (+7 days after card 3) -> card 4.
  nowRef.now = new Date(card3SentAt.getTime() + 7 * DAY_MS + MIN_MS);
  assert.equal((await resender.runResendPass()).sent, 1);
  assert.equal(sent.at(-1).payload.autoSendCount, 4);
  const state = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.equal(state.unanswered.sentCount, 4);
  assert.equal(new Date(state.unanswered.nextSendAt).getTime(), nowRef.now.getTime() + 7 * DAY_MS);
});

test('3. approved, rejected, or watchlisted meanwhile sends no card and clears unanswered', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { name: 'ManualWhite', clearedAtMs: day0.getTime() });
  await proposeFirstCard(submitter, { name: 'ManualWatch', clearedAtMs: day0.getTime() });
  await proposeFirstCard(submitter, { name: 'RejectedSup', clearedAtMs: day0.getTime() });
  await proposeFirstCard(submitter, { name: 'SkippedNear', clearedAtMs: day0.getTime(), near: true });
  assert.equal(sent.length, 4);

  await Whitelist.create({ name: 'ManualWhite', nameKey: 'manualwhite', reason: 'good' });
  await Watchlist.create({ name: 'ManualWatch', nameKey: 'manualwatch', reason: 'watch' });
  await stampSupportAutoRejectionCooldown('RejectedSup', { now: day0, connectDBFn: noopConnect });
  await stampSupportAutoNearMissRejectionCooldown('SkippedNear', { now: day0, connectDBFn: noopConnect });

  // Cooldown stamps clear unanswered immediately.
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'rejectedsup' }).lean()).unanswered, undefined);
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'skippednear' }).lean()).unanswered, undefined);

  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);
  const run = await resender.runResendPass();
  assert.equal(run.sent, 0);
  assert.equal(run.cleared, 2);
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'manualwhite' }).lean()).unanswered, undefined);
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'manualwatch' }).lean()).unanswered, undefined);
});

test('4. approved then removed from whitelist before nextSendAt sends no zombie resend', async (t) => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { name: 'ZombieSup', clearedAtMs: day0.getTime() });
  assert.ok((await WhitelistSupAutoState.findOne({ nameKey: 'zombiesup' }).lean()).unanswered);
  const pending = await PendingApproval.findOne({ name: 'ZombieSup' }).lean();
  assert.ok(pending);

  const approveHandler = createListAddApprovalButtonHandler({
    syncApproverDmMessages: async () => {},
    executeListAddToDatabase: async () => {
      await Whitelist.create({ name: 'ZombieSup', nameKey: 'zombiesup', reason: 'ok' });
      return { ok: true, content: 'Saved' };
    },
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    findRosterSnapshot: async () => null,
  });

  await approveHandler({
    customId: `listadd_approve:${pending.requestId}`,
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-1' },
    deferUpdate: async () => {},
    editReply: async () => {},
  });

  // Remove the support from Whitelist before nextSendAt arrives.
  await Whitelist.deleteMany({ nameKey: 'zombiesup' });
  const stateAfterApprove = await WhitelistSupAutoState.findOne({ nameKey: 'zombiesup' }).lean();
  assert.equal(stateAfterApprove.unanswered, undefined, 'approving an auto proposal must clear unanswered');

  nowRef.now = new Date(day0.getTime() + 10 * DAY_MS);
  const run = await resender.runResendPass();
  assert.equal(run.sent, 0);

  // Duplicate Keep Existing also clears unanswered.
  await proposeFirstCard(submitter, { name: 'DupeKeepSup', clearedAtMs: day0.getTime() });
  assert.ok((await WhitelistSupAutoState.findOne({ nameKey: 'dupekeepsup' }).lean()).unanswered);
  const dupePending = await PendingApproval.findOne({ name: 'DupeKeepSup' }).lean();
  const overwriteHandler = createListAddOverwriteButtonHandler({
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    findRosterSnapshot: async () => null,
  });
  await overwriteHandler({
    customId: `listadd_keep:${dupePending.requestId}`,
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-2' },
    deferUpdate: async () => {},
    editReply: async () => {},
  });
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'dupekeepsup' }).lean()).unanswered, undefined);
});

test('5. a reject and a resend run at the same moment send no duplicate card', async (t) => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { name: 'RaceRejectSup', clearedAtMs: day0.getTime() });
  const pending = await PendingApproval.findOne({ name: 'RaceRejectSup' }).lean();
  assert.equal(sent.length, 1);

  // Advance clock past nextSendAt while PendingApproval has not yet been swept by TTL.
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  const events = [];
  const origDeleteOne = PendingApproval.deleteOne.bind(PendingApproval);
  t.mock.method(PendingApproval, 'deleteOne', async (...args) => {
    events.push('deletePending');
    return origDeleteOne(...args);
  });

  const rejectHandler = createListAddApprovalButtonHandler({
    syncApproverDmMessages: async () => {},
    executeListAddToDatabase: async () => assert.fail('Reject must not add'),
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    findRosterSnapshot: async () => null,
    onAutoWhitelistRejected: async (name) => {
      events.push('stampCooldown');
      await stampSupportAutoRejectionCooldown(name, { now: nowRef.now, connectDBFn: noopConnect });
    },
  });

  await Promise.all([
    rejectHandler({
      customId: `listadd_reject:${pending.requestId}`,
      user: { id: 'approver-1', tag: 'Approver' },
      client: { guilds: { cache: new Map() } },
      message: { id: 'msg-1' },
      deferUpdate: async () => {},
      editReply: async () => {},
    }),
    resender.runResendPass(),
  ]);

  assert.equal(events.indexOf('stampCooldown') < events.indexOf('deletePending'), true, 'cooldown + unanswered clear must run before PendingApproval deletion');
  assert.equal(sent.length, 1, 'overlapping reject and resend must not send a second card');
});

test('6. two resend runs at the same moment send exactly one card', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({
    nowRef,
    beforeSend: async () => { await new Promise((resolve) => setTimeout(resolve, 40)); },
  });

  await proposeFirstCard(submitter, { clearedAtMs: day0.getTime() });
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  const [r1, r2] = await Promise.all([
    resender.runResendPass(),
    resender.runResendPass(),
  ]);

  assert.equal(r1.sent + r2.sent, 1);
  assert.equal(sent.length, 2);
});

test('7. a process dying between lease claim and send does not lose the card on a later run', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { clearedAtMs: day0.getTime() });
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  // Simulate a crashed process that claimed the 1-minute lease and died before sending.
  const leaseUntil = new Date(nowRef.now.getTime() + 60_000);
  await WhitelistSupAutoState.updateOne(
    { nameKey: 'aurelia' },
    { $set: { proposalInFlightUntil: leaseUntil } },
  );

  // While lease is live, another run does not send.
  assert.equal((await resender.runResendPass()).sent, 0);

  // Once the 1-minute lease expires, the next run picks it up cleanly because nextSendAt did not move.
  nowRef.now = new Date(leaseUntil.getTime() + 1_000);
  assert.equal((await resender.runResendPass()).sent, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.autoSendCount, 2);
});

test('8. when no approver is reachable, sentCount stays unchanged, previous DM keeps its buttons, and next run retries', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  let blockDelivery = false;
  const { submitter, resender, sent, superseded } = makeHarness({
    nowRef,
    failDelivery: () => blockDelivery,
  });

  await proposeFirstCard(submitter, { clearedAtMs: day0.getTime() });
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  blockDelivery = true;
  const failedRun = await resender.runResendPass();
  assert.equal(failedRun.sent, 0);
  assert.equal(failedRun.failed, 1);
  assert.equal(superseded.length, 0, 'failed resend must not strip buttons from the previous DM');

  const afterFail = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.equal(afterFail.unanswered.sentCount, 1);
  assert.equal(afterFail.proposalInFlightUntil, null);

  // 30 minutes later, delivery recovers and card 2 goes out cleanly.
  blockDelivery = false;
  nowRef.now = new Date(nowRef.now.getTime() + 30 * MIN_MS + 1_000);
  const retryRun = await resender.runResendPass();
  assert.equal(retryRun.sent, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.autoSendCount, 2);
  assert.equal(superseded.length, 1);
});

test('9. new full clear during wait skips with awaiting_resend, upgrades near->pass, never downgrades pass->near, never overwrites newer with older', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await setWhitelistSupAutoNearMissMargin(10, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  // Card 1 is a near-miss on day 0.
  await proposeFirstCard(submitter, { name: 'UpgradeSup', clearedAtMs: day0.getTime(), near: true });
  await PendingApproval.deleteMany({});

  // Single gate (G1) during wait still records gate_recorded.
  const day0Plus6h = new Date(day0.getTime() + 6 * HOUR_MS);
  nowRef.now = day0Plus6h;
  const g1Res = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [goodCandidate({
      gate: 'G1',
      encounterId: 'enc-upg-1',
      logsUrl: 'https://lostark.bible/logs/new-g1',
      clearedAtMs: day0Plus6h.getTime(),
      support: { name: 'UpgradeSup', className: 'Paladin', spec: 'Blessed Aura' },
    })],
  });
  assert.equal(g1Res.results[0].status, 'gate_recorded');

  // G2 completes a newer full-pass clear during wait: awaiting_resend, no early card, upgrades tier to pass and pulls gateProgress.
  const g2Res = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [goodCandidate({
      gate: 'G2',
      encounterId: 'enc-upg-2',
      logsUrl: 'https://lostark.bible/logs/new-g2',
      clearedAtMs: day0Plus6h.getTime(),
      support: { name: 'UpgradeSup', className: 'Paladin', spec: 'Blessed Aura' },
    })],
  });
  assert.equal(g2Res.results[0].status, 'skipped');
  assert.equal(g2Res.results[0].reason, 'awaiting_resend');
  assert.equal(sent.length, 1, 'must not send early');

  const upgraded = await WhitelistSupAutoState.findOne({ nameKey: 'upgradesup' }).lean();
  assert.equal(upgraded.gateProgress.length, 0, 'consumed raid gates must be pulled');
  assert.equal(upgraded.unanswered.tier, 'pass');
  assert.equal(upgraded.unanswered.autoGates[0].logsUrl, 'https://lostark.bible/logs/new-g1');
  assert.equal(upgraded.unanswered.sentCount, 1);

  // Now a newer near-miss clear must NOT downgrade pass -> near.
  const day0Plus12h = new Date(day0.getTime() + 12 * HOUR_MS);
  nowRef.now = day0Plus12h;
  const downgradeRes = await proposeFirstCard(submitter, {
    name: 'UpgradeSup',
    clearedAtMs: day0Plus12h.getTime(),
    weekKey: '2026-12-09',
    near: true,
  });
  assert.equal(downgradeRes.results[1].reason, 'awaiting_resend');
  const afterNear = await WhitelistSupAutoState.findOne({ nameKey: 'upgradesup' }).lean();
  assert.equal(afterNear.unanswered.tier, 'pass');
  assert.equal(afterNear.unanswered.autoGates[0].logsUrl, 'https://lostark.bible/logs/new-g1');

  // An older historical lookback full pass must NOT overwrite the newer clear.
  const olderMs = day0.getTime() - 10 * DAY_MS;
  const oldRes = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-11-25',
    isHistorical: true,
    maxHistoricalProposals: 2,
    candidates: [
      goodCandidate({ gate: 'G1', encounterId: 'old-1', logsUrl: 'https://lostark.bible/logs/old-g1', clearedAtMs: olderMs, support: { name: 'UpgradeSup', className: 'Paladin', spec: 'Blessed Aura' } }),
      goodCandidate({ gate: 'G2', encounterId: 'old-2', logsUrl: 'https://lostark.bible/logs/old-g2', clearedAtMs: olderMs, support: { name: 'UpgradeSup', className: 'Paladin', spec: 'Blessed Aura' } }),
    ],
  });
  assert.equal(oldRes.results[1].reason, 'awaiting_resend');
  const afterOld = await WhitelistSupAutoState.findOne({ nameKey: 'upgradesup' }).lean();
  assert.equal(afterOld.unanswered.autoGates[0].logsUrl, 'https://lostark.bible/logs/new-g1');

  // When day 1 arrives, card 2 uses the upgraded pass gates.
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);
  assert.equal((await resender.runResendPass()).sent, 1);
  assert.equal(sent[1].payload.autoProposalTier, 'pass');
  assert.equal(sent[1].payload.autoGates[0].logsUrl, 'https://lostark.bible/logs/new-g1');
});

test('10. logs older than 30 days from newest clearedAt are cleared without sending', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const oldClearMs = day0.getTime() - 29 * DAY_MS - 12 * HOUR_MS;
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { clearedAtMs: oldClearMs });
  await PendingApproval.deleteMany({});

  // Advance 24h 15m -> newest clearedAt is now > 30 days old.
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);
  const run = await resender.runResendPass();
  assert.equal(run.sent, 0);
  assert.equal(run.cleared, 1);
  assert.equal(sent.length, 1);
  assert.equal((await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean()).unanswered, undefined);
});

test('11. auto-whitelist off sends nothing and preserves schedule; near-miss off skips near cards only', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await setWhitelistSupAutoNearMissMargin(10, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { name: 'PassSup', clearedAtMs: day0.getTime() });
  await proposeFirstCard(submitter, { name: 'NearSup', clearedAtMs: day0.getTime(), near: true });
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  // Turn whole feature OFF -> nothing sent, both unanswered schedules preserved.
  await setWhitelistSupAutoEnabled(false, {}, { connectDBFn: noopConnect });
  const offRun = await resender.runResendPass();
  assert.equal(offRun.enabled, false);
  assert.equal(offRun.sent, 0);
  assert.ok((await WhitelistSupAutoState.findOne({ nameKey: 'passsup' }).lean()).unanswered);
  assert.ok((await WhitelistSupAutoState.findOne({ nameKey: 'nearsup' }).lean()).unanswered);

  // Turn feature ON, near-miss OFF -> PassSup sends, NearSup is skipped untouched.
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await setWhitelistSupAutoNearMissMargin(0, {}, { connectDBFn: noopConnect });
  const passOnlyRun = await resender.runResendPass();
  assert.equal(passOnlyRun.sent, 1);
  assert.equal(sent.at(-1).payload.name, 'PassSup');
  const nearState = await WhitelistSupAutoState.findOne({ nameKey: 'nearsup' }).lean();
  assert.equal(nearState.unanswered.sentCount, 1);
});

test('12. legacy state without unanswered behaves as today and bridge starts and stops the resend scheduler', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender } = makeHarness({ nowRef });

  await WhitelistSupAutoState.create({
    nameKey: 'legacysup',
    name: 'LegacySup',
    className: 'Paladin',
    gateProgress: [],
    lastProposalRequestId: 'old-req',
    lastProposalAt: new Date(day0.getTime() - 2 * DAY_MS),
  });

  // Resender ignores legacy state cleanly.
  assert.equal((await resender.runResendPass()).sent, 0);

  // Legacy state still accepts new clears normally.
  const res = await proposeFirstCard(submitter, { name: 'LegacySup', clearedAtMs: day0.getTime() });
  assert.equal(res.results[1].status, 'proposed');

  // Bridge starts and stops the resend scheduler together with the HTTP server.
  let started = 0;
  let stopped = 0;
  const handle = startWhitelistSupAutoBridge({}, {
    secret: 'valid-secret-for-resend-bridge-1234',
    port: 0,
    host: '127.0.0.1',
    logger: { log() {}, warn() {}, error() {} },
    getConfigFn: async () => ({ enabled: false }),
    getBlacklistConfigFn: async () => ({ enabled: false }),
    startResendFn: () => {
      started += 1;
      return { stop() { stopped += 1; } };
    },
  });
  assert.equal(started, 1);
  await handle.ready;
  await handle.stop();
  assert.equal(stopped, 1);
});

test('13. one resend run sends at most 5 cards (D5), oldest nextSendAt first', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  for (let i = 1; i <= 6; i += 1) {
    nowRef.now = new Date(day0.getTime() + i * MIN_MS);
    await proposeFirstCard(submitter, { name: `CapSup${i}`, clearedAtMs: nowRef.now.getTime() });
  }
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 30 * MIN_MS);

  const firstRun = await resender.runResendPass();
  assert.equal(firstRun.sent, 5);
  assert.deepEqual(
    sent.slice(6).map((item) => item.payload.name),
    ['CapSup1', 'CapSup2', 'CapSup3', 'CapSup4', 'CapSup5'],
  );

  const secondRun = await resender.runResendPass();
  assert.equal(secondRun.sent, 1);
  assert.equal(sent.at(-1).payload.name, 'CapSup6');
});

test('14. each candidate reads fresh clock for its lease so slow earlier sends do not leave later leases pre-expired', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };

  let overlapRunPromise = null;
  let resender2;
  const { submitter, resender, sent } = makeHarness({
    nowRef,
    beforeSend: async (payload) => {
      if (payload.autoSendCount !== 2) return;
      if (payload.name === 'SlowSup1') {
        // First resend takes longer than the 60s proposal lease.
        nowRef.now = new Date(nowRef.now.getTime() + 70_000);
      } else if (payload.name === 'SlowSup2') {
        // A second process overlaps while SlowSup2 is mid-delivery.
        overlapRunPromise = resender2.runResendPass();
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    },
  });
  ({ resender: resender2 } = makeHarness({ nowRef }));

  nowRef.now = new Date(day0.getTime() + 1 * MIN_MS);
  await proposeFirstCard(submitter, { name: 'SlowSup1', clearedAtMs: nowRef.now.getTime() });
  nowRef.now = new Date(day0.getTime() + 2 * MIN_MS);
  await proposeFirstCard(submitter, { name: 'SlowSup2', clearedAtMs: nowRef.now.getTime() });
  await PendingApproval.deleteMany({});

  nowRef.now = new Date(day0.getTime() + DAY_MS + 30 * MIN_MS);
  const firstRun = await resender.runResendPass();
  const secondRun = await overlapRunPromise;

  assert.equal(firstRun.sent, 2);
  assert.equal(secondRun.sent, 0, 'overlapping process must not steal SlowSup2 lease');
  assert.equal(
    sent.filter((item) => item.payload.name === 'SlowSup2' && item.payload.autoSendCount === 2).length,
    1,
  );
});

test('15. a decision finishing between lease claim and pending lookup prevents a stale resend', async (t) => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  await proposeFirstCard(submitter, { name: 'MidCheckSup', clearedAtMs: day0.getTime() });
  assert.equal(sent.length, 1);

  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);

  // Interleave the complete reject sequence (stamp cooldown + unset unanswered + delete PendingApproval)
  // right after the resender claims the lease and right before hasPendingWhitelistProposal runs.
  let injected = false;
  const origFindOne = PendingApproval.findOne.bind(PendingApproval);
  t.mock.method(PendingApproval, 'findOne', (...args) => {
    const query = origFindOne(...args);
    const origLean = query.lean.bind(query);
    query.lean = async () => {
      if (!injected) {
        injected = true;
        await stampSupportAutoRejectionCooldown('MidCheckSup', { now: nowRef.now, connectDBFn: noopConnect });
        await PendingApproval.deleteMany({ name: 'MidCheckSup' });
      }
      return origLean();
    };
    return query;
  });

  const run = await resender.runResendPass();
  assert.equal(injected, true);
  assert.equal(run.sent, 0, 'must not resend after reject completed between claim and pending check');
  assert.equal(sent.length, 1);
  const state = await WhitelistSupAutoState.findOne({ nameKey: 'midchecksup' }).lean();
  assert.equal(state.unanswered, undefined);
  assert.equal(state.proposalInFlightUntil, null);
});

test('16. failed deliveries count toward the maxPerRun cap so an outage does not sweep the full batch', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  let blockDelivery = false;
  const { submitter, resender } = makeHarness({
    nowRef,
    failDelivery: () => blockDelivery,
  });

  for (let i = 1; i <= 6; i += 1) {
    nowRef.now = new Date(day0.getTime() + i * MIN_MS);
    await proposeFirstCard(submitter, { name: `FailCapSup${i}`, clearedAtMs: nowRef.now.getTime() });
  }
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 30 * MIN_MS);
  const beforeSixth = (await WhitelistSupAutoState.findOne({ nameKey: 'failcapsup6' }).lean()).unanswered.nextSendAt;

  blockDelivery = true;
  const run = await resender.runResendPass();
  assert.equal(run.sent, 0);
  assert.equal(run.failed, 5);
  assert.equal(run.checked, 5);
  const afterSixth = (await WhitelistSupAutoState.findOne({ nameKey: 'failcapsup6' }).lean()).unanswered.nextSendAt;
  assert.equal(afterSixth.getTime(), beforeSixth.getTime(), 'sixth card should remain untouched until next pass');
});
