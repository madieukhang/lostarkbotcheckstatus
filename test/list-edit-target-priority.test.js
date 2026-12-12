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

/**
 * Run /la-list edit for one name against stubbed lists and return the list
 * type the edit resolved, read from the approval payload or the model written.
 * @param {object} t - node:test context
 * @param {{black?: object, white?: object, watch?: object}} entries
 * @returns {Promise<string|null>}
 */
async function resolvedEditType(t, entries) {
  clearUserLanguageCache();
  invalidateGuildConfig('priority-guild');
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(async () => {
    clearUserLanguageCache();
    invalidateGuildConfig('priority-guild');
    await disconnectDB();
  });
  const one = (entry) => () => ({ collation() { return this; }, lean: async () => entry || null, then: resolve => resolve(entry || null) });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => (entries.black ? [entries.black] : []) }));
  t.mock.method(Blacklist, 'findOne', one(null));
  t.mock.method(Whitelist, 'findOne', one(entries.white));
  t.mock.method(Watchlist, 'findOne', one(entries.watch));
  t.mock.method(TrustedUser, 'findOne', one(null));
  t.mock.method(PendingApproval, 'create', async () => {});
  let resolved = null;
  for (const [type, Model] of [['black', Blacklist], ['white', Whitelist], ['watch', Watchlist]]) {
    for (const method of ['updateOne', 'findOneAndUpdate']) {
      t.mock.method(Model, method, () => {
        resolved ??= type;
        return { lean: async () => null, then: resolve => resolve({ acknowledged: true, modifiedCount: 1 }) };
      });
    }
  }
  const handler = createListEditCommandHandler({
    client: {},
    broadcastListChange: async () => {},
    sendListAddApprovalToApprovers: async (_guild, payload) => {
      resolved ??= payload.currentType;
      return { success: true, deliveredApproverIds: ['officer'], deliveredDmMessages: [] };
    },
  });
  await handler({
    user: { id: 'entry-owner', username: 'O', tag: 'O' },
    guild: { id: 'priority-guild' }, channelId: 'channel',
    options: { getString: key => ({ name: 'Mainchar', reason: 'New reason' })[key] || null, getAttachment: () => null },
    deferReply: async () => {},
    editReply: async () => {},
  });
  return resolved;
}

const entry = (id) => ({
  _id: id.repeat(24), name: 'Mainchar', reason: 'Old reason',
  scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
});

test('/la-list edit picks the blacklist entry when the name is also whitelisted', async t => {
  assert.equal(await resolvedEditType(t, { black: entry('a'), white: entry('b') }), 'black');
});

test('/la-list edit picks the whitelist entry over the watchlist one', async t => {
  assert.equal(await resolvedEditType(t, { white: entry('b'), watch: entry('c') }), 'white');
});

test('/la-list edit edits a name found only on the watchlist as a watchlist entry', async t => {
  assert.equal(await resolvedEditType(t, { watch: entry('c') }), 'watch');
});
