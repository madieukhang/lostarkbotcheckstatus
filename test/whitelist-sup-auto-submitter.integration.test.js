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
import WhitelistSupAutoState from '../bot/models/WhitelistSupAutoState.js';
import {
  DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS,
  getWhitelistSupAutoConfig,
  resetWhitelistSupAutoThresholds,
  setSupportClassThresholds,
  setWhitelistSupAutoAltEnabled,
  setWhitelistSupAutoAltThresholds,
  setWhitelistSupAutoEnabled,
  setWhitelistSupAutoNearMissMargin,
  stampSupportAutoNearMissRejectionCooldown,
  stampSupportAutoRejectionCooldown,
} from '../bot/services/whitelist-sup-auto/store.js';
import {
  buildListAddApprovalEmbed,
  formatRequesterValue,
} from '../bot/handlers/list/helpers.js';
import { createAutoWhitelistSubmitter } from '../bot/services/whitelist-sup-auto/submitter.js';
import { startWhitelistSupAutoBridge } from '../bot/app/lifecycle.js';
import { t } from '../bot/services/i18n/index.js';

let mongo;
const noopConnect = async () => {};

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'wsa_submitter', replSet: false });
  await mongoose.connect(mongo.uri);
  await Promise.all([
    Blacklist.init(),
    PendingApproval.init(),
    TrustedUser.init(),
    Watchlist.init(),
    Whitelist.init(),
    WhitelistSupAutoConfig.init(),
    WhitelistSupAutoState.init(),
  ]);
});

test.after(async () => {
  await mongo?.close();
});

test.beforeEach(async () => {
  await Promise.all([
    Blacklist.deleteMany({}),
    PendingApproval.deleteMany({}),
    TrustedUser.deleteMany({}),
    Watchlist.deleteMany({}),
    Whitelist.deleteMany({}),
    WhitelistSupAutoConfig.deleteMany({}),
    WhitelistSupAutoState.deleteMany({}),
  ]);
});

function goodCandidate(overrides = {}) {
  const support = overrides.support || { name: 'Aurelia', className: 'Paladin', spec: 'Blessed Aura' };
  const bardZ = support.className === 'Bard'
    ? {
        effectiveDenom: 10000,
        z1: { b1: 0, b2: 1000, b3: 6500 },
        z2: { b1: 0, b2: 1000, b3: 6500 },
      }
    : undefined;
  return {
    encounterId: 'enc-1',
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    isBus: false,
    support,
    dpsRows: [
      { totalDmg: 10000, brandDmg: 9500, buffAtkDmg: 9600, identityDmg: 7000, ...(bardZ ? { bardZ } : {}) },
      { totalDmg: 10000, brandDmg: 9400, buffAtkDmg: 9500, identityDmg: 6800, ...(bardZ ? { bardZ } : {}) },
      { totalDmg: 10000, brandDmg: 9600, buffAtkDmg: 9700, identityDmg: 7200, ...(bardZ ? { bardZ } : {}) },
    ],
    ...overrides,
  };
}

