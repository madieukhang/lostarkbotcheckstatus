import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { openTestMongo } from './helpers/mongo.js';
import Blacklist from '../bot/models/Blacklist.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import Watchlist from '../bot/models/Watchlist.js';
import Whitelist from '../bot/models/Whitelist.js';
import WhitelistSupAutoConfig from '../bot/models/WhitelistSupAutoConfig.js';
import * as budgetMod from '../bot/models/WhitelistSupAutoNearMissBudget.js';
import * as stateMod from '../bot/models/WhitelistSupAutoState.js';
import * as storeMod from '../bot/services/whitelist-sup-auto/store.js';
import * as evalMod from '../bot/services/whitelist-sup-auto/evaluator.js';
import { createAutoWhitelistSubmitter } from '../bot/services/whitelist-sup-auto/submitter.js';
import { createAutoWhitelistResender } from '../bot/services/whitelist-sup-auto/resend.js';
import { startWhitelistSupAutoHttpServer } from '../bot/services/whitelist-sup-auto/httpServer.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MIN_MS = 60 * 1000;
const noopConnect = async () => {};

let mongo;

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'auto_blacklist_backend', replSet: false });
  await mongoose.connect(mongo.uri);
  await Promise.all([
    Blacklist.init(),
    PendingApproval.init(),
    TrustedUser.init(),
    Watchlist.init(),
    Whitelist.init(),
    WhitelistSupAutoConfig.init(),
    budgetMod.default.init(),
    stateMod.default.init(),
    budgetMod.BlacklistSupAutoBudget?.init?.(),
    stateMod.BlacklistSupAutoState?.init?.(),
  ]);
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.close();
});

test.beforeEach(async () => {
  await Promise.all([
    Blacklist.deleteMany({}),
    PendingApproval.deleteMany({}),
    TrustedUser.deleteMany({}),
    Watchlist.deleteMany({}),
    Whitelist.deleteMany({}),
    WhitelistSupAutoConfig.deleteMany({}),
    budgetMod.default.deleteMany({}),
    stateMod.default.deleteMany({}),
    budgetMod.BlacklistSupAutoBudget?.deleteMany?.({}),
    stateMod.BlacklistSupAutoState?.deleteMany?.({}),
  ]);
});

function makeDpsRows(brandPct, atkPct, idPct, { weights = [1000, 1000, 1000], bardZ2Pct = null } = {}) {
  return weights.map((weight) => {
    const denom = weight * 1_000_000;
    const brandDmg = Math.floor((denom * brandPct) / 100);
    const buffAtkDmg = Math.floor((denom * atkPct) / 100);
    const identityDmg = Math.floor((denom * idPct) / 100);
    const row = { totalDmg: denom, brandDmg, buffAtkDmg, identityDmg };
    if (bardZ2Pct !== null) {
      row.bardZ = {
        effectiveDenom: denom,
        z1: { b1: 0, b2: 0, b3: identityDmg },
        z2: { b1: 0, b2: 0, b3: Math.floor((denom * bardZ2Pct) / 100) },
      };
    }
    return row;
  });
}

function makeCandidate({
  name = 'LowSup',
  className = 'Paladin',
  spec = 'Blessed Aura',
  raidKey = 'kazeros',
  difficulty = 'hard',
  gate = 'G1',
  encounterId = 'enc-1',
  logsUrl = 'https://lostark.bible/logs/enc-1',
  clearedAtMs = Date.parse('2026-12-10T00:00:00.000Z'),
  dpsRows = makeDpsRows(85, 80, 60),
  deaths,
} = {}) {
  return {
    encounterId,
    raidKey,
    difficulty,
    gate,
    logsUrl,
    clearedAtMs,
    support: {
      name,
      className,
      spec,
      ...(deaths !== undefined ? { deaths } : {}),
    },
    dpsRows,
  };
}

