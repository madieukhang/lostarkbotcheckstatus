import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';
process.env.SENIOR_APPROVER_IDS = 'senior-1';
process.env.OFFICER_APPROVER_IDS = 'officer-1';

const { default: mongoose } = await import('mongoose');
const { default: Blacklist } = await import('../bot/models/Blacklist.js');
const { default: Whitelist } = await import('../bot/models/Whitelist.js');
const { default: Watchlist } = await import('../bot/models/Watchlist.js');
const { default: UserPreference } = await import('../bot/models/UserPreference.js');
const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
const { createRemoveHandlers } = await import('../bot/handlers/list/remove/index.js');
const { MessageFlags } = await import('discord.js');

function createRemoveInteraction({
  userId = 'user-1',
  name = 'Mainchar',
  pickCustomId = null,
  awaitMessageComponent = null,
} = {}) {
  const replies = [];
  const updates = [];
  const reply = {
    awaitMessageComponent: awaitMessageComponent ?? (async () => ({
      customId: pickCustomId,
      user: { id: userId },
      deferUpdate: async () => {},
      editReply: async (payload) => { updates.push(payload); },
    })),
  };
  return {
    replies,
    updates,
    interaction: {
      user: { id: userId, username: 'User', tag: 'User', globalName: 'User' },
      guild: { id: 'guild-1' },
      channelId: 'channel-1',
      options: { getString: (key) => (key === 'name' ? name : null) },
      deferReply: async () => {},
      // editReply resolves to the reply message, which the picker listens on.
      editReply: async (payload) => {
        replies.push(payload);
        return reply;
      },
    },
  };
}

function mockListModels(t, { blackEntries = [], whiteEntry = null, watchEntry = null, snapshots = [] } = {}) {
  // The handler connects for real; without a listener on 127.0.0.1 every
  // test would burn the 30s server-selection timeout before failing.
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(Blacklist, 'find', () => ({
    collation: () => ({ lean: async () => blackEntries }),
  }));
  const nullQuery = () => ({ collation() { return this; }, lean: async () => null });
  t.mock.method(Whitelist, 'findOne', whiteEntry ? () => ({
    collation() { return this; }, lean: async () => whiteEntry,
  }) : nullQuery);
  t.mock.method(Watchlist, 'findOne', watchEntry ? () => ({
    collation() { return this; }, lean: async () => watchEntry,
  }) : nullQuery);
  t.mock.method(RosterSnapshot, 'find', () => ({
    collation() { return this; },
    lean: async () => snapshots,
  }));
}

function trackRemovals(t) {
  const deletes = [];
  const broadcasts = [];
  t.mock.method(Blacklist, 'deleteOne', async (filter) => {
    deletes.push(filter);
    return { deletedCount: 1 };
  });
  const handlers = createRemoveHandlers({
    services: {
      broadcastListChange: (...args) => {
        broadcasts.push(args);
        return Promise.resolve();
      },
    },
  });
  return { deletes, broadcasts, handlers };
}

test('remove picker offers both server and global entries under one name', async (t) => {
  const serverEntry = {
    _id: 'b'.repeat(24), name: 'Mainchar', reason: 'Server report',
    scope: 'server', guildId: 'guild-1', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };
  const globalEntry = {
    _id: 'c'.repeat(24), name: 'Mainchar', reason: 'Global report',
    scope: 'global', addedByUserId: 'owner-b', addedByTag: 'OwnerB',
  };
  mockListModels(t, { blackEntries: [serverEntry, globalEntry] });
  const { deletes, handlers } = trackRemovals(t);

  // owner-b owns only the global entry · the server entry shadows it, so the
  // picker must still make the global entry reachable (button index 1).
  const { replies, updates, interaction } = createRemoveInteraction({
    userId: 'owner-b',
    pickCustomId: 'remove_1',
  });
  await handlers.handleListRemoveCommand(interaction);

  const picker = replies[0];
  const description = picker.embeds[0].toJSON().description;
  assert.match(description, /Server report/);
  assert.match(description, /Global report/);
  const buttons = picker.components.flatMap((row) => row.components);
  assert.deepEqual(
    buttons.map((button) => button.data.custom_id),
    ['remove_0', 'remove_1', 'remove_all'],
  );
  // Red marks the one button that takes everything; the others show their list.
  assert.deepEqual(buttons.map((button) => button.data.style), [ButtonStyle.Secondary, ButtonStyle.Secondary, ButtonStyle.Danger]);
  assert.deepEqual(buttons.slice(0, 2).map((button) => button.data.emoji.name), ['⛔', '⛔']);
  assert.deepEqual(deletes, [{ _id: globalEntry._id }]);
  assert.equal(updates.length, 1);
});

