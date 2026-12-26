import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import Blacklist from '../bot/models/Blacklist.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import Whitelist from '../bot/models/Whitelist.js';
import WhitelistSupAutoState, { BlacklistSupAutoState } from '../bot/models/WhitelistSupAutoState.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { createListAddOverwriteButtonHandler } from '../bot/handlers/list/add/overwriteButton.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';
import { openTestMongo } from './helpers/mongo.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// The four kinds of request an approver can answer, by where they came from.
const REQUESTS = {
  pass: { source: 'auto-whitelist-public', autoProposalTier: 'pass', type: 'white' },
  near: { source: 'auto-whitelist-local', autoProposalTier: 'near', type: 'white' },
  black: { source: 'auto-blacklist-public', autoProposalTier: '', type: 'black' },
  manual: { source: 'manual', autoProposalTier: '', type: 'black' },
};

let mongo;

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'auto_blacklist_decisions', replSet: false });
  await mongoose.connect(mongo.uri);
});
test.after(() => mongo?.close());

function setupEnv(t) {
  // Every later connect reuses the test database opened above.
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(clearUserLanguageCache);
}

const payloadOf = (kind) => ({
  requestId: `req-${kind}`, name: 'Tenmau', reason: 'low buffs', raid: 'Kazeros Hard', scope: 'global', action: 'add',
  guildId: 'owner', approverIds: ['approver-1'], requestedByUserId: 'auto', requestedByDisplayName: 'Artist', autoGates: [], ...REQUESTS[kind],
});

const interactionFor = (action, kind) => ({
  customId: `${action}:req-${kind}`,
  user: { id: 'approver-1', tag: 'Approver' },
  client: { guilds: { cache: new Map() } },
  message: { id: 'msg-1' },
  deferUpdate: async () => {},
  editReply: async () => {},
});

const quiet = {
  syncApproverDmMessages: async () => {},
  broadcastListChange: async () => {},
  notifyRequesterAboutDecision: async () => {},
};

const HANDLERS = {
  approval: (deps) => createListAddApprovalButtonHandler({
    ...quiet, executeListAddToDatabase: async () => ({ ok: true, content: 'Saved' }), ...deps,
  }),
  overwrite: (deps) => createListAddOverwriteButtonHandler({ ...quiet, ...deps }),
};

// Drives one button with a recorder in place of every state write.
async function click(t, handler, action, kind, extra = {}, request = {}) {
  const pending = mockPendingApprovalModel(t, PendingApproval, { ...payloadOf(kind), ...request });
  const calls = [];
  const record = (name) => async (character) => {
    calls.push([name, character, pending.get() ? 'still pending' : 'already deleted']);
  };
  await HANDLERS[handler]({
    onAutoWhitelistRejected: record('white.reject'),
    onAutoWhitelistNearMissRejected: record('white.skipNear'),
    onAutoWhitelistCleared: record('white.clear'),
    onAutoBlacklistRejected: record('black.reject'),
    onAutoBlacklistCleared: record('black.clear'),
    ...extra,
  })(interactionFor(action, kind));
  return { calls, pending };
}

// [handler, button, the one state write each kind of request makes]
const DECISIONS = [
  ['approval', 'listadd_reject', { pass: 'white.reject', near: 'white.skipNear', black: 'black.reject' }],
  ['approval', 'listadd_approve', { pass: 'white.clear', near: 'white.clear', black: 'black.clear' }],
  ['approval', 'listadd_approvewatch', { near: 'white.clear', black: 'black.clear' }],
  ['overwrite', 'listadd_keep', { pass: 'white.clear', near: 'white.clear', black: 'black.clear' }],
];

for (const [handler, action, expected] of DECISIONS) {
  test(`${action} writes only the state of the list that proposed the name, before the request is deleted`, async (t) => {
    setupEnv(t);
    for (const [kind, write] of Object.entries(expected)) {
      const { calls, pending } = await click(t, handler, action, kind);
      assert.deepEqual(calls, [[write, 'Tenmau', 'still pending']], kind);
      assert.equal(pending.get(), null, `${kind}: the request is closed`);
    }
    const manual = await click(t, handler, action, 'manual');
    assert.deepEqual(manual.calls, [], 'a request a person sent has no proposal state');
  });
}

