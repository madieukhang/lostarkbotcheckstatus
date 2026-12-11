import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { openTestMongo } from './helpers/mongo.js';
import Blacklist from '../bot/models/Blacklist.js';
import RosterSnapshot from '../bot/models/RosterSnapshot.js';
import Watchlist from '../bot/models/Watchlist.js';
import Whitelist from '../bot/models/Whitelist.js';
import { ACCENT_INSENSITIVE_COLLATION, CASE_INSENSITIVE_COLLATION } from '../bot/models/collation.js';
import { buildScopedListQuery } from '../bot/utils/scope.js';

// The query shapes below are the ones the bot sends; each must be served by
// an index, since a collection scan grows with every list entry.
let mongo;

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'query_plans' });
  await mongoose.connect(mongo.uri);
  await Promise.all([RosterSnapshot.init(), Blacklist.init(), Whitelist.init(), Watchlist.init()]);
  await RosterSnapshot.create([{ name: 'Bánana', itemLevel: 1710, classId: 'bard' }, { name: 'Other', itemLevel: 1700 }]);
  // Seed non-matching filler entries plus one prefix match so Mongo's planner
  // evaluates selectivity like a populated list instead of an empty collection.
  const filler = Array.from({ length: 40 }, (_, i) => ({
    name: `Filler${String(i).padStart(2, '0')}`,
    addedAt: new Date(Date.UTC(2026, 10, 1) + i * 1000),
  }));
  await Promise.all([
    Blacklist.create([...filler.map((row) => ({ ...row, scope: 'global', guildId: '' })), { name: 'Abacus', scope: 'global', guildId: '' }]),
    Whitelist.create([...filler, { name: 'Abacus' }]),
    Watchlist.create([...filler, { name: 'Abacus' }]),
  ]);
});

test.after(async () => {
  await mongo?.close();
});

// Every stage name in a winning plan, so a COLLSCAN anywhere in it shows.
function planStages(explained) {
  const stages = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.stage) stages.push(node.stage);
    for (const value of Object.values(node)) walk(value);
  };
  walk(explained.queryPlanner.winningPlan);
  return stages;
}

function assertIndexed(explained, label) {
  const stages = planStages(explained);
  assert.ok(stages.includes('IXSCAN'), `${label}: expected an index scan, got ${stages.join(' > ')}`);
  assert.ok(!stages.includes('COLLSCAN'), `${label}: collection scan in ${stages.join(' > ')}`);
}

test('the accent-folded sibling lookup of /la-check is served by an index', async () => {
  const explained = await RosterSnapshot.find({ name: { $in: ['Banana'] } })
    .collation(ACCENT_INSENSITIVE_COLLATION)
    .explain('queryPlanner');
  assertIndexed(explained, 'roster sibling lookup');
});

test('evidence lookups by archive message and by image hash are served by indexes on every list', async () => {
  for (const model of [Blacklist, Whitelist, Watchlist]) {
    const name = model.modelName;
    assertIndexed(await model.find({ imageMessageId: 'msg-1' }).explain('queryPlanner'), `${name} message id`);
    assertIndexed(
      await model.find({ $or: [{ imageMessageId: { $in: ['msg-1', 'msg-2'] } }, { imageSha256: 'abc' }] }).explain('queryPlanner'),
      `${name} held-by-entry`,
    );
    assertIndexed(
      await model.find({ $or: [
        { imageMessageId: { $in: ['msg-gone'] } },
        { imageSha256: 'abc', imageMessageId: { $in: ['', null] }, imageUrl: { $in: ['', null] } },
      ] }).explain('queryPlanner'),
      `${name} repoint`,
    );
  }
});

function collectIndexBounds(explained) {
  const bounds = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.stage === 'IXSCAN' && node.indexBounds) bounds.push(node.indexBounds);
    for (const value of Object.values(node)) walk(value);
  };
  walk(explained.queryPlanner.winningPlan);
  return bounds;
}

test('autocomplete prefix queries on nameKey use a bounded prefix IXSCAN on every list', async () => {
  const cases = [
    { label: 'Blacklist (scoped)', model: Blacklist, query: buildScopedListQuery('black', { nameKey: /^ab/ }, 'guild-1') },
    { label: 'Blacklist (owner)', model: Blacklist, query: { nameKey: /^ab/ } },
    { label: 'Whitelist', model: Whitelist, query: { nameKey: /^ab/ } },
    { label: 'Watchlist', model: Watchlist, query: { nameKey: /^ab/ } },
  ];
  for (const { label, model, query } of cases) {
    const explained = await model.find(query, { name: 1, scope: 1, addedAt: 1 })
      .sort({ addedAt: -1 })
      .limit(25)
      .explain('queryPlanner');
    assertIndexed(explained, `${label} autocomplete`);
    const bounds = collectIndexBounds(explained);
    const keyBound = bounds.find((entry) => Array.isArray(entry.nameKey))?.nameKey?.[0] || '';
    assert.match(keyBound, /^\["ab", "ac"\)$/, `${label}: expected bounded prefix ["ab", "ac"), got ${keyBound}`);
  }
});

test('/la-list view scoped snapshot lookup uses the case-insensitive name index', async () => {
  const explained = await RosterSnapshot.find(
    { name: { $in: ['Bánana', 'Other'] } },
    { _id: 0, name: 1, classId: 1, itemLevel: 1, combatScore: 1, world: 1 },
  )
    .collation(CASE_INSENSITIVE_COLLATION)
    .explain('queryPlanner');
  assertIndexed(explained, 'list-view scoped snapshot lookup');
});