test('store defaults to OFF with 90/90/60, toggles, edits one class, and resets cleanly', async () => {
  const initial = await getWhitelistSupAutoConfig({ connectDBFn: noopConnect });
  assert.equal(initial.enabled, false);
  assert.deepEqual(initial.thresholds.Paladin, { brand: 90, buffAtk: 90, identity: 60 });

  const toggled = await setWhitelistSupAutoEnabled(true, { userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.equal(toggled.enabled, true);

  const edited = await setSupportClassThresholds(
    'Paladin',
    { brand: 95, buffAtk: 92, identity: 65 },
    { userId: '1', userTag: 'admin' },
    { connectDBFn: noopConnect },
  );
  assert.deepEqual(edited.thresholds.Paladin, { brand: 95, buffAtk: 92, identity: 65 });
  assert.deepEqual(edited.thresholds.Bard, { brand: 90, buffAtk: 90, identity: 60, identityZ2: 60 });

  // Concurrent updates to different classes must not clobber each other.
  await Promise.all([
    setSupportClassThresholds('Bard', { brand: 92, buffAtk: 91, identity: 62, identityZ2: 68 }, { userId: '2', userTag: 'b' }, { connectDBFn: noopConnect }),
    setSupportClassThresholds('Artist', { brand: 93, buffAtk: 94, identity: 64 }, { userId: '3', userTag: 'c' }, { connectDBFn: noopConnect }),
  ]);
  const afterConcurrent = await getWhitelistSupAutoConfig({ connectDBFn: noopConnect });
  assert.deepEqual(afterConcurrent.thresholds.Paladin, { brand: 95, buffAtk: 92, identity: 65 });
  assert.deepEqual(afterConcurrent.thresholds.Bard, { brand: 92, buffAtk: 91, identity: 62, identityZ2: 68 });
  assert.deepEqual(afterConcurrent.thresholds.Artist, { brand: 93, buffAtk: 94, identity: 64 });
  assert.deepEqual(afterConcurrent.thresholds.Valkyrie, { brand: 90, buffAtk: 90, identity: 60 });

  const reset = await resetWhitelistSupAutoThresholds({ userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.equal(reset.enabled, true);
  assert.deepEqual(reset.thresholds.Paladin, { brand: 90, buffAtk: 90, identity: 60 });
  assert.deepEqual(reset.thresholds.Bard, { brand: 90, buffAtk: 90, identity: 60, identityZ2: 60 });
  assert.deepEqual(reset.altBranch, { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 });
});

test('altBranch store defaults on legacy docs, updates independently, resets numbers cleanly, and supports mixed-branch gates', async () => {
  // Simulate a legacy persisted config without altBranch.
  await WhitelistSupAutoConfig.collection.insertOne({
    key: 'default',
    enabled: true,
    thresholds: {
      Bard: { brand: 95, buffAtk: 95, identity: 60, identityZ2: 60 },
      Paladin: { brand: 95, buffAtk: 95, identity: 60 },
      Artist: { brand: 95, buffAtk: 95, identity: 60 },
      Valkyrie: { brand: 95, buffAtk: 95, identity: 60 },
    },
  });

  const loaded = await getWhitelistSupAutoConfig({ connectDBFn: noopConnect });
  assert.deepEqual(loaded.altBranch, { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 });

  const updatedAlt = await setWhitelistSupAutoAltThresholds(
    { brand: 91, buffAtk: 92, identity: 82, identityZ2: 75 },
    { userId: '1', userTag: 'admin' },
    { connectDBFn: noopConnect },
  );
  assert.deepEqual(updatedAlt.altBranch, { enabled: true, brand: 91, buffAtk: 92, identity: 82, identityZ2: 75 });

  await assert.rejects(
    () => setWhitelistSupAutoAltThresholds({ brand: 101, buffAtk: 90, identity: 80 }, {}, { connectDBFn: noopConnect }),
    /0 and 100/,
  );

  // Toggle altBranch OFF and reset: numbers reset to 90/90/80/80 while enabled=false stays preserved.
  const disabledAlt = await setWhitelistSupAutoAltEnabled(false, { userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.equal(disabledAlt.altBranch.enabled, false);
  const afterReset = await resetWhitelistSupAutoThresholds({ userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.deepEqual(afterReset.altBranch, { enabled: false, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 });

  // Re-enable altBranch and set Paladin primary to 95/95/60: G1 passes primary (96/96/65), G2 passes alt (92/92/84).
  await setWhitelistSupAutoAltEnabled(true, {}, { connectDBFn: noopConnect });
  await setSupportClassThresholds('Paladin', { brand: 95, buffAtk: 95, identity: 60 }, {}, { connectDBFn: noopConnect });

  const sentPayloads = [];
  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sentPayloads.push(payload);
      return { success: true, deliveredApproverIds: ['a'], deliveredDmMessages: [] };
    },
  });

  const g1 = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [goodCandidate({
      gate: 'G1',
      support: { name: 'MixedSup', className: 'Paladin', spec: 'Blessed Aura' },
      dpsRows: [0, 1, 2].map(() => ({ totalDmg: 1000, brandDmg: 960, buffAtkDmg: 960, identityDmg: 650 })),
    })],
  });
  assert.equal(g1.results[0].status, 'gate_recorded');

  const g2 = await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-09',
    candidates: [goodCandidate({
      gate: 'G2',
      encounterId: 'enc-mixed-2',
      support: { name: 'MixedSup', className: 'Paladin', spec: 'Blessed Aura' },
      dpsRows: [0, 1, 2].map(() => ({ totalDmg: 1000, brandDmg: 920, buffAtkDmg: 920, identityDmg: 840 })),
    })],
  });
  assert.equal(g2.results[0].status, 'proposed');
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].name, 'MixedSup');
});

