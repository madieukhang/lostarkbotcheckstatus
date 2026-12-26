import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { createButtonRoutes, createSelectRoutes } from '../bot/app/interaction-router.js';
import { WHITELIST_SUP_AUTO_IDS, handleWhitelistSupAutoSelect } from '../bot/handlers/setup/whitelistSupAuto.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

function setupEnv(t) {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });
}

function nearMissPayload(overrides = {}) {
  return {
    requestId: 'near-req-1',
    source: 'auto-whitelist-public',
    type: 'white',
    scope: 'global',
    guildId: 'owner-guild',
    name: 'NearSup',
    reason: 'Near the auto whitelist thresholds: G2 Atk 94.9%/95% (-0.1) (public log)',
    raid: 'Kazeros Hard',
    autoProposalTier: 'near',
    autoGates: [
      { gate: 'G1', tier: 'pass', branch: 'primary', brandTenths: 960, buffAtkTenths: 960, identityTenths: 700, identityZ2Tenths: null, thresholdsTenths: { brand: 950, buffAtk: 950, identity: 600, identityZ2: null }, shortfallHundredths: 0, logsUrl: 'https://lostark.bible/logs/1' },
      { gate: 'G2', tier: 'near', branch: 'primary', brandTenths: 960, buffAtkTenths: 949, identityTenths: 700, identityZ2Tenths: null, thresholdsTenths: { brand: 950, buffAtk: 950, identity: 600, identityZ2: null }, shortfallHundredths: 4, logsUrl: 'https://lostark.bible/logs/2' },
    ],
    requestedByUserId: 'auto-whitelist',
    requestedByDisplayName: 'Auto-whitelist (Public log)',
    approverIds: ['approver-1'],
    ...overrides,
  };
}

test('listadd_approvewatch writes type watch, routes via interaction-router, and notifies as watch', async (t) => {
  setupEnv(t);
  const routes = createButtonRoutes({ handleListAddApprovalButton: () => 'routed' });
  const matched = routes.find((r) => r.prefixes?.some((p) => 'listadd_approvewatch:near-req-1'.startsWith(p)));
  assert.ok(matched, 'interaction-router must route listadd_approvewatch:');
  const selectRoutes = createSelectRoutes({});
  const marginRoute = selectRoutes.find((r) => r.exact === WHITELIST_SUP_AUTO_IDS.marginSelect);
  assert.ok(marginRoute, 'R5: interaction-router must route wlsupauto-select:margin');
  assert.equal(marginRoute.handle, handleWhitelistSupAutoSelect);

  mockPendingApprovalModel(t, PendingApproval, nearMissPayload());
  t.mock.method(PendingApproval, 'deleteOne', async () => ({ deletedCount: 1 }));

  const executed = [];
  const notified = [];
  const edits = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async (p) => { executed.push(p); return { ok: true, content: 'Saved' }; },
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async (p, res, rejected) => { notified.push({ p, res, rejected }); },
  });

  await handler({
    customId: 'listadd_approvewatch:near-req-1',
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-1' },
    deferUpdate: async () => {},
    editReply: async (value) => edits.push(value),
  });

  assert.equal(executed.length, 1);
  assert.equal(executed[0].type, 'watch');
  assert.equal(notified.length, 1);
  assert.equal(notified[0].p.type, 'watch');
  assert.equal(notified[0].rejected, false);
  const decidedEmbed = edits.at(-1).embeds[0].toJSON();
  const listField = decidedEmbed.fields.find((f) => /List/i.test(f.name));
  assert.match(listField.value, /Watchlist/i);
});

test('listadd_approvewatch duplicate persists type watch on PendingApproval for later overwrite (R4)', async (t) => {
  setupEnv(t);
  const pending = mockPendingApprovalModel(t, PendingApproval, nearMissPayload());
  const edits = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async (p) => ({
      ok: false,
      isDuplicate: true,
      existingEntry: { _id: 'existing-id-99', name: 'NearSup', reason: 'Old note', notes: [] },
      seenType: p.type,
    }),
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => assert.fail('Duplicate should not notify yet'),
  });

  await handler({
    customId: 'listadd_approvewatch:near-req-1',
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-1' },
    deferUpdate: async () => {},
    editReply: async (value) => edits.push(value),
  });

  assert.equal(pending.get().duplicateEntryId, 'existing-id-99');
  assert.equal(pending.get().type, 'watch', 'R4: persisted PendingApproval type must become watch before overwrite');
  assert.equal(pending.get().processingAction, undefined);
});

test('skip on near-miss stamps 7-day near-miss cooldown while reject on full pass stamps 14-day cooldown (D10)', async (t) => {
  setupEnv(t);
  const normalCooldowns = [];
  const nearCooldowns = [];

  mockPendingApprovalModel(t, PendingApproval, nearMissPayload({ requestId: 'near-skip-1', autoProposalTier: 'near' }));
  t.mock.method(PendingApproval, 'deleteOne', async () => ({ deletedCount: 1 }));

  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async () => assert.fail('Skip must not add'),
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    onAutoWhitelistRejected: async (name) => normalCooldowns.push(name),
    onAutoWhitelistNearMissRejected: async (name) => nearCooldowns.push(name),
  });

  await handler({
    customId: 'listadd_reject:near-skip-1',
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-1' },
    deferUpdate: async () => {},
    editReply: async () => {},
  });
  assert.deepEqual(nearCooldowns, ['NearSup']);
  assert.deepEqual(normalCooldowns, []);

  // Full pass reject keeps the 14-day cooldown.
  mockPendingApprovalModel(t, PendingApproval, nearMissPayload({ requestId: 'pass-reject-1', name: 'PassSup', autoProposalTier: 'pass' }));
  await handler({
    customId: 'listadd_reject:pass-reject-1',
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-2' },
    deferUpdate: async () => {},
    editReply: async () => {},
  });
  assert.deepEqual(normalCooldowns, ['PassSup']);
  assert.deepEqual(nearCooldowns, ['NearSup']);
});

test('rejecting an auto-whitelist proposal overlaps cooldown stamp and snapshot lookup', async (t) => {
  setupEnv(t);
  mockPendingApprovalModel(t, PendingApproval, nearMissPayload({ requestId: 'near-parallel-1', autoProposalTier: 'near' }));
  t.mock.method(PendingApproval, 'deleteOne', async () => ({ deletedCount: 1 }));

  let releaseSnapshotWait;
  const snapshotStarted = new Promise((resolve) => { releaseSnapshotWait = resolve; });
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async () => assert.fail('Reject must not add'),
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    onAutoWhitelistNearMissRejected: async () => {
      await Promise.race([
        snapshotStarted,
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error('reject cooldown and snapshot ran serially')), 500).unref();
        }),
      ]);
    },
    findRosterSnapshot: async () => {
      releaseSnapshotWait();
      return null;
    },
  });

  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));

  await handler({
    customId: 'listadd_reject:near-parallel-1',
    user: { id: 'approver-1', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'msg-3' },
    deferUpdate: async () => {},
    editReply: async () => {},
  });

  assert.equal(warnings.length, 0, `expected parallel execution without timeout warning, got: ${warnings.join('; ')}`);
});
