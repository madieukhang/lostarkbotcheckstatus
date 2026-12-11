import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { openTestMongo } from './helpers/mongo.js';
import Blacklist from '../bot/models/Blacklist.js';
import Whitelist from '../bot/models/Whitelist.js';
import Watchlist from '../bot/models/Watchlist.js';
import { backfillListNameKeys } from '../bot/services/maintenance/nameKeyBackfill.js';
import { buildListEntryCreateData } from '../bot/handlers/list/services/addExecutor.js';
import { buildMovedEntryData } from '../bot/handlers/list/edit/applyNow.js';
import { buildApprovalMoveData } from '../bot/handlers/list/add/editApproval.js';
import { loadListPage } from '../bot/handlers/list/view/index.js';

let mongo;

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'batch2_namekey_view' });
  await mongoose.connect(mongo.uri);
  await Promise.all([Blacklist.init(), Whitelist.init(), Watchlist.init()]);
});

test.after(async () => {
  await mongo?.close();
});

test.beforeEach(async () => {
  await Promise.all([Blacklist.deleteMany({}), Whitelist.deleteMany({}), Watchlist.deleteMany({})]);
});

test('list schemas and explicit payload builders keep nameKey synced on create, move, and name updates', async () => {
  const createdData = buildListEntryCreateData({
    payload: { type: 'black', reason: 'r', raid: '', requestedByUserId: 'u1', requestedByTag: 'u', requestedByName: 'U', requestedByDisplayName: 'U' },
    name: 'Qiylyn',
    allCharacters: ['Qiylyn'],
    entryScope: { scope: 'global', guildId: '' },
  });
  assert.equal(createdData.nameKey, 'qiylyn');

  const movedData = buildMovedEntryData({
    existing: { name: 'Bánana', reason: 'r', raid: '', logsUrl: '', allCharacters: ['Bánana'] },
    targetType: 'white',
    editGuildId: '',
    editGuildDefaultScope: 'global',
    additionalNamesParsed: { added: [] },
  });
  assert.equal(movedData.nameKey, 'bánana');

  const approvedMove = buildApprovalMoveData(
    { type: 'watch', reason: 'r', raid: '' },
    { name: 'Aürélià', reason: 'r', raid: '', logsUrl: '', allCharacters: ['Aürélià'] },
  );
  assert.equal(approvedMove.nameKey, 'aürélià');

  // Even direct Mongoose create() without explicit nameKey populates it via pre-validate hook.
  const doc = await Whitelist.create({ name: 'Aurelia', reason: 'good sup' });
  assert.equal(doc.nameKey, 'aurelia');

  // Mongoose updateOne setting name keeps nameKey synced via pre-update hook.
  await Whitelist.updateOne({ _id: doc._id }, { $set: { name: 'AureliaRenamed' } });
  const reloaded = await Whitelist.findById(doc._id).lean();
  assert.equal(reloaded.nameKey, 'aureliarenamed');

  // Top-level update without $set must not mix $set into the update document.
  await Whitelist.updateOne({ _id: doc._id }, { name: 'AureliaPlain' });
  const reloadedPlain = await Whitelist.findById(doc._id).lean();
  assert.equal(reloadedPlain.nameKey, 'aureliaplain');
});

test('backfillListNameKeys fills legacy entries across all three lists in batches and is idempotent', async () => {
  // Insert raw docs bypassing Mongoose hooks (simulates pre-Batch-2 Atlas docs or external writers).
  await Blacklist.collection.insertMany([
    { name: 'LegacyOne', scope: 'global', guildId: '', addedAt: new Date() },
    { name: 'LegacyTwo', nameKey: '', scope: 'global', guildId: '', addedAt: new Date() },
    { name: '   ', nameKey: null, scope: 'global', guildId: '', addedAt: new Date() },
  ]);
  await Whitelist.collection.insertOne({ name: 'Bánana', nameKey: null, addedAt: new Date() });
  await Watchlist.collection.insertOne({ name: 'AlreadySet', nameKey: 'alreadyset', addedAt: new Date() });

  const firstRun = await backfillListNameKeys({ batchSize: 2 });
  assert.equal(firstRun.scanned, 4);
  assert.equal(firstRun.updated, 3);
  assert.equal(firstRun.failed, 0);

  const [b1, b2, w1] = await Promise.all([
    Blacklist.findOne({ name: 'LegacyOne' }).lean(),
    Blacklist.findOne({ name: 'LegacyTwo' }).lean(),
    Whitelist.findOne({ name: 'Bánana' }).lean(),
  ]);
  assert.equal(b1.nameKey, 'legacyone');
  assert.equal(b2.nameKey, 'legacytwo');
  assert.equal(w1.nameKey, 'bánana');

  // Re-running skips already-populated rows and terminates cleanly even with a blank-name row.
  const secondRun = await backfillListNameKeys({ batchSize: 2 });
  assert.equal(secondRun.updated, 0);
  assert.equal(secondRun.failed, 0);
});

test('loadListPage paginates single-list and mixed all views in DB and clamps past the last page', async () => {
  const baseMs = Date.UTC(2026, 10, 1);
  await Blacklist.create(Array.from({ length: 10 }, (_, idx) => ({
    name: `Black${idx + 1}`,
    scope: 'global',
    guildId: '',
    addedAt: new Date(baseMs + idx * 1000),
  })));
  await Whitelist.create([
    { name: 'WhiteTop', addedAt: new Date(baseMs + 50_000) },
  ]);
  await Watchlist.create([
    { name: 'WatchSecond', addedAt: new Date(baseMs + 40_000) },
  ]);

  const page0 = await loadListPage({ isOwnerGuild: true, scopeFilter: '', type: 'black', viewGuildId: 'g1', page: 0, limit: 8 });
  assert.equal(page0.totalCount, 10);
  assert.equal(page0.page, 0);
  assert.equal(page0.entries.length, 8);
  assert.equal(page0.entries[0].name, 'Black10');
  assert.equal(page0.entries[7].name, 'Black3');

  const page1 = await loadListPage({ isOwnerGuild: true, scopeFilter: '', type: 'black', viewGuildId: 'g1', page: 1, limit: 8 });
  assert.equal(page1.page, 1);
  assert.deepEqual(page1.entries.map((e) => e.name), ['Black2', 'Black1']);

  // Requesting past the end clamps to the final page.
  const clamped = await loadListPage({ isOwnerGuild: true, scopeFilter: '', type: 'black', viewGuildId: 'g1', page: 9, limit: 8 });
  assert.equal(clamped.page, 1);
  assert.deepEqual(clamped.entries.map((e) => e.name), ['Black2', 'Black1']);

  // Mixed `all` merges all 3 collections newest-first across page boundaries.
  const mixed0 = await loadListPage({ isOwnerGuild: true, scopeFilter: '', type: 'all', viewGuildId: 'g1', page: 0, limit: 8 });
  assert.equal(mixed0.totalCount, 12);
  assert.equal(mixed0.entries[0].name, 'WhiteTop');
  assert.equal(mixed0.entries[1].name, 'WatchSecond');
  assert.equal(mixed0.entries[2].name, 'Black10');
  assert.equal(mixed0.entries.length, 8);

  const mixed1 = await loadListPage({ isOwnerGuild: true, scopeFilter: '', type: 'all', viewGuildId: 'g1', page: 1, limit: 8 });
  assert.equal(mixed1.totalCount, 12);
  assert.deepEqual(mixed1.entries.map((e) => e.name), ['Black4', 'Black3', 'Black2', 'Black1']);
});
