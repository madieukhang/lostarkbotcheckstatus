import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { openTestMongo } from './helpers/mongo.js';
import WhitelistSupAutoConfig from '../bot/models/WhitelistSupAutoConfig.js';
import {
  getBlacklistSupAutoConfig,
  getWhitelistSupAutoConfig,
  resetBlacklistSupAutoThresholds,
  setBlacklistClassThresholds,
  setBlacklistSupAutoEnabled,
  setSupportClassThresholds,
  setWhitelistSupAutoEnabled,
} from '../bot/services/whitelist-sup-auto/store.js';

const deps = { connectDBFn: async () => {} };
const audit = { userId: 'officer-1', userTag: 'Officer' };
const BARS = { brand: 90, buffAtk: 90, identity: 50 };
const DEFAULTS = { Bard: { ...BARS, identityZ2: 50 }, Paladin: BARS, Artist: BARS, Valkyrie: BARS };
let mongo;

test.before(async () => {
  mongo = await openTestMongo({ dbPrefix: 'auto_blacklist_settings', replSet: false });
  await mongoose.connect(mongo.uri);
  await WhitelistSupAutoConfig.init();
});
test.after(() => mongo?.close());
test.beforeEach(() => WhitelistSupAutoConfig.deleteMany({}));

test('the blacklist starts off, with its own bars and none of the whitelist-only settings', async () => {
  const config = await getBlacklistSupAutoConfig(deps);
  assert.equal(config.enabled, false);
  assert.deepEqual(config.thresholds, DEFAULTS);
  assert.deepEqual(Object.keys(config).sort(), ['enabled', 'thresholds', 'updatedAt', 'updatedByTag', 'updatedByUserId']);
});

test('a first write of any kind never fills in a whitelist default', async () => {
  const writes = [
    () => setBlacklistSupAutoEnabled(true, audit, deps),
    () => setBlacklistClassThresholds('Paladin', BARS, audit, deps),
    () => resetBlacklistSupAutoThresholds(audit, deps),
  ];
  for (const write of writes) {
    await WhitelistSupAutoConfig.deleteMany({});
    assert.deepEqual((await write()).thresholds, DEFAULTS);
    const read = await getBlacklistSupAutoConfig(deps);
    assert.deepEqual(read.thresholds, DEFAULTS);
    assert.equal(read.updatedByUserId, 'officer-1');
  }
});

test('the two lists never read or write each other', async () => {
  await setWhitelistSupAutoEnabled(true, audit, deps);
  await setSupportClassThresholds('Artist', { brand: 95, buffAtk: 95, identity: 70 }, audit, deps);
  const whiteBefore = await getWhitelistSupAutoConfig(deps);

  await setBlacklistClassThresholds('Artist', { brand: 80, buffAtk: 81, identity: 40 }, audit, deps);
  await setBlacklistClassThresholds('Bard', { brand: 80, buffAtk: 80, identity: 40, identityZ2: 41 }, audit, deps);
  const black = await setBlacklistSupAutoEnabled(true, audit, deps);
  assert.equal(black.enabled, true);
  assert.deepEqual(black.thresholds.Artist, { brand: 80, buffAtk: 81, identity: 40 });
  assert.deepEqual(black.thresholds.Bard, { brand: 80, buffAtk: 80, identity: 40, identityZ2: 41 });
  assert.deepEqual(await getWhitelistSupAutoConfig(deps), whiteBefore);

  const reset = await resetBlacklistSupAutoThresholds(audit, deps);
  assert.deepEqual(reset.thresholds, DEFAULTS);
  assert.equal(reset.enabled, true, 'a reset keeps the switch');
  assert.deepEqual(await getWhitelistSupAutoConfig(deps), whiteBefore);
});

test('a bar outside 0 to 100 or an unknown class is refused', async () => {
  await assert.rejects(setBlacklistClassThresholds('Artist', { brand: 101, buffAtk: 90, identity: 50 }, audit, deps));
  await assert.rejects(setBlacklistClassThresholds('Berserker', BARS, audit, deps));
  assert.equal(await WhitelistSupAutoConfig.countDocuments({}), 0);
});