test('Option A requires every gate of a Hard/NM clear before raising one PendingApproval DM', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const sentPayloads = [];
  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sentPayloads.push(payload);
      return {
        success: true,
        deliveredApproverIds: ['approver-1'],
        deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-1' }],
      };
    },
  });

  // Gate 1 alone records progress and sends zero DMs.
  const first = await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-02',
    candidates: [goodCandidate({ gate: 'G1' })],
  });
  assert.equal(first.enabled, true);
  assert.equal(first.results[0].status, 'gate_recorded');
  assert.deepEqual(first.results[0].remainingGates, ['G2']);
  assert.equal(sentPayloads.length, 0);

  // Gate 2 completes the full raid clear -> raises one PendingApproval DM.
  const second = await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-02',
    candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })],
  });
  assert.equal(second.results[0].status, 'proposed');
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].type, 'white');
  assert.equal(sentPayloads[0].raid, 'Kazeros Hard');
  const enLocalVariants = t('dialogue.approval.artist.defaultReason.variants', 'en', { source: 'local log' });
  assert.ok(enLocalVariants.includes(sentPayloads[0].reason), `unexpected reason: ${sentPayloads[0].reason}`);
  // The approval card draws its buff table from these, G1 first.
  assert.deepEqual(sentPayloads[0].autoGates.map((entry) => entry.gate), ['G1', 'G2']);
  assert.ok(sentPayloads[0].autoGates.every((entry) => Number.isInteger(entry.brandTenths)
    && Number.isInteger(entry.buffAtkTenths)
    && Number.isInteger(entry.identityTenths)
    && entry.identityZ2Tenths === null));

  const savedPending = await PendingApproval.findOne({ requestId: sentPayloads[0].requestId }).lean();
  assert.ok(savedPending);
  assert.equal(savedPending.name, 'Aurelia');
  // A decided card is redrawn from the saved request, so the gates must survive the save.
  assert.deepEqual(savedPending.autoGates, sentPayloads[0].autoGates);

  // Re-submitting while pending is deduplicated.
  const dup = await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-02',
    candidates: [goodCandidate({ gate: 'G1' }), goodCandidate({ gate: 'G2' })],
  });
  assert.equal(dup.results[0].reason, 'pending_exists');
  assert.equal(sentPayloads.length, 1);
});

test('skips TrustedUser, Blacklist, Watchlist, Whitelist (including alts) and active rejection cooldown', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  await Promise.all([
    TrustedUser.create({ name: 'GuildMain', allCharacters: ['GuildMain', 'TrustAlt'] }),
    Blacklist.create({ name: 'BadMain', allCharacters: ['BadMain', 'BadAlt'], scope: 'global', guildId: '' }),
    Watchlist.create({ name: 'WatchSup', allCharacters: ['WatchSup'] }),
    Whitelist.create({ name: 'GoodSup', allCharacters: ['GoodSup'] }),
  ]);
  const now = new Date('2026-12-06T12:00:00Z');
  await stampSupportAutoRejectionCooldown('RejectedSup', { now, connectDBFn: noopConnect });

  let dmCount = 0;
  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    nowFn: () => now,
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async () => {
      dmCount += 1;
      return { success: true, deliveredApproverIds: ['a'], deliveredDmMessages: [] };
    },
  });

  const out = await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-02',
    candidates: [
      goodCandidate({ support: { name: 'TrustAlt', className: 'Bard', spec: 'Desperate Salvation' } }),
      goodCandidate({ support: { name: 'BadAlt', className: 'Paladin', spec: 'Blessed Aura' } }),
      goodCandidate({ support: { name: 'WatchSup', className: 'Artist', spec: 'Full Bloom' } }),
      goodCandidate({ support: { name: 'GoodSup', className: 'Bard', spec: 'Desperate Salvation' } }),
      goodCandidate({ support: { name: 'RejectedSup', className: 'Paladin', spec: 'Blessed Aura' } }),
    ],
  });

  assert.deepEqual(
    out.results.map((r) => [r.supportName, r.reason]),
    [
      ['TrustAlt', 'trusted'],
      ['BadAlt', 'already_blacklisted'],
      ['WatchSup', 'already_watchlisted'],
      ['GoodSup', 'already_whitelisted'],
      ['RejectedSup', 'rejection_cooldown'],
    ],
  );
  assert.equal(dmCount, 0);
});

