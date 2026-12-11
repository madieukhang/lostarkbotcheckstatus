import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildListAddApprovalEmbed,
} from '../bot/handlers/list/helpers.js';
import {
  getWhitelistSupAutoConfig,
  setWhitelistSupAutoCaptureEvidence,
} from '../bot/services/whitelist-sup-auto/store.js';
import { createAutoWhitelistSubmitter } from '../bot/services/whitelist-sup-auto/submitter.js';
import { startWhitelistSupAutoHttpServer } from '../bot/services/whitelist-sup-auto/httpServer.js';
import { archiveImageBuffer } from '../bot/utils/imageRehost.js';
import { t } from '../bot/services/i18n/index.js';

const OWNER_GUILD = { id: 'owner-1', name: 'Game Is Life' };
const TEST_SECRET = 'super-secret-bridge-token-123456';
const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

const fieldByName = (embed, label) => embed.data.fields.find((field) => field.name.includes(label));

function makeInMemoryConfigModel() {
  let doc = null;
  return {
    get: () => doc,
    findOne: () => ({ lean: async () => (doc ? structuredClone(doc) : null) }),
    findOneAndUpdate: (_filter, update) => ({
      lean: async () => {
        if (!doc) doc = structuredClone(update.$setOnInsert || {});
        Object.assign(doc, structuredClone(update.$set || {}));
        return structuredClone(doc);
      },
    }),
  };
}

function makeFakeEmptyModel() {
  return {
    findOne: () => ({
      collation() { return this; },
      select() { return this; },
      lean: async () => null,
    }),
  };
}

// Applies the update operators the submitter uses on a state document.
function applyStateUpdate(doc, update) {
  Object.assign(doc, structuredClone(update.$set || {}));
  const pull = update.$pull?.gateProgress;
  if (pull) {
    const matchesOne = (entry, cond) => Object.entries(cond).every(([key, value]) =>
      value && typeof value === 'object' && '$ne' in value ? entry[key] !== value.$ne : entry[key] === value);
    const matches = (entry) => (pull.$or ? pull.$or.some((cond) => matchesOne(entry, cond)) : matchesOne(entry, pull));
    doc.gateProgress = (doc.gateProgress || []).filter((entry) => !matches(entry));
  }
  const push = update.$push?.gateProgress;
  if (push) doc.gateProgress = [...(doc.gateProgress || []), ...structuredClone(push.$each)].slice(push.$slice);
}

function makeInMemoryStateModel() {
  const byKey = new Map();
  return {
    findOne: ({ nameKey }) => ({ lean: async () => (byKey.has(nameKey) ? structuredClone(byKey.get(nameKey)) : null) }),
    findOneAndUpdate: (filter, update) => ({
      lean: async () => {
        let doc = byKey.get(filter.nameKey);
        if (!doc) {
          if (filter.$or) return null;
          doc = structuredClone(update.$setOnInsert || { nameKey: filter.nameKey });
        } else if (filter.$or) {
          const leaseExpired = !doc.proposalInFlightUntil
            || new Date(doc.proposalInFlightUntil) <= filter.$or[1].proposalInFlightUntil.$lte;
          if (!leaseExpired) return null;
        }
        applyStateUpdate(doc, update);
        byKey.set(filter.nameKey, doc);
        return structuredClone(doc);
      },
    }),
    updateOne: async (filter, update, options = {}) => {
      let doc = byKey.get(filter.nameKey);
      if (doc && 'proposalInFlightUntil' in filter
        && new Date(doc.proposalInFlightUntil).getTime() !== new Date(filter.proposalInFlightUntil).getTime()) {
        return { matchedCount: 0 };
      }
      if (!doc && options.upsert) {
        doc = structuredClone(update.$setOnInsert || { nameKey: filter.nameKey });
        byKey.set(filter.nameKey, doc);
      }
      if (doc) applyStateUpdate(doc, update);
      return { matchedCount: doc ? 1 : 0 };
    },
  };
}

