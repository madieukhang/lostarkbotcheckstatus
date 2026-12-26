import test from 'node:test';
import assert from 'node:assert/strict';
import Blacklist from '../bot/models/Blacklist.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import { createAddHandlers } from '../bot/handlers/list/add/index.js';
import { createListAddCommandHandler } from '../bot/handlers/list/add/command.js';
import { handleApprovedEditRequest } from '../bot/handlers/list/add/editApproval.js';
import { createListAddOverwriteButtonHandler } from '../bot/handlers/list/add/overwriteButton.js';
import GuildConfig from '../bot/models/GuildConfig.js';
import { quickAddFields, quickAddSubmit } from './helpers/quick-add-submit.js';
import { createApprovalServices } from '../bot/handlers/list/services/approvals.js';
import { buildBibleFetchOptions } from '../bot/services/roster/bibleFetch.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';
import { stubEnglishViewer } from './helpers/english-viewer.js';

// Class emoji are bootstrapped from the application at runtime, so in tests
// the class name stands in for the icon.
const CLASSED_NAME = 'Berserker **[Burgerxucxich](';

const PAYLOAD = {
  requestId: 'classed', action: 'add', name: 'Burgerxucxich', type: 'black', scope: 'global',
  raid: '', reason: 'Left after the first wipe.', guildId: 'origin-guild',
  requestedByUserId: 'requester', requestedByDisplayName: 'Rainfox', approverIds: ['approver'],
};

function snapshotModel(lean) {
  const calls = [];
  return {
    calls,
    findOne(filter) {
      calls.push(filter);
      return { collation() { return this; }, lean };
    },
  };
}

test('the approver DM always refreshes a saved snapshot and updates the stored cache', async () => {
  const now = Date.parse('2026-12-09T00:02:00Z');
  const recentSaved = {
    name: 'Burgerxucxich',
    classId: 'berserker',
    itemLevel: 1740,
    combatScore: '3500.00',
    world: 'Thaemine',
    updatedAt: new Date(now - 10 * 60 * 1000),
  };
  const refreshedRecord = {
    name: 'Burgerxucxich',
    classId: 'berserker',
    itemLevel: '1750',
    combatScore: '3604.39',
    world: 'Thaemine',
  };
  const sent = [];
  const saved = [];
  const RosterSnapshotModel = snapshotModel(async () => recentSaved);
  const rosterReads = [];
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel,
    buildRosterCharactersFn: async (name, options) => {
      rosterReads.push({ name, options });
      return { hasValidRoster: true, rosterCharacters: [refreshedRecord] };
    },
    upsertRosterSnapshotsFn: async (characters, rosterName) => { saved.push({ characters, rosterName }); },
  });

  const result = await services.sendListAddApprovalToApprovers({ id: 'origin-guild', name: 'Guild' }, PAYLOAD);

  assert.equal(result.success, true);
  assert.equal(rosterReads.length, 1, 'approval cards always refresh live even when a recent snapshot exists');
  assert.equal(saved.length, 1);
  assert.ok(sent[0].embeds[0].toJSON().description.includes(CLASSED_NAME));
  const fieldValues = sent[0].embeds[0].toJSON().fields.map((field) => field.value);
  assert.ok(fieldValues.includes('`1750.00`'), `expected refreshed ilvl 1750.00, got ${JSON.stringify(fieldValues)}`);
  assert.ok(fieldValues.includes('`3604.39 CP`'), `expected refreshed CP, got ${JSON.stringify(fieldValues)}`);
  assert.equal(result.snapshot.itemLevel, 1750);
});