function makeHarness({ nowRef, failDelivery = () => false } = {}) {
  const sent = [];
  const superseded = [];
  const silentLogger = { log() {}, warn() {}, error() {} };
  const sendListAddApprovalToApprovers = async (guild, payload) => {
    if (failDelivery(payload)) return { success: false, reason: 'dm_blocked' };
    const idx = sent.length + 1;
    sent.push({ guild, payload });
    return {
      success: true,
      deliveredApproverIds: ['approver-1'],
      deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-ch-1', messageId: `dm-msg-${idx}` }],
    };
  };
  const syncApproverDmMessages = async (target, builder) => {
    superseded.push({ refs: target.approverDmMessages, message: builder('vi') });
  };
  const getConfigFn = () => storeMod.getWhitelistSupAutoConfig({ connectDBFn: noopConnect });
  const getBlacklistConfigFn = () => storeMod.getBlacklistSupAutoConfig({ connectDBFn: noopConnect });

  const submitter = createAutoWhitelistSubmitter({
    ownerGuildId: 'owner-guild-1',
    sendListAddApprovalToApprovers,
    getConfigFn,
    getBlacklistConfigFn,
    connectDBFn: noopConnect,
    nowFn: () => nowRef.now,
    resolveReasonLanguageFn: async () => 'vi',
    logger: silentLogger,
  });
  const resender = createAutoWhitelistResender({
    ownerGuildId: 'owner-guild-1',
    sendListAddApprovalToApprovers,
    syncApproverDmMessages,
    getConfigFn,
    getBlacklistConfigFn,
    connectDBFn: noopConnect,
    nowFn: () => nowRef.now,
    resolveReasonLanguageFn: async () => 'vi',
    logger: silentLogger,
  });
  return { submitter, resender, sent, superseded };
}

test('1. every gate low raises one blacklist card with thresholdsTenths and optional deaths; one gate low raises none', async () => {
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  // Only G1 low, G2 normal -> no blacklist card.
  const partial = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'OneGateSup', gate: 'G1', encounterId: 'e1', dpsRows: makeDpsRows(85, 80, 60) }),
      makeCandidate({ name: 'OneGateSup', gate: 'G2', encounterId: 'e2', dpsRows: makeDpsRows(94, 93, 65) }),
    ],
  });
  assert.equal(sent.length, 0);
  assert.equal(partial.blacklistProposedCount, 0);

  // Both G1 and G2 low (with G2 deaths: 1) -> 1 blacklist card.
  const both = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BothLowSup', gate: 'G1', encounterId: 'e3', logsUrl: 'https://lostark.bible/logs/e3', dpsRows: makeDpsRows(85, 80.3, 61.2), deaths: 0 }),
      makeCandidate({ name: 'BothLowSup', gate: 'G2', encounterId: 'e4', logsUrl: 'https://lostark.bible/logs/e4', dpsRows: makeDpsRows(84.2, 79.6, 48.8), deaths: 1 }),
    ],
  });
  assert.equal(both.enabled, true);
  assert.equal(both.whitelistEnabled, false);
  assert.equal(both.blacklistEnabled, true);
  assert.equal(both.passProposedCount, 0);
  assert.equal(both.nearProposedCount, 0);
  assert.equal(both.blacklistProposedCount, 1);
  assert.equal(sent.length, 1);

  const pending = await PendingApproval.findOne({ name: 'BothLowSup' }).lean();
  assert.ok(pending);
  assert.equal(pending.type, 'black');
  assert.equal(pending.scope, 'global');
  assert.equal(pending.source, 'auto-blacklist-public');
  assert.equal(pending.autoProposalTier, '');
  assert.equal(pending.autoSendCount, 1);
  assert.equal(pending.autoGates.length, 2);
  assert.deepEqual(pending.autoGates[0].thresholdsTenths, { brand: 900, buffAtk: 900, identity: 500, identityZ2: null });
  assert.equal(pending.autoGates[0].deaths, 0);
  assert.equal(pending.autoGates[1].deaths, 1);

  const blackState = await stateMod.BlacklistSupAutoState.findOne({ nameKey: 'bothlowsup' }).lean();
  assert.ok(blackState?.unanswered);
  assert.equal(blackState.unanswered.tier, 'black');
  assert.equal(blackState.unanswered.sentCount, 1);
  assert.equal(blackState.unanswered.autoGates[1].deaths, 1);
  assert.equal(await stateMod.default.countDocuments({ nameKey: 'bothlowsup' }), 0, 'whitelist state must stay untouched');
});