function makeInMemoryPendingModel(initial = null) {
  let doc = initial ? structuredClone(initial) : null;
  const matches = (filter) => {
    if (!doc) return false;
    return Object.entries(filter).every(([key, expected]) => {
      if (key === '$or') {
        return expected.some((branch) => Object.entries(branch).every(([k, v]) => {
          if (v === null) return doc[k] == null;
          if (v && typeof v === 'object' && '$lte' in v) return doc[k] <= v.$lte;
          return doc[k] === v;
        }));
      }
      const actual = doc[key];
      if (expected instanceof RegExp) return expected.test(String(actual || ''));
      if (expected && typeof expected === 'object' && '$in' in expected) {
        return expected.$in.includes(actual ?? null);
      }
      return actual === expected;
    });
  };
  return {
    get: () => doc,
    set: (next) => { doc = next ? structuredClone(next) : null; },
    findOne: (filter) => ({
      select() { return this; },
      lean: async () => (matches(filter) ? structuredClone(doc) : null),
    }),
    exists: async (filter) => (matches(filter) ? { _id: 'pending' } : null),
    findOneAndUpdate: (filter, update) => ({
      lean: async () => {
        if (!matches(filter)) return null;
        Object.assign(doc, structuredClone(update.$set || {}));
        return structuredClone(doc);
      },
    }),
  };
}

function makeQualifyingCandidate(gate, logsUrl) {
  return {
    raidKey: 'belgardin',
    difficulty: 'Hard',
    gate,
    encounterId: `enc-${gate}`,
    isBus: false,
    logsUrl,
    support: { name: 'Protectionavi', className: 'Paladin', spec: 'Blessed Aura' },
    dpsRows: [
      { totalDmg: 1000000, brandDmg: 980000, buffAtkDmg: 970000, identityDmg: 820000 },
      { totalDmg: 1000000, brandDmg: 980000, buffAtkDmg: 970000, identityDmg: 820000 },
      { totalDmg: 1000000, brandDmg: 980000, buffAtkDmg: 970000, identityDmg: 820000 },
    ],
  };
}

test('captureEvidence defaults to false and toggles cleanly without resetting enabled or thresholds', async () => {
  const ConfigModel = makeInMemoryConfigModel();
  const initial = await getWhitelistSupAutoConfig({ ConfigModel, connectDBFn: async () => {} });
  assert.equal(initial.captureEvidence, false);

  const turnedOn = await setWhitelistSupAutoCaptureEvidence(
    true,
    { userId: 'u1', userTag: 'mod#1' },
    { ConfigModel, connectDBFn: async () => {} },
  );
  assert.equal(turnedOn.captureEvidence, true);
  assert.equal(turnedOn.enabled, false);
  assert.equal(turnedOn.thresholds.Paladin.brand, 90);

  const turnedOff = await setWhitelistSupAutoCaptureEvidence(
    false,
    { userId: 'u1', userTag: 'mod#1' },
    { ConfigModel, connectDBFn: async () => {} },
  );
  assert.equal(turnedOff.captureEvidence, false);
});

test('auto-whitelist approval card shows clickable links for both G1 and G2 when per-gate logsUrl are stored', () => {
  const payload = {
    requestId: 'req-two-links',
    guildId: OWNER_GUILD.id,
    channelId: '',
    type: 'white',
    name: 'Protectionavi',
    reason: 'Auto-whitelist',
    raid: 'Belgardin Hard',
    logsUrl: 'https://lostark.bible/logs/g1log',
    scope: 'global',
    action: 'add',
    source: 'auto-whitelist-public',
    requestedByUserId: '390361918071635968',
    requestedByDisplayName: 'Auto-whitelist (Public log)',
    autoGates: [
      { gate: 'G2', brandTenths: 987, buffAtkTenths: 984, identityTenths: 837, identityZ2Tenths: null, logsUrl: 'https://lostark.bible/logs/g2log' },
      { gate: 'G1', brandTenths: 983, buffAtkTenths: 989, identityTenths: 831, identityZ2Tenths: null, logsUrl: 'https://lostark.bible/logs/g1log' },
    ],
  };

  for (const lang of ['vi', 'en', 'jp']) {
    const embed = buildListAddApprovalEmbed(OWNER_GUILD, payload, { lang });
    const requester = fieldByName(embed, t('dialogue.approval.fields.requestedBy', lang));
    assert.ok(requester.value.includes('[G1](https://lostark.bible/logs/g1log)'), `${lang} missing G1 link`);
    assert.ok(requester.value.includes('[G2](https://lostark.bible/logs/g2log)'), `${lang} missing G2 link`);
    assert.ok(
      requester.value.indexOf('[G1]') < requester.value.indexOf('[G2]'),
      `${lang} should order G1 before G2`,
    );
  }
});

