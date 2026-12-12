import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Blacklist from '../bot/models/Blacklist.js';
import Whitelist from '../bot/models/Whitelist.js';
import Watchlist from '../bot/models/Watchlist.js';
import GuildConfig from '../bot/models/GuildConfig.js';
import UserPreference from '../bot/models/UserPreference.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { invalidateGuildConfig } from '../bot/utils/scope.js';
import { createListEditCommandHandler } from '../bot/handlers/list/edit/command.js';
import { handleApprovedEditRequest, buildApprovalMoveData } from '../bot/handlers/list/add/editApproval.js';
import { buildListAddApprovalEmbed } from '../bot/handlers/list/helpers.js';

for (const { delivered, cardFails } of [{ delivered: true }, { delivered: false }, { delivered: true, cardFails: true }]) {
  test(`server-to-global owner edit waits for approval (delivery=${delivered}${cardFails ? ', sent card edit fails' : ''})`, async t => {
    clearUserLanguageCache();
    invalidateGuildConfig('scope-guild');
    t.mock.method(mongoose, 'connect', async () => mongoose);
    t.after(async () => {
      clearUserLanguageCache();
      invalidateGuildConfig('scope-guild');
      await disconnectDB();
    });
    const entry = {
      _id: 'a'.repeat(24), name: 'Mainchar', reason: 'Server report',
      scope: 'server', guildId: 'scope-guild', addedByUserId: 'entry-owner',
      allCharacters: ['Existingalt'],
    };
    const nullQuery = () => ({ collation() { return this; }, lean: async () => null, then: resolve => resolve(null) });
    t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
    t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'server' }) }));
    t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => [entry] }));
    t.mock.method(Blacklist, 'findOne', nullQuery);
    t.mock.method(Whitelist, 'findOne', nullQuery);
    t.mock.method(Watchlist, 'findOne', nullQuery);
    t.mock.method(TrustedUser, 'findOne', nullQuery);
    t.mock.method(Blacklist, 'updateOne', () => assert.fail('Pending edit must not update the entry'));
    const saved = [];
    t.mock.method(PendingApproval, 'create', async payload => { saved.push(payload); });
    let requested;
    let requestedOptions;
    const replies = [];
    const handler = createListEditCommandHandler({
      client: {},
      broadcastListChange: () => assert.fail('Pending edit must not broadcast'),
      sendListAddApprovalToApprovers: async (_guild, payload, options) => {
        requested = payload;
        requestedOptions = options;
        return { success: delivered, deliveredApproverIds: ['officer'], deliveredDmMessages: [] };
      },
    });
    await handler({
      user: { id: 'entry-owner', username: 'Owner', tag: 'Owner' },
      guild: { id: 'scope-guild' }, channelId: 'channel',
      options: {
        getString: key => ({ name: 'Mainchar', scope: 'global', additional_names: 'Newalt' })[key] || null,
        getAttachment: () => null,
      },
      deferReply: async () => {},
      editReply: async payload => {
        if (cardFails) throw new Error('Unknown Webhook');
        replies.push(payload);
      },
    });
    assert.equal(requested.scope, 'global');
    assert.equal(requested.action, 'edit');
    assert.equal(requested.existingEntryId, entry._id);
    assert.deepEqual(requested.additionalNames, ['Newalt']);
    // Each approver DM picks its own language, so no title comes pre-translated.
    assert.equal(requestedOptions?.title, undefined);
    const card = buildListAddApprovalEmbed({ name: 'Guild' }, requested).toJSON();
    assert.ok(card.fields.some(field => field.value.includes('Newalt')));
    assert.equal(entry.scope, 'server');
    assert.deepEqual(entry.allCharacters, ['Existingalt']);
    assert.equal(saved.length, delivered ? 1 : 0);
    if (delivered) {
      const persisted = new PendingApproval(saved[0]);
      assert.deepEqual([...persisted.additionalNames], ['Newalt']);
      assert.deepEqual(saved[0].approverIds, ['officer']);
    }
    assert.equal(replies.length, cardFails ? 0 : 1);
  });
}