test('every request of the roster read before an approval card shares one deadline', async () => {
  let readOptions;
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async () => ({ channelId: 'dm', id: 'msg' }) }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel: snapshotModel(async () => null),
    buildRosterCharactersFn: async (_name, options) => {
      readOptions = options;
      return { hasValidRoster: false, rosterCharacters: [] };
    },
  });
  await services.sendListAddApprovalToApprovers({ id: 'origin-guild', name: 'Guild' }, PAYLOAD);

  // A hidden roster is read as roster page, profile data, profile page and name search in turn.
  const signals = Array.from({ length: 4 }, () => buildBibleFetchOptions(readOptions).signal);
  assert.ok(signals[0] instanceof AbortSignal);
  assert.equal(new Set(signals).size, 1, 'a later request must not restart the budget');
});

test('the approver DM still goes out when the snapshot read and the roster read both fail', async () => {
  const sent = [];
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel: snapshotModel(async () => { throw new Error('db down'); }),
    buildRosterCharactersFn: async () => { throw new Error('bible down'); },
  });

  const result = await services.sendListAddApprovalToApprovers({ id: 'origin-guild', name: 'Guild' }, PAYLOAD);

  assert.equal(result.success, true);
  assert.ok(sent[0].embeds[0].toJSON().description.includes('**[Burgerxucxich]('));
  assert.ok(!sent[0].embeds[0].toJSON().description.includes(CLASSED_NAME));
});

test('a name never looked up gets its class from one roster read at submit, saved for later cards', async () => {
  const sent = [];
  const rosterReads = [];
  const saved = [];
  const roster = {
    hasValidRoster: true,
    rosterCharacters: [
      { name: 'Altbard', classId: 'bard', itemLevel: 1700 },
      { name: 'Burgerxucxich', classId: 'berserker', itemLevel: 1720 },
    ],
  };
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel: snapshotModel(async () => null),
    buildRosterCharactersFn: async (name, options) => { rosterReads.push({ name, options }); return roster; },
    upsertRosterSnapshotsFn: async (characters, rosterName) => { saved.push({ characters, rosterName }); },
  });

  const result = await services.sendListAddApprovalToApprovers({ id: 'origin-guild', name: 'Guild' }, { ...PAYLOAD, name: 'burgerxucxich' });

  assert.equal(result.success, true);
  assert.equal(rosterReads.length, 1);
  assert.ok(rosterReads[0].options.signal instanceof AbortSignal, 'the submit read is bounded');
  assert.deepEqual(saved, [{ characters: roster.rosterCharacters, rosterName: 'burgerxucxich' }]);
  assert.ok(sent[0].embeds[0].toJSON().description.includes('Berserker **['), sent[0].embeds[0].toJSON().description);
  assert.equal(result.snapshot.classId, 'berserker');
});

test('a requested name with stray spaces or decomposed accents still finds its roster record', async () => {
  const sent = [];
  const roster = {
    hasValidRoster: true,
    rosterCharacters: [{ name: 'Élise', classId: 'bard', itemLevel: 1700 }],
  };
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel: snapshotModel(async () => null),
    buildRosterCharactersFn: async () => roster,
    upsertRosterSnapshotsFn: async () => {},
  });

  const result = await services.sendListAddApprovalToApprovers(
    { id: 'origin-guild', name: 'Guild' },
    { ...PAYLOAD, name: 'Élise ' },
  );

  assert.equal(result.snapshot?.classId, 'bard');
  assert.ok(sent[0].embeds[0].toJSON().description.includes('Bard **['), sent[0].embeds[0].toJSON().description);
});