test('approval card handles null guild safely and formats reporting user snowflake without broken <@auto-whitelist>', async () => {
  assert.equal(formatRequesterValue('Auto-whitelist (Local log)', '123456789012345678'), 'Auto-whitelist (Local log) (<@123456789012345678>)');
  assert.equal(formatRequesterValue('Auto-whitelist (Local log)', 'auto-whitelist'), 'Auto-whitelist (Local log)');

  const embedWithNullGuild = buildListAddApprovalEmbed(null, {
    requestId: 'req-auto-1',
    type: 'white',
    scope: 'global',
    action: 'add',
    name: 'Aurelia',
    raid: 'Kazeros Hard',
    reason: 'Auto-whitelist (Local log)',
    requestedByUserId: '123456789012345678',
    requestedByDisplayName: 'Auto-whitelist (Local log)',
  }, { lang: 'en' }).toJSON();
  assert.ok(embedWithNullGuild.description.includes('Auto-whitelist (Local log)'));
  const requesterField = embedWithNullGuild.fields.find((f) => f.value.includes('<@123456789012345678>'));
  assert.ok(requesterField);
});

test('startWhitelistSupAutoBridge stays off when secret is missing or short and starts cleanly when valid', async () => {
  const logs = [];
  const warns = [];
  const logger = {
    log: (...args) => logs.push(args.join(' ')),
    warn: (...args) => warns.push(args.join(' ')),
    error: () => {},
  };

  assert.equal(startWhitelistSupAutoBridge({}, { secret: '', logger }), null);
  assert.ok(logs.some((line) => line.includes('INTERNAL_API_SECRET not set')));

  assert.equal(startWhitelistSupAutoBridge({}, { secret: 'short-secret', logger }), null);
  assert.ok(warns.some((line) => line.includes('shorter than 16 chars')));

  const handle = startWhitelistSupAutoBridge({}, {
    secret: 'valid-secret-for-bridge-test-1234',
    port: 0,
    host: '127.0.0.1',
    logger,
    getConfigFn: async () => ({ enabled: false }),
    createSubmitterFn: () => ({ evaluateCandidates: async () => ({ enabled: false, results: [] }) }),
  });
  assert.ok(handle);
  try {
    const info = await handle.ready;
    assert.ok(info.port > 0);
  } finally {
    await handle.stop();
  }
});

test('startWhitelistSupAutoBridge starts with its production submitter wiring and answers /health', async () => {
  const errors = [];
  const logger = { log: () => {}, warn: () => {}, error: (...args) => errors.push(args.join(' ')) };

  const handle = startWhitelistSupAutoBridge({}, {
    secret: 'valid-secret-for-bridge-test-1234',
    port: 0,
    host: '127.0.0.1',
    logger,
    getConfigFn: async () => ({ enabled: false }),
  });
  assert.deepEqual(errors, []);
  assert.ok(handle, 'the bridge starts without an injected submitter');
  try {
    const { port } = await handle.ready;
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'ok');
  } finally {
    await handle.stop();
  }
});