test('2. section 2 table row by row and values exactly on a bar', async () => {
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const blackCfg = await storeMod.getBlacklistSupAutoConfig({ connectDBFn: noopConnect });
  assert.equal(typeof evalMod.evaluateBlacklistCandidate, 'function');

  const cases = [
    { label: '97/89/70 nearly whitelist', rows: makeDpsRows(97, 89, 70), expectLow: false },
    { label: '97/95/45 rough-party healer', rows: makeDpsRows(97, 95, 45), expectLow: false },
    { label: '85/80/60 weak Brand and Atk', rows: makeDpsRows(85, 80, 60), expectLow: true },
    { label: '70/92/60 only Brand poor', rows: makeDpsRows(70, 92, 60), expectLow: false },
    { label: '80/85/40 poor everywhere', rows: makeDpsRows(80, 85, 40), expectLow: true },
    { label: '90/90/50 exact on bar', rows: makeDpsRows(90, 90, 50), expectLow: false },
    { label: '89.9/89.9/50 just under two bars', rows: makeDpsRows(89.9, 89.9, 50), expectLow: true },
  ];

  for (const item of cases) {
    const res = evalMod.evaluateBlacklistCandidate(makeCandidate({ dpsRows: item.rows }), blackCfg);
    assert.equal(res.ok, item.expectLow, item.label);
  }
});

test('3. Bard with only Z2 low, one DPS dead in the opener, and whitelist near-miss raise no blacklist card', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setWhitelistSupAutoNearMissMargin(10, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  // Bard with Brand 85 (<90), Atk 95, Z1 65 (>=50), Z2 40 (<50): only Brand is low -> NOT low.
  const bardRows = makeDpsRows(85, 95, 65, { bardZ2Pct: 40 });
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BardZ2Only', className: 'Bard', spec: 'Desperate Salvation', gate: 'G1', encounterId: 'b1', dpsRows: bardRows }),
      makeCandidate({ name: 'BardZ2Only', className: 'Bard', spec: 'Desperate Salvation', gate: 'G2', encounterId: 'b2', dpsRows: bardRows }),
    ],
  });
  assert.equal(sent.length, 0, 'Bard with only Z2 under 50 must not count Identity as low');

  // Support played 96/95/70 while DPS #3 died early (2% dmg at 50/50/0):
  // plain avg is 80.6/80.0/46.6 (low), weighted avg is ~95/94/68 (not low) -> NOT blacklisted.
  const deadDpsRows = [
    { totalDmg: 490_000_000, brandDmg: 470_400_000, buffAtkDmg: 465_500_000, identityDmg: 343_000_000 },
    { totalDmg: 490_000_000, brandDmg: 470_400_000, buffAtkDmg: 465_500_000, identityDmg: 343_000_000 },
    { totalDmg: 20_000_000, brandDmg: 10_000_000, buffAtkDmg: 10_000_000, identityDmg: 0 },
  ];
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'DeadDpsSup', gate: 'G1', encounterId: 'd1', dpsRows: deadDpsRows }),
      makeCandidate({ name: 'DeadDpsSup', gate: 'G2', encounterId: 'd2', dpsRows: deadDpsRows }),
    ],
  });
  assert.equal(sent.length, 0, 'one DPS dying early must not drag a good support into blacklist');

  // Even if officers raise blacklist bars above whitelist bars (e.g. 98/98/70), a gate that
  // passes or nearly passes the whitelist (97/89/70 against 90/90/60) never counts for blacklist.
  await storeMod.setBlacklistClassThresholds('Paladin', { brand: 98, buffAtk: 98, identity: 75 }, {}, { connectDBFn: noopConnect });
  await storeMod.setWhitelistSupAutoEnabled(false, {}, { connectDBFn: noopConnect });
  const nearRows = makeDpsRows(97, 89, 70);
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'NearOverlapSup', gate: 'G1', encounterId: 'n1', dpsRows: nearRows }),
      makeCandidate({ name: 'NearOverlapSup', gate: 'G2', encounterId: 'n2', dpsRows: nearRows }),
    ],
  });
  assert.equal(sent.length, 0, 'whitelist near-miss gate must never count for blacklist');

  // Positive control: Bard with Brand < 90 AND both Z1 and Z2 < 50 DOES raise a blacklist card.
  await storeMod.resetBlacklistSupAutoThresholds({}, { connectDBFn: noopConnect });
  const badBardRows = makeDpsRows(85, 95, 45, { bardZ2Pct: 40 });
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BardBothZLow', className: 'Bard', spec: 'Desperate Salvation', gate: 'G1', encounterId: 'bz1', dpsRows: badBardRows }),
      makeCandidate({ name: 'BardBothZLow', className: 'Bard', spec: 'Desperate Salvation', gate: 'G2', encounterId: 'bz2', dpsRows: badBardRows }),
    ],
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.name, 'BardBothZLow');
  assert.equal(sent[0].payload.autoGates[0].thresholdsTenths.identityZ2, 500);
});