test('legacy entries without an owner stay blocked for regular users', async (t) => {
  const legacyEntry = {
    _id: 'd'.repeat(24), name: 'Mainchar', reason: 'Ancient report', scope: 'global',
  };
  mockListModels(t, { blackEntries: [legacyEntry] });
  const { deletes, handlers } = trackRemovals(t);

  const { replies, interaction } = createRemoveInteraction({ userId: 'stranger-1' });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(deletes, []);
  assert.equal(replies.length, 1);
  const card = replies[0].embeds[0].toJSON();
  assert.match(card.title, /Mainchar/);
});

test('legacy entries without an owner are removable by officers', async (t) => {
  const legacyEntry = {
    _id: 'd'.repeat(24), name: 'Mainchar', reason: 'Ancient report', scope: 'global',
  };
  mockListModels(t, { blackEntries: [legacyEntry] });
  const { deletes, handlers } = trackRemovals(t);

  const { replies, interaction } = createRemoveInteraction({ userId: 'officer-1' });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(deletes, [{ _id: legacyEntry._id }]);
  assert.equal(replies.length, 1);
});

test('a single owned entry still removes directly without a picker', async (t) => {
  const serverEntry = {
    _id: 'e'.repeat(24), name: 'Mainchar', reason: 'Solo report',
    scope: 'server', guildId: 'guild-1', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };
  mockListModels(t, { blackEntries: [serverEntry] });
  const { deletes, handlers } = trackRemovals(t);

  const { replies, interaction } = createRemoveInteraction({ userId: 'owner-a' });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(deletes, [{ _id: serverEntry._id }]);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].components, undefined);
});

test('a picker left unanswered expires quietly and drops its buttons', async (t) => {
  const { DiscordjsError, DiscordjsErrorCodes } = await import('discord.js');
  const serverEntry = {
    _id: 'b'.repeat(24), name: 'Mainchar', reason: 'Server report',
    scope: 'server', guildId: 'guild-1', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };
  const globalEntry = {
    _id: 'c'.repeat(24), name: 'Mainchar', reason: 'Global report',
    scope: 'global', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };
  mockListModels(t, { blackEntries: [serverEntry, globalEntry] });
  const { deletes, handlers } = trackRemovals(t);

  const { replies, interaction } = createRemoveInteraction({
    userId: 'owner-a',
    awaitMessageComponent: async () => {
      throw new DiscordjsError(DiscordjsErrorCodes.InteractionCollectorError, 'time');
    },
  });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(deletes, []);
  assert.equal(replies.length, 2);
  const notice = replies[1];
  assert.match(notice.embeds[0].toJSON().title, /expired/i);
  assert.equal(notice.embeds[0].toJSON().fields, undefined, 'no raw error field');
  assert.deepEqual(notice.components, []);
});

test('senior approvers can remove entries added by another member across all lists', async (t) => {
  const blackEntry = {
    _id: 'f'.repeat(24), name: 'Daivuong', reason: 'Bad run',
    scope: 'global', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };
  const whiteEntry = {
    _id: '1'.repeat(24), name: 'Daivuong', reason: 'Good sup',
    scope: 'global', addedByUserId: 'owner-b', addedByTag: 'OwnerB',
  };
  const watchEntry = {
    _id: '2'.repeat(24), name: 'Daivuong', reason: 'Watch closely',
    scope: 'global', addedByUserId: 'owner-c', addedByTag: 'OwnerC',
  };
  mockListModels(t, { blackEntries: [blackEntry], whiteEntry, watchEntry });

  const deletes = [];
  const broadcasts = [];
  for (const [listType, model] of [['black', Blacklist], ['white', Whitelist], ['watch', Watchlist]]) {
    t.mock.method(model, 'deleteOne', async (filter) => {
      deletes.push({ listType, id: filter._id });
      return { deletedCount: 1 };
    });
  }
  const handlers = createRemoveHandlers({
    services: {
      broadcastListChange: (...args) => {
        broadcasts.push(args);
        return Promise.resolve();
      },
    },
  });

  const { updates, interaction } = createRemoveInteraction({
    userId: 'senior-1',
    name: 'Daivuong',
    pickCustomId: 'remove_all',
  });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(deletes, [
    { listType: 'black', id: blackEntry._id },
    { listType: 'white', id: whiteEntry._id },
    { listType: 'watch', id: watchEntry._id },
  ]);
  assert.equal(broadcasts.length, 3);
  assert.equal(updates.length, 1);
  assert.doesNotMatch(updates[0].embeds[0].toJSON().title, /blocked/i);
});