test('maxProposals caps proposals within a single batch while still recording gate progress', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const sentPayloads = [];
  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sentPayloads.push(payload);
      return {
        success: true,
        deliveredApproverIds: ['approver-1'],
        deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-1', messageId: `msg-${sentPayloads.length}` }],
      };
    },
  });

  const out = await submitter.evaluateCandidates({
    source: 'local',
    weekKey: '2026-12-02',
    maxProposals: 1,
    candidates: [
      goodCandidate({ gate: 'G1', support: { name: 'SupOne', className: 'Paladin', spec: 'Blessed Aura' } }),
      goodCandidate({ gate: 'G2', support: { name: 'SupOne', className: 'Paladin', spec: 'Blessed Aura' } }),
      goodCandidate({ gate: 'G1', support: { name: 'SupTwo', className: 'Bard', spec: 'Desperate Salvation' } }),
      goodCandidate({ gate: 'G2', support: { name: 'SupTwo', className: 'Bard', spec: 'Desperate Salvation' } }),
      goodCandidate({ gate: 'G1', support: { name: 'SupThree', className: 'Artist', spec: 'Full Bloom' } }),
      goodCandidate({ gate: 'G2', support: { name: 'SupThree', className: 'Artist', spec: 'Full Bloom' } }),
    ],
  });

  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].name, 'SupOne');
  assert.deepEqual(
    out.results.map((r) => [r.supportName, r.status, r.reason || null]),
    [
      ['SupOne', 'gate_recorded', null],
      ['SupOne', 'proposed', null],
      ['SupTwo', 'gate_recorded', null],
      ['SupTwo', 'deferred', 'proposal_budget_exhausted'],
      ['SupThree', 'gate_recorded', null],
      ['SupThree', 'deferred', 'proposal_budget_exhausted'],
    ],
  );
  // Gate progress for deferred supports remains persisted so a later batch can propose them.
  const supTwoState = await WhitelistSupAutoState.findOne({ nameKey: 'suptwo' }).lean();
  assert.equal(supTwoState?.gateProgress?.length, 2);
});

test('evaluateCandidates logs one concise summary line per batch with per-gate outcomes and below_threshold tenths without Discord IDs', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const logs = [];
  const submitter = createAutoWhitelistSubmitter({
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    logger: { log: (...args) => logs.push(args.join(' ')) },
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async () => ({
      success: true,
      deliveredApproverIds: ['approver-1'],
      deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-log-1' }],
    }),
  });

  const lowValk = goodCandidate({
    raidKey: 'serca',
    difficulty: 'Nightmare',
    gate: 'G2',
    support: { name: 'LowValk', className: 'Valkyrie', spec: 'Liberator' },
    dpsRows: [
      { totalDmg: 10000, brandDmg: 9650, buffAtkDmg: 8940, identityDmg: 6680 },
      { totalDmg: 10000, brandDmg: 9650, buffAtkDmg: 8940, identityDmg: 6680 },
      { totalDmg: 10000, brandDmg: 9650, buffAtkDmg: 8940, identityDmg: 6680 },
    ],
  });
  const lowBard = goodCandidate({
    raidKey: 'serca',
    difficulty: 'Nightmare',
    gate: 'G1',
    support: { name: 'LowBard', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: [
      {
        totalDmg: 10000,
        brandDmg: 9500,
        buffAtkDmg: 9200,
        identityDmg: 7000,
        bardZ: {
          effectiveDenom: 10000,
          z1: { b1: 0, b2: 0, b3: 6500 },
          z2: { b1: 0, b2: 0, b3: 5500 },
        },
      },
      {
        totalDmg: 10000,
        brandDmg: 9500,
        buffAtkDmg: 9200,
        identityDmg: 7000,
        bardZ: {
          effectiveDenom: 10000,
          z1: { b1: 0, b2: 0, b3: 6500 },
          z2: { b1: 0, b2: 0, b3: 5500 },
        },
      },
      {
        totalDmg: 10000,
        brandDmg: 9500,
        buffAtkDmg: 9200,
        identityDmg: 7000,
        bardZ: {
          effectiveDenom: 10000,
          z1: { b1: 0, b2: 0, b3: 6500 },
          z2: { b1: 0, b2: 0, b3: 5500 },
        },
      },
    ],
  });

  await submitter.evaluateCandidates({
    source: 'public',
    weekKey: '2026-12-02',
    reportedByDiscordId: '998877665544332211',
    candidates: [
      goodCandidate({ raidKey: 'serca', difficulty: 'Nightmare', gate: 'G1', support: { name: 'GoodValk', className: 'Valkyrie', spec: 'Liberator' } }),
      lowValk,
      lowBard,
    ],
  });

  assert.equal(logs.length, 1);
  assert.match(logs[0], /\[whitelist-sup-auto\] evaluate source=public week=2026-12-02 count=3/);
  assert.match(logs[0], /GoodValk Serca NM G1: gate_recorded/);
  assert.match(logs[0], /LowValk Serca NM G2: skipped\/below_threshold \(96\.5%\/89\.4%\/66\.8%\)/);
  assert.match(logs[0], /LowBard Serca NM G1: skipped\/below_threshold \(95\.0%\/92\.0%\/65\.0%\/55\.0%\)/);
  assert.equal(logs[0].includes('998877665544332211'), false, 'never log Discord IDs');
  assert.equal(logs[0].includes('owner-guild-1'), false, 'never log guild IDs');
});