test('a thin saved snapshot missing CP and server refreshes from the roster before sending the approval DM', async () => {
  const now = Date.parse('2026-12-09T00:02:00Z');
  const sent = [];
  const saved = [];
  const rosterReads = [];
  const RosterSnapshotModel = snapshotModel(async () => ({
    name: 'Aürélià',
    classId: 'valkyrie',
    itemLevel: 1716.67,
    combatScore: '',
    world: '',
    updatedAt: new Date(now - 5 * 60 * 1000),
  }));
  const roster = {
    hasValidRoster: true,
    rosterCharacters: [
      { name: 'Aürélià', classId: 'valkyrie', itemLevel: '1750', combatScore: '≈3604.39', world: 'Thaemine' },
    ],
  };
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'vi',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel,
    buildRosterCharactersFn: async (name, options) => { rosterReads.push({ name, options }); return roster; },
    upsertRosterSnapshotsFn: async (characters, rosterName) => { saved.push({ characters, rosterName }); },
  });

  const result = await services.sendListAddApprovalToApprovers(
    { id: 'origin-guild', name: 'Guild' },
    { ...PAYLOAD, name: 'Aürélià', type: 'white', raid: 'Kazeros Hard' },
  );

  assert.equal(result.success, true);
  assert.equal(rosterReads.length, 1);
  assert.equal(saved.length, 1);
  const fieldValues = sent[0].embeds[0].toJSON().fields.map((field) => field.value);
  assert.ok(fieldValues.includes('`1750.00`'), `expected refreshed ilvl 1750.00, got ${JSON.stringify(fieldValues)}`);
  assert.ok(fieldValues.includes('`≈3604.39 CP`'), `expected CP field, got ${JSON.stringify(fieldValues)}`);
  assert.ok(fieldValues.includes('`Thaemine`'), `expected Server field, got ${JSON.stringify(fieldValues)}`);
});

test('a stale complete snapshot older than 24h refreshes from the roster before sending the approval DM', async () => {
  const now = Date.parse('2026-12-09T00:02:00Z');
  const sent = [];
  const rosterReads = [];
  const RosterSnapshotModel = snapshotModel(async () => ({
    name: 'Aürélià',
    classId: 'valkyrie',
    itemLevel: 1716.67,
    combatScore: '≈3100.00',
    world: 'Thaemine',
    updatedAt: new Date(now - 25 * 60 * 60 * 1000),
  }));
  const roster = {
    hasValidRoster: true,
    rosterCharacters: [
      { name: 'Aürélià', classId: 'valkyrie', itemLevel: '1750', combatScore: '≈3604.39', world: 'Thaemine' },
    ],
  };
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'vi',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel,
    buildRosterCharactersFn: async (name) => { rosterReads.push(name); return roster; },
    upsertRosterSnapshotsFn: async () => {},
  });

  const result = await services.sendListAddApprovalToApprovers(
    { id: 'origin-guild', name: 'Guild' },
    { ...PAYLOAD, name: 'Aürélià', type: 'white', raid: 'Kazeros Hard' },
  );

  assert.equal(result.success, true);
  assert.equal(rosterReads.length, 1);
  const fieldValues = sent[0].embeds[0].toJSON().fields.map((field) => field.value);
  assert.ok(fieldValues.includes('`1750.00`'), `expected refreshed ilvl 1750.00, got ${JSON.stringify(fieldValues)}`);
  assert.ok(fieldValues.includes('`≈3604.39 CP`'), `expected refreshed CP, got ${JSON.stringify(fieldValues)}`);
});

test('when refreshing a stale or thin snapshot fails, the approval DM falls back to the saved snapshot', async () => {
  const now = Date.parse('2026-12-09T00:02:00Z');
  const sent = [];
  let rosterReads = 0;
  const staleSaved = {
    name: 'Aürélià',
    classId: 'valkyrie',
    itemLevel: 1716.67,
    combatScore: '',
    world: '',
    updatedAt: new Date(now - 25 * 60 * 60 * 1000),
  };
  const services = createApprovalServices({
    client: { users: { fetch: async (id) => ({ id, send: async (message) => { sent.push(message); return { channelId: 'dm', id: 'msg' }; } }) } },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['approver'],
    RosterSnapshotModel: snapshotModel(async () => staleSaved),
    buildRosterCharactersFn: async () => { rosterReads += 1; throw new Error('timeout'); },
  });

  const result = await services.sendListAddApprovalToApprovers(
    { id: 'origin-guild', name: 'Guild' },
    { ...PAYLOAD, name: 'Aürélià', type: 'white', raid: 'Kazeros Hard' },
  );

  assert.equal(result.success, true);
  assert.equal(rosterReads, 1);
  assert.deepEqual(result.snapshot, staleSaved);
  assert.ok(sent[0].embeds[0].toJSON().description.includes('Valkyrie **['), sent[0].embeds[0].toJSON().description);
});

