import test from 'node:test';
import assert from 'node:assert/strict';

import { isLowGate, lowBuffKeys } from '../bot/services/whitelist-sup-auto/lowBuffs.js';

const BARS = { brand: 900, buffAtk: 900, identity: 500, identityZ2: null };
const gate = (brandTenths, buffAtkTenths, identityTenths, overrides = {}) => ({
  brandTenths, buffAtkTenths, identityTenths, identityZ2Tenths: null, thresholdsTenths: BARS, ...overrides,
});
const bard = (identityTenths, identityZ2Tenths) => gate(850, 950, identityTenths, {
  identityZ2Tenths, thresholdsTenths: { ...BARS, identityZ2: 500 },
});

test('a gate is low when at least two of its three buffs are under their bar', () => {
  const cases = [
    ['nearly good enough for the whitelist', gate(970, 890, 700), ['buffAtk'], false],
    ['busy healing a rough party', gate(970, 950, 450), ['identity'], false],
    ['weak Brand and Atk', gate(850, 800, 600), ['brand', 'buffAtk'], true],
    ['only Brand is poor', gate(700, 920, 600), ['brand'], false],
    ['poor everywhere', gate(800, 850, 400), ['brand', 'buffAtk', 'identity'], true],
    ['exactly on every bar', gate(900, 900, 500), [], false],
    ['just under two bars', gate(899, 899, 500), ['brand', 'buffAtk'], true],
  ];
  for (const [name, row, keys, low] of cases) {
    assert.deepEqual(lowBuffKeys(row), keys, name);
    assert.equal(isLowGate(row), low, name);
  }
});

test('Identity of a Bard is low only when Z1 and Z2 both are', () => {
  assert.deepEqual(lowBuffKeys(bard(450, 450)), ['brand', 'identity']);
  assert.deepEqual(lowBuffKeys(bard(450, 510)), ['brand']);
  assert.deepEqual(lowBuffKeys(bard(510, 450)), ['brand']);
});

test('a gate without its bars or with a missing value is never low', () => {
  assert.deepEqual(lowBuffKeys(gate(100, 100, 100, { thresholdsTenths: undefined })), []);
  assert.deepEqual(lowBuffKeys(gate(undefined, null, 100)), ['identity']);
  assert.equal(isLowGate(null), false);
});