test('submitter stores per-gate logsUrl on autoGates and emits evidenceCapture only when captureEvidence is enabled on public source', async () => {
  const runProposal = async ({ captureEvidence, source }) => {
    const deliveredPayloads = [];
    const PendingModel = makeInMemoryPendingModel();
    const submitter = createAutoWhitelistSubmitter({
      // No database here, so the owner server language is given.
      resolveReasonLanguageFn: async () => 'en',
      client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
      ownerGuildId: OWNER_GUILD.id,
      sendListAddApprovalToApprovers: async (_guild, payload) => {
        deliveredPayloads.push(payload);
        return { success: true, deliveredApproverIds: ['app-1'], deliveredDmMessages: [] };
      },
      persistDeliveredApprovalFn: async (_model, payload) => { PendingModel.set(payload); },
      connectDBFn: async () => {},
      logger: { log() {}, warn() {} },
      getConfigFn: async () => ({
        enabled: true,
        captureEvidence,
        thresholds: {
          Bard: { brand: 90, buffAtk: 90, identity: 60, identityZ2: 60 },
          Paladin: { brand: 90, buffAtk: 90, identity: 60 },
          Artist: { brand: 90, buffAtk: 90, identity: 60 },
          Valkyrie: { brand: 90, buffAtk: 90, identity: 60 },
        },
      }),
      models: {
        TrustedUser: makeFakeEmptyModel(),
        Blacklist: makeFakeEmptyModel(),
        Watchlist: makeFakeEmptyModel(),
        Whitelist: makeFakeEmptyModel(),
        PendingApproval: PendingModel,
        WhitelistSupAutoState: makeInMemoryStateModel(),
      },
    });
    const out = await submitter.evaluateCandidates({
      source,
      weekKey: '2026-12-09',
      candidates: [
        makeQualifyingCandidate('G1', source === 'public' ? 'https://lostark.bible/logs/g1' : ''),
        makeQualifyingCandidate('G2', source === 'public' ? 'https://lostark.bible/logs/g2' : ''),
      ],
    });
    return { out, payload: deliveredPayloads[0] };
  };

  const offPublic = await runProposal({ captureEvidence: false, source: 'public' });
  assert.equal(offPublic.out.results[1].status, 'proposed');
  assert.equal(offPublic.out.results[1].evidenceCapture, undefined);
  assert.deepEqual(
    offPublic.payload.autoGates.map((g) => [g.gate, g.logsUrl]),
    [['G1', 'https://lostark.bible/logs/g1'], ['G2', 'https://lostark.bible/logs/g2']],
  );

  const onPublic = await runProposal({ captureEvidence: true, source: 'public' });
  assert.deepEqual(onPublic.out.results[1].evidenceCapture, {
    requestId: onPublic.payload.requestId,
    supportName: 'Protectionavi',
    raid: 'Belgardin Hard',
    gates: [
      { gate: 'G1', logsUrl: 'https://lostark.bible/logs/g1' },
      { gate: 'G2', logsUrl: 'https://lostark.bible/logs/g2' },
    ],
  });

  const onLocal = await runProposal({ captureEvidence: true, source: 'local' });
  assert.equal(onLocal.out.results[1].evidenceCapture, undefined);
});