function raceSubmitter({ onSend, ...deps } = {}) {
  const sent = [];
  const submitter = createAutoWhitelistSubmitter({
    ...deps,
    connectDBFn: noopConnect,
    ownerGuildId: 'owner-guild-1',
    getConfigFn: () => getWhitelistSupAutoConfig({ connectDBFn: noopConnect }),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      sent.push(payload);
      if (onSend) return onSend(payload);
      return {
        success: true,
        deliveredApproverIds: ['approver-1'],
        deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-1' }],
      };
    },
  });
  return { submitter, sent };
}

test('two gates recorded at the same moment both survive, and a first-time race does not throw', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const { submitter, sent } = raceSubmitter();
  await Promise.all([
    submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G1' })] }),
    submitter.evaluateCandidates({ source: 'public', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })] }),
  ]);
  const state = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  const gates = (state?.gateProgress || []).map((entry) => entry.gate).sort();
  assert.ok(sent.length === 1 || gates.join(',') === 'G1,G2', `lost a gate: sent=${sent.length} gates=${gates}`);
});

test('a gate recorded for another raid while the approver DM is out is kept', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const otherRaid = { weekKey: '2026-12-02', raid: 'Serca Hard', gate: 'G1', seenAt: new Date() };
  const { submitter } = raceSubmitter({
    onSend: async () => {
      await WhitelistSupAutoState.updateOne({ nameKey: 'aurelia' }, { $push: { gateProgress: otherRaid } });
      return {
        success: true,
        deliveredApproverIds: ['approver-1'],
        deliveredDmMessages: [{ approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-1' }],
      };
    },
  });
  await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G1' })] });
  const proposed = await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })] });
  assert.equal(proposed.results[0].status, 'proposed');
  const state = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.deepEqual(state.gateProgress.map((entry) => `${entry.raid} ${entry.gate}`), ['Serca Hard G1']);
});

test('a failed delivery does not clear a lease another sync took over', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const otherLease = new Date(Date.now() + 10 * 60 * 1000);
  const { submitter } = raceSubmitter({
    onSend: async () => {
      await WhitelistSupAutoState.updateOne({ nameKey: 'aurelia' }, { $set: { proposalInFlightUntil: otherLease } });
      return { success: false, reason: 'approver_dm_failed' };
    },
  });
  await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G1' })] });
  const failed = await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })] });
  assert.equal(failed.results[0].status, 'delivery_failed');
  const state = await WhitelistSupAutoState.findOne({ nameKey: 'aurelia' }).lean();
  assert.equal(state.proposalInFlightUntil?.getTime(), otherLease.getTime());
});

test('a gate stored twice by two simultaneous syncs shows once on the proposal', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const seenAt = new Date();
  await WhitelistSupAutoState.create({
    nameKey: 'aurelia', name: 'Aurelia', className: 'Paladin',
    gateProgress: [
      { weekKey: '2026-12-02', raid: 'Kazeros Hard', gate: 'G1', brandTenths: 900, buffAtkTenths: 900, identityTenths: 700, seenAt },
      { weekKey: '2026-12-02', raid: 'Kazeros Hard', gate: 'G1', brandTenths: 950, buffAtkTenths: 950, identityTenths: 750, seenAt },
    ],
  });
  const { submitter, sent } = raceSubmitter();
  const result = await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })] });
  assert.equal(result.results[0].status, 'proposed');
  assert.deepEqual(sent[0].autoGates.map((entry) => entry.gate), ['G1', 'G2']);
  assert.equal(sent[0].autoGates[0].brandTenths, 950, 'the newest copy wins');
});

test('a first gate write that loses the insert race to another sync retries as an update', async (t) => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const original = WhitelistSupAutoState.updateOne.bind(WhitelistSupAutoState);
  let calls = 0;
  t.mock.method(WhitelistSupAutoState, 'updateOne', async (...args) => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    return original(...args);
  });
  const { submitter } = raceSubmitter();
  const result = await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G1' })] });
  assert.equal(result.results[0].status, 'gate_recorded');
});