test('Add to history clears the schedule before the request is deleted, also when the entry is gone by then', async (t) => {
  setupEnv(t);
  const lists = { pass: ['white.clear', Whitelist], black: ['black.clear', Blacklist] };
  const noRoster = { buildRosterCharactersFn: async () => ({ hasValidRoster: false }) };
  for (const [kind, [write, Model]] of Object.entries(lists)) {
    await Model.deleteMany({});
    const entry = await Model.create({ name: 'Tenmau', nameKey: 'tenmau', reason: 'old note', scope: 'global' });
    // The first look finds the entry; a second look reads what is really stored.
    t.mock.method(Model, 'findById', () => Object.assign(Promise.resolve(entry), {
      lean: () => Model.findOne({ _id: entry._id }).lean(),
    }));

    const saved = await click(t, 'overwrite', 'listadd_overwrite', kind, noRoster, { duplicateEntryId: String(entry._id) });
    assert.deepEqual(saved.calls, [[write, 'Tenmau', 'still pending']], `${kind}: note saved`);

    // Another officer removes the entry between the lookup and the note.
    await Model.deleteMany({});
    const gone = await click(t, 'overwrite', 'listadd_overwrite', kind, noRoster, { duplicateEntryId: String(entry._id) });
    assert.deepEqual(gone.calls, [[write, 'Tenmau', 'still pending']], `${kind}: entry gone`);
    assert.equal(gone.pending.get(), null);
  }
});

test('a state write that fails is logged and the decision still completes', async (t) => {
  setupEnv(t);
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  const broken = async () => { throw new Error('mongo is down'); };
  const cases = [
    ['approval', 'listadd_reject', { onAutoBlacklistRejected: broken }],
    ['approval', 'listadd_approve', { onAutoBlacklistCleared: broken }],
    ['overwrite', 'listadd_keep', { onAutoBlacklistCleared: broken }],
  ];
  for (const [handler, action, deps] of cases) {
    const { pending } = await click(t, handler, action, 'black', deps);
    assert.equal(pending.get(), null, action);
  }
  assert.equal(warnings.filter((line) => line.includes('mongo is down')).length, cases.length);
});

test('with the real store, a skip rests the name for 14 days on the blacklist and leaves the whitelist alone', async (t) => {
  setupEnv(t);
  const schedule = { raid: 'Kazeros Hard', tier: 'pass', sentCount: 1, firstSentAt: new Date(), nextSendAt: new Date(Date.now() + DAY_MS) };
  const seed = () => Promise.all([WhitelistSupAutoState, BlacklistSupAutoState].map(async (Model) => {
    await Model.deleteMany({});
    await Model.create({ nameKey: 'tenmau', name: 'Tenmau', unanswered: schedule });
  }));
  const read = () => Promise.all([WhitelistSupAutoState, BlacklistSupAutoState].map((Model) => Model.findOne({ nameKey: 'tenmau' }).lean()));

  await seed();
  mockPendingApprovalModel(t, PendingApproval, payloadOf('black'));
  const before = Date.now();
  await HANDLERS.approval({})(interactionFor('listadd_reject', 'black'));
  const [white, black] = await read();
  assert.ok(Math.abs(black.rejectedUntil.getTime() - before - 14 * DAY_MS) < 60_000);
  assert.equal(black.unanswered, undefined);
  assert.equal(white.rejectedUntil ?? null, null);
  assert.equal(white.unanswered.sentCount, 1);

  await seed();
  mockPendingApprovalModel(t, PendingApproval, payloadOf('black'));
  await HANDLERS.overwrite({})(interactionFor('listadd_keep', 'black'));
  const [whiteKept, blackKept] = await read();
  assert.equal(blackKept.unanswered, undefined);
  assert.equal(blackKept.rejectedUntil ?? null, null);
  assert.equal(whiteKept.unanswered.sentCount, 1);
});