test('non-senior officers and regular members still cannot remove another member owned entry', async (t) => {
  const ownedEntry = {
    _id: '3'.repeat(24), name: 'Daivuong', reason: 'Other member report',
    scope: 'global', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  };

  for (const callerId of ['officer-1', 'stranger-1']) {
    mockListModels(t, { blackEntries: [ownedEntry] });
    const { deletes, broadcasts, handlers } = trackRemovals(t);
    const { replies, interaction } = createRemoveInteraction({
      userId: callerId,
      name: 'Daivuong',
    });
    await handlers.handleListRemoveCommand(interaction);

    assert.deepEqual(deletes, [], `${callerId} must not delete another user's entry`);
    assert.equal(broadcasts.length, 0);
    assert.equal(replies.length, 1);
    const card = replies[0].embeds[0].toJSON();
    assert.match(card.title, /Removal blocked/i, callerId);
    assert.match(card.description, /Senior approver/i, `${callerId}: blocked copy should name Senior approver`);
    assert.doesNotMatch(JSON.stringify(card), /OwnerA|owner-a/, `${callerId}: must not leak reporter`);
  }
});

const ownedPair = () => [
  {
    _id: 'b'.repeat(24), name: 'Mainchar', reason: 'Server report',
    scope: 'server', guildId: 'guild-1', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  },
  {
    _id: 'c'.repeat(24), name: 'Altmain', allCharacters: ['Mainchar'], reason: 'Global report',
    scope: 'global', addedByUserId: 'owner-a', addedByTag: 'OwnerA',
  },
];

function ownerClick(customId, log = []) {
  const edits = [];
  return {
    edits,
    click: {
      customId,
      user: { id: 'owner-a' },
      deferUpdate: async () => { log.push('ack'); },
      editReply: async (payload) => { edits.push(payload); },
    },
  };
}

test('another member clicking the picker gets a private refusal while the owner keeps the pick', async (t) => {
  const [serverEntry] = ownedPair();
  mockListModels(t, { blackEntries: ownedPair() });
  const { deletes, handlers } = trackRemovals(t);
  const refusals = [];
  const stranger = { user: { id: 'stranger-9' }, reply: async (payload) => { refusals.push(payload); } };
  const owner = ownerClick('remove_0');
  let verdicts = [];
  const { interaction } = createRemoveInteraction({
    userId: 'owner-a',
    awaitMessageComponent: async ({ filter }) => {
      verdicts = [await filter(stranger), await filter(owner.click)];
      return owner.click;
    },
  });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(verdicts, [false, true]);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].flags, MessageFlags.Ephemeral);
  assert.equal(refusals[0].embeds[0].toJSON().title, '🔒  This is not your session');
  assert.deepEqual(deletes, [{ _id: serverEntry._id }]);
  assert.equal(owner.edits.length, 1);
});

test('the picked button is acknowledged before the entry is deleted', async (t) => {
  mockListModels(t, { blackEntries: ownedPair() });
  const log = [];
  t.mock.method(Blacklist, 'deleteOne', async () => { log.push('delete'); return { deletedCount: 1 }; });
  const handlers = createRemoveHandlers({ services: { broadcastListChange: () => Promise.resolve() } });
  const owner = ownerClick('remove_1', log);
  const { interaction } = createRemoveInteraction({
    userId: 'owner-a',
    awaitMessageComponent: async () => owner.click,
  });
  await handlers.handleListRemoveCommand(interaction);

  assert.deepEqual(log, ['ack', 'delete']);
});

test('the result card shows the server of the entry that was picked, not the first one', async (t) => {
  mockListModels(t, {
    blackEntries: ownedPair(),
    snapshots: [{ name: 'Mainchar', world: 'Brelshaza' }, { name: 'Altmain', world: 'Thaemine' }],
  });
  const { handlers } = trackRemovals(t);
  const owner = ownerClick('remove_1');
  const { interaction } = createRemoveInteraction({
    userId: 'owner-a',
    awaitMessageComponent: async () => owner.click,
  });
  await handlers.handleListRemoveCommand(interaction);

  const values = owner.edits[0].embeds[0].toJSON().fields.map((field) => field.value);
  assert.ok(values.includes('`Thaemine`'), values.join(' | '));
  assert.ok(!values.includes('`Brelshaza`'), values.join(' | '));
});