test('the default reason is written in the owner server language', async () => {
  await setWhitelistSupAutoEnabled(true, {}, { connectDBFn: noopConnect });
  const asked = [];
  const { submitter, sent } = raceSubmitter({
    resolveReasonLanguageFn: async (guildId) => { asked.push(guildId); return 'vi'; },
  });
  await submitter.evaluateCandidates({ source: 'local', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G1' })] });
  const result = await submitter.evaluateCandidates({ source: 'public', weekKey: '2026-12-02', candidates: [goodCandidate({ gate: 'G2', encounterId: 'enc-2' })] });
  assert.equal(result.results[0].status, 'proposed');
  assert.deepEqual(asked, ['owner-guild-1']);
  const viPublicVariants = t('dialogue.approval.artist.defaultReason.variants', 'vi', { source: 'log public' });
  assert.ok(viPublicVariants.includes(sent[0].reason), `unexpected vi reason: ${sent[0].reason}`);
});

test('store persists nearMissMarginTenths (0/10/15, default 10), stamps 7-day near-miss cooldown, and PendingApproval stores G4 fields', async () => {
  const initial = await getWhitelistSupAutoConfig({ connectDBFn: noopConnect });
  assert.equal(initial.nearMissMarginTenths, 10);

  const loose = await setWhitelistSupAutoNearMissMargin(15, { userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.equal(loose.nearMissMarginTenths, 15);

  const off = await setWhitelistSupAutoNearMissMargin(0, { userId: '1', userTag: 'admin' }, { connectDBFn: noopConnect });
  assert.equal(off.nearMissMarginTenths, 0);

  await assert.rejects(
    () => setWhitelistSupAutoNearMissMargin(5, {}, { connectDBFn: noopConnect }),
    /margin/i,
  );
  await assert.rejects(
    () => setWhitelistSupAutoNearMissMargin('10', {}, { connectDBFn: noopConnect }),
    /margin/i,
  );

  // Threshold reset leaves nearMissMarginTenths untouched.
  const afterReset = await resetWhitelistSupAutoThresholds({}, { connectDBFn: noopConnect });
  assert.equal(afterReset.nearMissMarginTenths, 0);

  // Near-miss cooldown is 7 days and leaves normal rejectedUntil untouched.
  const now = new Date('2026-12-14T08:00:00Z');
  assert.equal(DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS, 7 * 24 * 60 * 60 * 1000);
  const until = await stampSupportAutoNearMissRejectionCooldown('NearSup', { now, connectDBFn: noopConnect });
  assert.equal(until.getTime(), now.getTime() + DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS);
  const stateDoc = await WhitelistSupAutoState.findOne({ nameKey: 'nearsup' }).lean();
  assert.equal(stateDoc.nearMissRejectedUntil.getTime(), until.getTime());
  assert.equal(stateDoc.rejectedUntil, null);

  // PendingApproval persists G4 near-miss metadata cleanly.
  await PendingApproval.create({
    requestId: 'req-g4-test-1',
    source: 'auto-whitelist-public',
    type: 'white',
    name: 'NearSup',
    raid: 'Kazeros Hard',
    autoProposalTier: 'near',
    autoGates: [{
      gate: 'G2',
      brandTenths: 955,
      buffAtkTenths: 949,
      identityTenths: 700,
      identityZ2Tenths: null,
      logsUrl: 'https://lostark.bible/logs/1',
      tier: 'near',
      branch: 'primary',
      thresholdsTenths: { brand: 950, buffAtk: 950, identity: 600, identityZ2: null },
      shortfallHundredths: 4,
    }],
    requestedByUserId: 'auto-whitelist',
  });
  const saved = await PendingApproval.findOne({ requestId: 'req-g4-test-1' }).lean();
  assert.equal(saved.autoProposalTier, 'near');
  assert.equal(saved.autoGates[0].tier, 'near');
  assert.equal(saved.autoGates[0].branch, 'primary');
  assert.equal(saved.autoGates[0].shortfallHundredths, 4);
  assert.deepEqual(saved.autoGates[0].thresholdsTenths, {
    brand: 950,
    buffAtk: 950,
    identity: 600,
    identityZ2: null,
  });
});