function recordLookups() {
  const lookups = [];
  return {
    lookups,
    findRosterSnapshot: async (name) => {
      lookups.push(name);
      return { name, classId: 'berserker' };
    },
  };
}

async function decide(t, customId) {
  stubEnglishViewer(t);
  mockPendingApprovalModel(t, PendingApproval, PAYLOAD);

  const { lookups, findRosterSnapshot } = recordLookups();
  const handlers = createAddHandlers({
    client: {},
    services: {
      executeListAddToDatabase: async () => ({ ok: true }),
      syncApproverDmMessages: async () => {},
      notifyRequesterAboutDecision: async () => {},
      broadcastListChange: async () => {},
      findRosterSnapshot,
    },
  });
  const handler = customId.startsWith('listadd_keep')
    ? handlers.handleListAddOverwriteButton
    : handlers.handleListAddApprovalButton;
  const edits = [];
  await handler({
    customId, user: { id: 'approver', tag: 'aurel' }, message: { id: 'dm' },
    client: { guilds: { cache: new Map([['origin-guild', { name: 'Thaemine Nightwatch' }]]) } },
    deferUpdate: async () => {}, editReply: async (payload) => { edits.push(payload); },
    reply: async () => {}, followUp: async () => {},
  });
  return { lookups, embed: edits.at(-1).embeds[0].toJSON() };
}

for (const [customId, outcome] of [
  ['listadd_approve:classed', 'Approved'],
  ['listadd_reject:classed', 'Rejected'],
  ['listadd_keep:classed', 'Kept existing'],
]) {
  test(`the decided approver card keeps the class icon when ${outcome.toLowerCase()}`, async (t) => {
    const { lookups, embed } = await decide(t, customId);

    assert.match(embed.title, new RegExp(`· ${outcome}$`, 'i'));
    assert.deepEqual(lookups, ['Burgerxucxich']);
    assert.ok(embed.description.includes(CLASSED_NAME), embed.description);
  });
}

test('an approved edit keeps the class icon on the decided card', async (t) => {
  const entry = { _id: 'a'.repeat(24), name: 'Burgerxucxich', reason: 'Old', scope: 'global', allCharacters: [] };
  t.mock.method(Blacklist, 'findById', async () => entry);
  t.mock.method(Blacklist, 'updateOne', async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1 }));
  t.mock.method(Blacklist, 'exists', async () => null);
  const { lookups, findRosterSnapshot } = recordLookups();
  const replies = [];

  await handleApprovedEditRequest({
    payload: { ...PAYLOAD, action: 'edit', existingEntryId: entry._id, currentType: 'black', reason: 'New' },
    lang: 'en',
    interaction: {
      deferred: true, user: { id: 'approver', tag: 'aurel' }, message: { id: 'dm' },
      client: { guilds: { cache: new Map() } }, editReply: async (reply) => { replies.push(reply); },
    },
    completeApproval: async () => {},
    beforeWrite: async () => {},
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    findRosterSnapshot,
  });

  const embed = replies.at(-1).embeds[0].toJSON();
  assert.match(embed.title, /· Approved$/);
  assert.deepEqual(lookups, ['Burgerxucxich']);
  assert.ok(embed.description.includes(CLASSED_NAME), embed.description);
});