test('approval promotes scope and appends requested alts without replacing newer stored alts', async t => {
  const entry = {
    _id: 'a'.repeat(24), name: 'Mainchar', reason: 'Server report',
    scope: 'server', guildId: 'scope-guild',
    allCharacters: ['Existingalt', 'Concurrentalt'],
  };
  const payload = {
    requestId: 'request', existingEntryId: entry._id, action: 'edit',
    currentType: 'black', type: 'black', scope: 'global', guildId: 'scope-guild',
    additionalNames: ['Newalt'],
  };
  const events = [];
  t.mock.method(Blacklist, 'findById', async () => entry);
  t.mock.method(TrustedUser, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(Blacklist, 'updateOne', async (_filter, update) => {
    events.push('write');
    assert.deepEqual(update, {
      $set: { scope: 'global', guildId: '' },
      $addToSet: { allCharacters: { $each: ['Newalt'] } },
    });
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  await handleApprovedEditRequest({
    interaction: {
      user: { id: 'officer', tag: 'Officer' }, message: { id: 'dm' },
      client: { guilds: { cache: new Map() } },
      editReply: async () => { events.push('reply'); },
    },
    payload, requestId: 'request',
    completeApproval: async () => { events.push('close'); },
    beforeWrite: async () => {},
    syncApproverDmMessages: async () => {},
    broadcastListChange: async (_action, result, _meta, options) => {
      assert.equal(result.scope, 'global');
      assert.equal(options.onlyOwner, false);
      assert.deepEqual(result.allCharacters, ['Existingalt', 'Concurrentalt', 'Newalt']);
    },
    notifyRequesterAboutDecision: async () => { events.push('notify'); },
  });
  assert.deepEqual(events, ['write', 'close', 'reply', 'notify']);
  assert.deepEqual(buildApprovalMoveData(payload, entry).allCharacters, ['Existingalt', 'Concurrentalt', 'Newalt']);
});

for (const matchedCount of [0, 1]) {
  test(`approved edit reports success only for a matched entry (matched=${matchedCount})`, async t => {
    const entry = { _id: 'a'.repeat(24), name: 'Alpha', reason: 'Old', scope: 'global', allCharacters: [] };
    t.mock.method(Blacklist, 'findById', async () => entry);
    t.mock.method(Blacklist, 'updateOne', async () => ({ acknowledged: true, matchedCount, modifiedCount: 0 }));
    t.mock.method(Blacklist, 'exists', async () => null);
    const replies = [], broadcasts = [], notices = [];
    let completed = 0;
    await handleApprovedEditRequest({
      payload: { existingEntryId: entry._id, name: entry.name, type: 'black', currentType: 'black', reason: 'New' },
      requestId: 'request', lang: 'en',
      interaction: {
        deferred: true, user: { id: 'officer', username: 'Officer' }, message: { id: 'dm' },
        client: { guilds: { cache: new Map() } }, editReply: async reply => replies.push(reply),
      },
      completeApproval: async () => { completed++; },
      beforeWrite: async () => {},
      syncApproverDmMessages: async () => {},
      broadcastListChange: async (...args) => broadcasts.push(args),
      notifyRequesterAboutDecision: async (_payload, notice) => notices.push(notice),
    });
    assert.equal(completed, 1);
    assert.equal(broadcasts.length, matchedCount);
    assert.equal(notices.length, matchedCount);
    if (matchedCount) assert.equal(notices[0].ok, true);
    assert.match(replies[0].embeds[0].toJSON().title, matchedCount ? /Approved/ : /original entry is gone/);
    if (!matchedCount) assert.match(JSON.stringify(replies[0].components), /Failed/);
  });
}

test('a member approver editing someone else\'s global entry waits for approval', async t => {
  clearUserLanguageCache();
  invalidateGuildConfig('scope-guild');
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(async () => {
    clearUserLanguageCache();
    invalidateGuildConfig('scope-guild');
    await disconnectDB();
  });
  const { default: config } = await import('../bot/config.js');
  config.memberApproverIds.push('member-approver');
  t.after(() => { config.memberApproverIds.splice(config.memberApproverIds.indexOf('member-approver'), 1); });
  const entry = {
    _id: 'b'.repeat(24), name: 'Mainchar', reason: 'Senior report',
    scope: 'global', addedByUserId: 'senior-1', allCharacters: [],
  };
  const nullQuery = () => ({ collation() { return this; }, lean: async () => null, then: resolve => resolve(null) });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => [entry] }));
  for (const Model of [Blacklist, Whitelist, Watchlist, TrustedUser]) t.mock.method(Model, 'findOne', nullQuery);
  t.mock.method(Blacklist, 'updateOne', () => assert.fail('A member approver must not edit another reporter\'s entry directly'));
  t.mock.method(PendingApproval, 'create', async () => {});
  let requested = null;
  const handler = createListEditCommandHandler({
    client: {},
    broadcastListChange: () => assert.fail('A pending edit must not broadcast'),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      requested = payload;
      return { success: true, deliveredApproverIds: ['officer'], deliveredDmMessages: [] };
    },
  });
  await handler({
    user: { id: 'member-approver', username: 'M', tag: 'M' },
    guild: { id: 'scope-guild' }, channelId: 'channel',
    options: { getString: key => ({ name: 'Mainchar', reason: 'replaced' })[key] || null, getAttachment: () => null },
    deferReply: async () => {},
    editReply: async () => {},
  });
  assert.equal(requested?.action, 'edit');
});

test('a non-approver owner adding names to a global entry waits for approval', async t => {
  clearUserLanguageCache();
  invalidateGuildConfig('scope-guild');
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(async () => {
    clearUserLanguageCache();
    invalidateGuildConfig('scope-guild');
    await disconnectDB();
  });
  const entry = {
    _id: 'c'.repeat(24), name: 'Mainchar', reason: 'Owner report',
    scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
  };
  const nullQuery = () => ({ collation() { return this; }, lean: async () => null, then: resolve => resolve(null) });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => [entry] }));
  for (const Model of [Blacklist, Whitelist, Watchlist, TrustedUser]) t.mock.method(Model, 'findOne', nullQuery);
  t.mock.method(Blacklist, 'updateOne', () => assert.fail('Names on a global entry need an approver'));
  t.mock.method(PendingApproval, 'create', async () => {});
  let requested = null;
  const handler = createListEditCommandHandler({
    client: {},
    broadcastListChange: () => assert.fail('A pending edit must not broadcast'),
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      requested = payload;
      return { success: true, deliveredApproverIds: ['officer'], deliveredDmMessages: [] };
    },
  });
  await handler({
    user: { id: 'entry-owner', username: 'O', tag: 'O' },
    guild: { id: 'scope-guild' }, channelId: 'channel',
    options: { getString: key => ({ name: 'Mainchar', additional_names: 'Newalt' })[key] || null, getAttachment: () => null },
    deferReply: async () => {},
    editReply: async () => {},
  });
  assert.equal(requested?.action, 'edit');
});