test('attachProposalEvidence archives PNG, updates PendingApproval, redraws approver DMs, and never overwrites approver-edited evidence', async () => {
  const pendingDoc = {
    requestId: '11111111-1111-4111-8111-111111111111',
    guildId: OWNER_GUILD.id,
    channelId: '',
    type: 'white',
    name: 'Protectionavi',
    reason: 'Auto-whitelist',
    raid: 'Belgardin Hard',
    logsUrl: 'https://lostark.bible/logs/g1',
    autoGates: [
      { gate: 'G1', brandTenths: 983, buffAtkTenths: 989, identityTenths: 831, identityZ2Tenths: null, logsUrl: 'https://lostark.bible/logs/g1' },
      { gate: 'G2', brandTenths: 987, buffAtkTenths: 984, identityTenths: 837, identityZ2Tenths: null, logsUrl: 'https://lostark.bible/logs/g2' },
    ],
    imageUrl: '',
    imageMessageId: '',
    imageChannelId: '',
    scope: 'global',
    action: 'add',
    source: 'auto-whitelist-public',
    requestedByUserId: '390361918071635968',
    requestedByDisplayName: 'Auto-whitelist (Public log)',
    processingAction: '',
    processingUntil: null,
    approverIds: ['app-1'],
    dmMessages: [{ approverId: 'app-1', channelId: 'dm-1', messageId: 'msg-1' }],
  };
  const PendingModel = makeInMemoryPendingModel(pendingDoc);
  const archivedCalls = [];
  const synced = [];

  const submitter = createAutoWhitelistSubmitter({

    // No database here, so the owner server language is given.

    resolveReasonLanguageFn: async () => 'en',
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    ownerGuildId: OWNER_GUILD.id,
    sendListAddApprovalToApprovers: async () => ({ success: true }),
    syncApproverDmMessages: async (payload, buildMessage) => {
      synced.push({ payload, vi: buildMessage('vi') });
    },
    findRosterSnapshot: async () => ({ name: 'Protectionavi', classId: 'paladin', itemLevel: 1770, world: 'Thaemine' }),
    archiveImageBufferFn: async (buffer, _client, meta) => {
      archivedCalls.push({ size: buffer.length, meta });
      return { messageId: 'arc-msg-55', channelId: 'arc-ch-55', freshUrl: 'https://cdn.example/buffs-55.png' };
    },
    connectDBFn: async () => {},
    logger: { log() {}, warn() {} },
    models: { PendingApproval: PendingModel },
  });

  const first = await submitter.attachProposalEvidence({
    requestId: pendingDoc.requestId,
    buffer: PNG_1X1,
    filename: 'sup-buffs.png',
  });
  assert.equal(first.ok, true);
  assert.equal(first.status, 'attached');
  assert.equal(archivedCalls.length, 1);
  assert.equal(archivedCalls[0].meta.pending, true);
  assert.equal(PendingModel.get().imageMessageId, 'arc-msg-55');
  assert.equal(PendingModel.get().imageUrl, 'https://cdn.example/buffs-55.png');
  assert.equal(synced.length, 1);
  assert.equal(synced[0].vi.embeds[0].data.image?.url, 'https://cdn.example/buffs-55.png');
  assert.ok(
    synced[0].vi.components[0].toJSON().components.some((btn) => btn.custom_id === `listadd_viewevidence:${pendingDoc.requestId}`),
  );

  // Second call must skip cleanly without archiving again because evidence already exists.
  const second = await submitter.attachProposalEvidence({
    requestId: pendingDoc.requestId,
    buffer: PNG_1X1,
    filename: 'sup-buffs-2.png',
  });
  assert.equal(second.ok, true);
  assert.equal(second.status, 'skipped_existing_or_busy');
  assert.equal(archivedCalls.length, 1);
});