test('a report added to history keeps the class icon on the decided card', async (t) => {
  stubEnglishViewer(t);
  mockPendingApprovalModel(t, PendingApproval, { ...PAYLOAD, duplicateEntryId: 'original' });
  const original = { _id: 'original', name: 'Burgerxucxich', reason: 'Old', allCharacters: [], scope: 'global' };
  t.mock.method(Blacklist, 'findById', () => Object.assign(Promise.resolve(original), { lean: async () => original }));
  t.mock.method(Blacklist, 'findOneAndUpdate', () => ({ lean: async () => ({ ...original, reason: PAYLOAD.reason }) }));
  t.mock.method(TrustedUser, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  const { lookups, findRosterSnapshot } = recordLookups();
  const edits = [];

  await createListAddOverwriteButtonHandler({
    buildRosterCharactersFn: async () => ({ hasValidRoster: true, allCharacters: ['Burgerxucxich'] }),
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => {},
    notifyRequesterAboutDecision: async () => {},
    findRosterSnapshot,
  })({
    customId: 'listadd_overwrite:classed', user: { id: 'approver', tag: 'aurel' }, message: { id: 'dm' },
    client: { guilds: { cache: new Map() } },
    deferUpdate: async () => {}, editReply: async (value) => { edits.push(value); },
  });

  const final = edits.at(-1);
  assert.equal(final.components[0].toJSON().components[0].label, 'Added to History');
  assert.deepEqual(lookups, ['Burgerxucxich']);
  assert.ok(final.embeds[0].toJSON().description.includes(CLASSED_NAME));
});

const QUEUED_REQUESTER_HERO = 'I sent Berserker **[Mokoko](';

function deliveredWithSnapshot() {
  return async () => ({
    success: true, deliveredApproverIds: ['senior'], deliveredDmMessages: [],
    snapshot: { name: 'Mokoko', classId: 'berserker' },
  });
}

test("a member's /la-list add shows the class on their sent-for-approval card", async (t) => {
  stubEnglishViewer(t);
  t.mock.method(PendingApproval, 'create', async (doc) => doc);
  t.mock.method(PendingApproval, 'updateOne', async () => ({}));
  const replies = [];
  const handleListAddCommand = createListAddCommandHandler({
    client: {},
    sendListAddApprovalToApprovers: deliveredWithSnapshot(),
    executeListAddToDatabase: async () => assert.fail('a member add waits for an approver'),
  });

  await handleListAddCommand({
    user: { id: 'member-1', username: 'Member', tag: 'Member#0001' },
    guild: { id: 'guild', name: 'Guild' },
    channelId: 'channel',
    options: {
      getString: (key) => ({ type: 'black', name: 'Mokoko', reason: 'Left mid-raid', raid: 'Serca Hard', scope: 'global' })[key] ?? null,
      getAttachment: () => null,
    },
    deferReply: async () => {},
    fetchReply: async () => ({ id: 'reply-1' }),
    editReply: async (payload) => { replies.push(payload); },
  });

  const embed = replies.at(-1).embeds[0].toJSON();
  assert.ok(embed.description.startsWith(QUEUED_REQUESTER_HERO), embed.description);
});

test("a member's quick add shows the class on their sent-for-approval card", async (t) => {
  stubEnglishViewer(t);
  t.mock.method(PendingApproval, 'create', async (doc) => doc);
  const replies = [];
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  const handleQuickAddFormSubmit = quickAddSubmit({
    sendListAddApprovalToApprovers: deliveredWithSnapshot(),
    executeListAddToDatabase: async () => assert.fail('a member add waits for an approver'),
  });

  await handleQuickAddFormSubmit({
    fields: quickAddFields({ type: 'black', name: 'Mokoko', reason: 'Left mid-raid' }),
    user: { id: 'requester-1', tag: 'requester#0001', username: 'requester' },
    guild: { id: 'quick-guild', name: 'Guild' },
    deferReply: async () => {},
    editReply: async (payload) => { replies.push(payload); },
  });

  const embed = replies.at(-1).embeds[0].toJSON();
  assert.ok(embed.description.startsWith(QUEUED_REQUESTER_HERO), embed.description);
});