test('4. both lists on: good clear raises whitelist only, low clear raises blacklist only, mixed clear raises none', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  const out = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'GoodSup', gate: 'G1', encounterId: 'g1', dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'GoodSup', gate: 'G2', encounterId: 'g2', dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'BadSup', gate: 'G1', encounterId: 'l1', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'BadSup', gate: 'G2', encounterId: 'l2', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'MixedSup', gate: 'G1', encounterId: 'm1', dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'MixedSup', gate: 'G2', encounterId: 'm2', dpsRows: makeDpsRows(80, 80, 40) }),
    ],
  });

  assert.equal(out.passProposedCount, 1);
  assert.equal(out.nearProposedCount, 0);
  assert.equal(out.blacklistProposedCount, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].payload.name, 'GoodSup');
  assert.equal(sent[0].payload.type, 'white');
  assert.equal(sent[1].payload.name, 'BadSup');
  assert.equal(sent[1].payload.type, 'black');
  assert.equal(out.results.some((r) => r.supportName === 'GoodSup' && r.listType === 'black'), false, 'non-low support must not add noisy blacklist rows to results');
  assert.equal(out.results.some((r) => r.supportName === 'BadSup' && r.listType === 'black' && r.status === 'proposed'), true);
});

test('5. blacklist only ignores historical lookback (D7) and /config exposes whitelistEnabled and blacklistEnabled', async () => {
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  const histOut = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-11-25',
    isHistorical: true,
    maxHistoricalProposals: 2,
    candidates: [
      makeCandidate({ name: 'HistLowSup', gate: 'G1', encounterId: 'h1', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'HistLowSup', gate: 'G2', encounterId: 'h2', dpsRows: makeDpsRows(80, 80, 40) }),
    ],
  });
  assert.equal(histOut.enabled, true);
  assert.equal(histOut.whitelistEnabled, false);
  assert.equal(histOut.blacklistEnabled, true);
  assert.equal(histOut.blacklistProposedCount, 0);
  assert.equal(sent.length, 0);

  const secret = 'test-secret-1234567890';
  const serverHandle = startWhitelistSupAutoHttpServer({
    secret,
    port: 0,
    host: '127.0.0.1',
    getConfig: () => storeMod.getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    getBlacklistConfig: () => storeMod.getBlacklistSupAutoConfig({ connectDBFn: noopConnect }),
    evaluateCandidates: (batch) => submitter.evaluateCandidates(batch),
    log: { log() {}, warn() {}, error() {} },
  });
  const { port } = await serverHandle.ready;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/internal/whitelist-sup-auto/config`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.enabled, true);
    assert.equal(data.whitelistEnabled, false);
    assert.equal(data.blacklistEnabled, true);
  } finally {
    await serverHandle.stop();
  }
});

test('6. guards block names on any list, trusted users, and open pending cards of either list', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  await Whitelist.create({ name: 'ListedWhite', nameKey: 'listedwhite', reason: 'ok' });
  await TrustedUser.create({ name: 'TrustedSup', nameKey: 'trustedsup', reason: 'trusted' });
  await PendingApproval.create({
    requestId: 'open-white-1',
    source: 'auto-whitelist-public',
    type: 'white',
    name: 'HasOpenWhite',
    action: 'add',
    requestedByUserId: 'auto-whitelist',
  });
  await PendingApproval.create({
    requestId: 'open-black-1',
    source: 'auto-blacklist-public',
    type: 'black',
    name: 'HasOpenBlack',
    action: 'add',
    requestedByUserId: 'auto-blacklist',
  });

  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'ListedWhite', gate: 'G1', encounterId: 'g1', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'ListedWhite', gate: 'G2', encounterId: 'g2', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'TrustedSup', gate: 'G1', encounterId: 'g3', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'TrustedSup', gate: 'G2', encounterId: 'g4', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'HasOpenWhite', gate: 'G1', encounterId: 'g5', dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'HasOpenWhite', gate: 'G2', encounterId: 'g6', dpsRows: makeDpsRows(80, 80, 40) }),
      // Good clear for HasOpenBlack must be blocked by the open black pending card too.
      makeCandidate({ name: 'HasOpenBlack', gate: 'G1', encounterId: 'g7', dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'HasOpenBlack', gate: 'G2', encounterId: 'g8', dpsRows: makeDpsRows(96, 95, 70) }),
    ],
  });
  assert.equal(sent.length, 0);
});

test('7. blacklist skip cooldown and clear only affect blacklist state, and unanswered blacklist cards resend on schedule', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent, superseded } = makeHarness({ nowRef });

  // Raise one blacklist card (deaths: 2 on G2) and one whitelist card.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'ResendBlackSup', gate: 'G1', encounterId: 'rb1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'ResendBlackSup', gate: 'G2', encounterId: 'rb2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 40), deaths: 2 }),
      makeCandidate({ name: 'ResendWhiteSup', gate: 'G1', encounterId: 'rw1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'ResendWhiteSup', gate: 'G2', encounterId: 'rw2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(96, 95, 70) }),
    ],
  });
  assert.equal(sent.length, 2);
  await PendingApproval.deleteMany({});

  // Turn whitelist OFF: only blacklist card resends on Day 1, preserving deaths and closing old DM.
  await storeMod.setWhitelistSupAutoEnabled(false, {}, { connectDBFn: noopConnect });
  nowRef.now = new Date(day0.getTime() + DAY_MS + 15 * MIN_MS);
  const run1 = await resender.runResendPass();
  assert.equal(run1.sent, 1);
  assert.equal(sent.at(-1).payload.name, 'ResendBlackSup');
  assert.equal(sent.at(-1).payload.type, 'black');
  assert.equal(sent.at(-1).payload.source, 'auto-blacklist-public');
  assert.equal(sent.at(-1).payload.autoSendCount, 2);
  assert.equal(sent.at(-1).payload.autoGates[1].deaths, 2);
  assert.equal(superseded.length, 1);

  // Whitelist unanswered schedule was preserved untouched.
  const whiteState = await stateMod.default.findOne({ nameKey: 'resendwhitesup' }).lean();
  assert.equal(whiteState.unanswered.sentCount, 1);

  // Skip cooldown on ResendBlackSup clears blacklist unanswered and blocks blacklist for 14 days,
  // while leaving whitelist state completely untouched.
  await PendingApproval.deleteMany({});
  await storeMod.stampBlacklistAutoRejectionCooldown('ResendBlackSup', { now: nowRef.now, connectDBFn: noopConnect });
  const blackAfterSkip = await stateMod.BlacklistSupAutoState.findOne({ nameKey: 'resendblacksup' }).lean();
  assert.equal(blackAfterSkip.unanswered, undefined);
  assert.ok(blackAfterSkip.rejectedUntil.getTime() >= nowRef.now.getTime() + 13 * DAY_MS);

  // Even a good clear for ResendBlackSup can still propose for Whitelist when Whitelist is on!
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const sentBefore = sent.length;
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'ResendBlackSup', gate: 'G1', encounterId: 'rbw1', clearedAtMs: nowRef.now.getTime(), dpsRows: makeDpsRows(96, 95, 70) }),
      makeCandidate({ name: 'ResendBlackSup', gate: 'G2', encounterId: 'rbw2', clearedAtMs: nowRef.now.getTime(), dpsRows: makeDpsRows(96, 95, 70) }),
    ],
  });
  assert.equal(sent.length, sentBefore + 1);
  assert.equal(sent.at(-1).payload.type, 'white');

  // clearBlacklistAutoUnanswered clears blacklist unanswered directly.
  await storeMod.clearBlacklistAutoUnanswered('ResendBlackSup', { connectDBFn: noopConnect });
});

test('8. sixth blacklist card of a VN day is deferred with blacklistBudgetExhausted and succeeds next day', async () => {
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T01:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  const candidates = [];
  for (let i = 1; i <= 6; i += 1) {
    candidates.push(
      makeCandidate({ name: `DailyBad${i}`, gate: 'G1', encounterId: `db-${i}-1`, clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: `DailyBad${i}`, gate: 'G2', encounterId: `db-${i}-2`, clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 40) }),
    );
  }
  const day1Out = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates,
  });

  assert.equal(day1Out.blacklistProposedCount, 5);
  assert.equal(day1Out.blacklistBudgetExhausted, true);
  assert.equal(sent.length, 5);
  assert.equal(
    day1Out.results.some((r) => r.supportName === 'DailyBad6' && r.status === 'deferred' && r.reason === 'blacklist_budget_exhausted' && r.listType === 'black'),
    true,
  );

  // Next VN day: DailyBad6 succeeds.
  nowRef.now = new Date(day0.getTime() + DAY_MS);
  const day2Out = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'DailyBad6', gate: 'G1', encounterId: 'db-6-1b', clearedAtMs: nowRef.now.getTime(), dpsRows: makeDpsRows(80, 80, 40) }),
      makeCandidate({ name: 'DailyBad6', gate: 'G2', encounterId: 'db-6-2b', clearedAtMs: nowRef.now.getTime(), dpsRows: makeDpsRows(80, 80, 40) }),
    ],
  });
  assert.equal(day2Out.blacklistProposedCount, 1);
  assert.equal(sent.length, 6);
  assert.equal(sent.at(-1).payload.name, 'DailyBad6');
});

test('9. a not-low reading settles that gate in both orders, invalid rows settle nothing, and an active whitelist unanswered card blocks blacklist', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, sent } = makeHarness({ nowRef });

  // Order A (across separate requests): partial low G1 -> full good G1 -> low G2 => 0 blacklist cards.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [makeCandidate({ name: 'OrderASup', gate: 'G1', encounterId: 'oa1', dpsRows: makeDpsRows(80, 80, 60) })],
  });
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [makeCandidate({ name: 'OrderASup', gate: 'G1', encounterId: 'oa2', dpsRows: makeDpsRows(97, 96, 72) })],
  });
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [makeCandidate({ name: 'OrderASup', gate: 'G2', encounterId: 'oa3', dpsRows: makeDpsRows(80, 80, 60) })],
  });
  assert.equal(sent.filter((item) => item.payload.name === 'OrderASup').length, 0, 'good G1 after low G1 across requests must settle G1 as not low');

  // Order B (same batch and across requests): full good G1 -> partial low G1 -> low G2 => 0 blacklist cards.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'OrderBSup', gate: 'G1', encounterId: 'ob1', dpsRows: makeDpsRows(97, 96, 72) }),
      makeCandidate({ name: 'OrderBSup', gate: 'G1', encounterId: 'ob2', dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'OrderBSup', gate: 'G2', encounterId: 'ob3', dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  assert.equal(sent.filter((item) => item.payload.name === 'OrderBSup').length, 0, 'low G1 after good G1 must stay settled as not low');

  // Same-batch reverse order: low G1 arrives before good G1 in one batch -> still 0 cards.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'SameBatchSup', gate: 'G1', encounterId: 'sb1', dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'SameBatchSup', gate: 'G1', encounterId: 'sb2', dpsRows: makeDpsRows(97, 96, 72) }),
      makeCandidate({ name: 'SameBatchSup', gate: 'G2', encounterId: 'sb3', dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  assert.equal(sent.filter((item) => item.payload.name === 'SameBatchSup').length, 0, 'in-batch good G1 must settle low G1 regardless of order');

  // Invalid row (e.g. broken dpsRows) settles nothing: a subsequent real low clear still proposes.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'InvalidFirstSup', gate: 'G1', encounterId: 'iv1', dpsRows: [] }),
      makeCandidate({ name: 'InvalidFirstSup', gate: 'G1', encounterId: 'iv2', dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'InvalidFirstSup', gate: 'G2', encounterId: 'iv3', dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  assert.equal(sent.filter((item) => item.payload.name === 'InvalidFirstSup' && item.payload.type === 'black').length, 1);

  // Whitelist card sent and unanswered (PendingApproval expired), then two partial low logs:
  // must NOT raise a competing blacklist card while the whitelist card awaits resend.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'WhiteWaitSup', gate: 'G1', encounterId: 'ww1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(97, 96, 72) }),
      makeCandidate({ name: 'WhiteWaitSup', gate: 'G2', encounterId: 'ww2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(97, 96, 72) }),
    ],
  });
  await PendingApproval.deleteMany({ name: 'WhiteWaitSup' });
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-16',
    candidates: [
      makeCandidate({ name: 'WhiteWaitSup', gate: 'G1', encounterId: 'ww3', clearedAtMs: day0.getTime() + 1000, dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'WhiteWaitSup', gate: 'G2', encounterId: 'ww4', clearedAtMs: day0.getTime() + 2000, dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  assert.equal(
    sent.filter((item) => item.payload.name === 'WhiteWaitSup' && item.payload.type === 'black').length,
    0,
    'active unanswered whitelist card must block competing blacklist proposals',
  );
});

test('10. evaluate summary log counts candidates, tags blacklist items with black:, and wrapped getConfigFn keeps blacklist active', async () => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const logs = [];
  const sent = [];
  const submitter = createAutoWhitelistSubmitter({
    ownerGuildId: 'owner-guild-1',
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sent.push(payload);
      return { success: true, deliveredApproverIds: ['a1'], deliveredDmMessages: [] };
    },
    // Wrapped whitelist config reader without injecting getBlacklistConfigFn: must NOT silently disable blacklist.
    getConfigFn: () => storeMod.getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    connectDBFn: noopConnect,
    nowFn: () => new Date('2026-12-10T00:00:00.000Z'),
    resolveReasonLanguageFn: async () => 'vi',
    logger: { log: (msg) => logs.push(msg), warn() {}, error() {} },
  });

  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'LowLogSup', gate: 'G1', encounterId: 'lg1', dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'GoodLogSup', gate: 'G1', encounterId: 'lg2', dpsRows: makeDpsRows(97, 96, 72) }),
    ],
  });

  assert.equal(logs.length, 1);
  assert.match(logs[0], /count=2\b/, 'log count must report candidate count (2), not results length (3)');
  assert.match(logs[0], /LowLogSup Kazeros Hard G1: black:gate_recorded/, 'blacklist item must be prefixed with black:');
});

test('11. 20 not-low candidates trigger one bulkWrite instead of per-candidate writes, and bulkWrite failure never blocks whitelist', async (t) => {
  await storeMod.setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const warnings = [];
  const sent = [];
  const submitter = createAutoWhitelistSubmitter({
    ownerGuildId: 'owner-guild-1',
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sent.push(payload);
      return { success: true, deliveredApproverIds: ['a1'], deliveredDmMessages: [] };
    },
    getConfigFn: () => storeMod.getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    getBlacklistConfigFn: () => storeMod.getBlacklistSupAutoConfig({ connectDBFn: noopConnect }),
    connectDBFn: noopConnect,
    nowFn: () => nowRef.now,
    resolveReasonLanguageFn: async () => 'vi',
    logger: { log() {}, warn: (...args) => warnings.push(args.join(' ')), error() {} },
  });

  const BlackState = stateMod.BlacklistSupAutoState;
  const origBulkWrite = BlackState.bulkWrite.bind(BlackState);
  const origUpdateOne = BlackState.updateOne.bind(BlackState);
  let bulkWriteCalls = 0;
  let updateOneCalls = 0;
  t.mock.method(BlackState, 'bulkWrite', async (...args) => {
    bulkWriteCalls += 1;
    return origBulkWrite(...args);
  });
  t.mock.method(BlackState, 'updateOne', async (...args) => {
    updateOneCalls += 1;
    return origUpdateOne(...args);
  });

  // 20 valid candidates below whitelist bar and not low for blacklist (92/92/60).
  const twentyCandidates = Array.from({ length: 20 }, (_, i) => makeCandidate({
    name: `GoodBulkSup${i + 1}`,
    gate: 'G1',
    encounterId: `gb-${i + 1}`,
    dpsRows: makeDpsRows(92, 92, 60),
  }));
  await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-09',
    candidates: twentyCandidates,
  });

  assert.equal(bulkWriteCalls, 1, '20 not-low candidates must execute one bulkWrite');
  assert.equal(updateOneCalls, 0, '20 not-low candidates must not execute per-candidate updateOne writes');
  const storedCount = await BlackState.countDocuments({ 'settledNotLowGates.weekKey': '2026-12-09' });
  assert.equal(storedCount, 20, 'all 20 not-low gates must be persisted');

  // If settled-gate bulkWrite fails, log a warning and still let the whitelist half propose cleanly.
  t.mock.method(BlackState, 'bulkWrite', async () => {
    throw new Error('simulated_bulk_write_failure');
  });
  const res = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'WhiteSurvivesSup', gate: 'G1', encounterId: 'ws1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(97, 96, 72) }),
      makeCandidate({ name: 'WhiteSurvivesSup', gate: 'G2', encounterId: 'ws2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(97, 96, 72) }),
    ],
  });
  assert.equal(res.passProposedCount, 1, 'whitelist proposal must still succeed when blacklist settled bulkWrite fails');
  assert.equal(sent.filter((p) => p.name === 'WhiteSurvivesSup' && p.type === 'white').length, 1);
  assert.equal(warnings.some((w) => w.includes('simulated_bulk_write_failure')), true, 'bulkWrite failure must be logged');
});

test('12. a better log in the same week ends an active unanswered blacklist resend schedule while keeping the open card; next week leaves last week scheduled', async () => {
  await storeMod.setWhitelistSupAutoEnabled(false, {}, { connectDBFn: noopConnect });
  await storeMod.setBlacklistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const day0 = new Date('2026-12-10T00:00:00.000Z');
  const nowRef = { now: day0 };
  const { submitter, resender, sent } = makeHarness({ nowRef });

  // Support A: low G1 + G2 in week 2026-12-09 -> card sent + unanswered scheduled.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BetterSameWeekSup', gate: 'G1', encounterId: 'bsw1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'BetterSameWeekSup', gate: 'G2', encounterId: 'bsw2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  // Support B: low G1 + G2 in week 2026-12-09 -> card sent + unanswered scheduled.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BetterNextWeekSup', gate: 'G1', encounterId: 'bnw1', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 60) }),
      makeCandidate({ name: 'BetterNextWeekSup', gate: 'G2', encounterId: 'bnw2', clearedAtMs: day0.getTime(), dpsRows: makeDpsRows(80, 80, 60) }),
    ],
  });
  assert.equal(sent.length, 2);

  // Full good log of G1 arrives for Support A in the SAME week (2026-12-09):
  // open PendingApproval remains for approvers, but unanswered schedule ends.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [
      makeCandidate({ name: 'BetterSameWeekSup', gate: 'G1', encounterId: 'bsw3', clearedAtMs: day0.getTime() + 1000, dpsRows: makeDpsRows(97, 96, 72) }),
    ],
  });
  const openCardA = await PendingApproval.findOne({ name: 'BetterSameWeekSup', type: 'black' }).lean();
  assert.ok(openCardA, 'open PendingApproval card must remain for approvers to judge');
  const stateA = await stateMod.BlacklistSupAutoState.findOne({ nameKey: 'bettersameweeksup' }).lean();
  assert.equal(stateA.unanswered, undefined, 'same-week better log must end unanswered resend schedule');

  // Good log of G1 arrives for Support B in NEXT week (2026-12-16):
  // last week's justified unanswered schedule must remain active.
  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-16',
    candidates: [
      makeCandidate({ name: 'BetterNextWeekSup', gate: 'G1', encounterId: 'bnw3', clearedAtMs: day0.getTime() + 1000, dpsRows: makeDpsRows(97, 96, 72) }),
    ],
  });
  const stateB = await stateMod.BlacklistSupAutoState.findOne({ nameKey: 'betternextweeksup' }).lean();
  assert.ok(stateB.unanswered, 'next-week good log must NOT cancel last week unanswered resend schedule');

  // Expire both open cards and run resend pass after 25 hours:
  // Support A gets 0 resends; Support B gets its Day-1 resend.
  await PendingApproval.deleteMany({});
  nowRef.now = new Date(day0.getTime() + DAY_MS + 60 * 60 * 1000);
  const resendSummary = await resender.runResendPass();
  assert.equal(resendSummary.sent, 1, 'only Support B must resend');
  const resentNames = sent.slice(2).map((item) => item.payload.name);
  assert.deepEqual(resentNames, ['BetterNextWeekSup']);
});