test('HTTP bridge exposes captureEvidence on /config and accepts authenticated PNG uploads on /proposals/:id/evidence', async () => {
  const attached = [];
  const handle = startWhitelistSupAutoHttpServer({
    secret: TEST_SECRET,
    port: 0,
    host: '127.0.0.1',
    log: { log() {}, error() {} },
    getConfig: async () => ({ enabled: true, captureEvidence: true, thresholds: {} }),
    evaluateCandidates: async () => ({ enabled: true, results: [] }),
    attachProposalEvidence: async ({ requestId, buffer, filename }) => {
      attached.push({ requestId, size: buffer.length, filename });
      return { ok: true, status: 'attached', imageMessageId: 'arc-1' };
    },
  });
  const { port } = await handle.ready;
  const base = `http://127.0.0.1:${port}`;

  try {
    const cfgRes = await fetch(`${base}/internal/whitelist-sup-auto/config`, {
      headers: { Authorization: `Bearer ${TEST_SECRET}` },
    });
    const cfg = await cfgRes.json();
    assert.equal(cfg.captureEvidence, true);

    const noAuth = await fetch(`${base}/internal/whitelist-sup-auto/proposals/11111111-1111-4111-8111-111111111111/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG_1X1,
    });
    assert.equal(noAuth.status, 401);

    const notPng = await fetch(`${base}/internal/whitelist-sup-auto/proposals/11111111-1111-4111-8111-111111111111/evidence`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_SECRET}`, 'Content-Type': 'image/png' },
      body: Buffer.from('not a png at all'),
    });
    assert.equal(notPng.status, 400);

    const okRes = await fetch(`${base}/internal/whitelist-sup-auto/proposals/11111111-1111-4111-8111-111111111111/evidence`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_SECRET}`, 'Content-Type': 'image/png' },
      body: PNG_1X1,
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.status, 'attached');
    assert.equal(attached.length, 1);
    assert.equal(attached[0].size, PNG_1X1.length);
  } finally {
    await handle.stop();
  }
});

test('archiveImageBuffer rejects non-image buffers cleanly', async () => {
  const res = await archiveImageBuffer(Buffer.from('plain text'), null, {});
  assert.equal(res, null);
});

test('attachProposalEvidence does not redraw a card an approver decided while the snapshot was read', async () => {
  const PendingModel = makeInMemoryPendingModel({
    requestId: '22222222-2222-4222-8222-222222222222', guildId: OWNER_GUILD.id, type: 'white', name: 'Protectionavi',
    reason: 'Auto-whitelist', raid: 'Belgardin Hard', imageUrl: '', imageMessageId: '', imageChannelId: '',
    scope: 'global', action: 'add', source: 'auto-whitelist-public', requestedByDisplayName: 'Auto-whitelist (Public log)',
    processingAction: '', processingUntil: null, approverIds: ['app-1'], dmMessages: [],
  });
  const submitter = createAutoWhitelistSubmitter({
    // No database here, so the owner server language is given.
    resolveReasonLanguageFn: async () => 'en',
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    ownerGuildId: OWNER_GUILD.id,
    sendListAddApprovalToApprovers: async () => ({ success: true }),
    syncApproverDmMessages: async () => assert.fail('a decided card must not go back to pending buttons'),
    findRosterSnapshot: async () => {
      // An approver clicks Approve while the snapshot is read.
      PendingModel.get().processingAction = 'listadd_approve';
      return null;
    },
    archiveImageBufferFn: async () => ({ messageId: 'arc-msg-66', channelId: 'arc-ch-66', freshUrl: 'https://cdn.example/66.png' }),
    connectDBFn: async () => {},
    logger: { log() {}, warn() {} },
    models: { PendingApproval: PendingModel },
  });
  const result = await submitter.attachProposalEvidence({
    requestId: '22222222-2222-4222-8222-222222222222', buffer: PNG_1X1, filename: 'sup-buffs.png',
  });
  assert.equal(result.ok, true);
  assert.equal(PendingModel.get().imageMessageId, 'arc-msg-66');
});
