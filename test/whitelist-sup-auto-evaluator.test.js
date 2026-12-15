import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AGGREGATION_MODE,
  evaluateBardIdentityEffective,
  evaluateSupportBuffs,
  evaluateSupportCandidate,
  formatAutoWhitelistReason,
  formatNearMissReason,
  formatTenthsPercent,
  isRealCharacterName,
  resolveEligibleRaid,
  validateSupportSpec,
} from '../bot/services/whitelist-sup-auto/evaluator.js';
import { buildDefaultSupportThresholds } from '../bot/models/WhitelistSupAutoConfig.js';
import { t } from '../bot/services/i18n/index.js';

const ENABLED_CONFIG = {
  enabled: true,
  thresholds: buildDefaultSupportThresholds(),
};

function makeDpsRows(percents, totals = [10_000, 10_000, 10_000]) {
  return totals.map((total, idx) => ({
    totalDmg: total,
    brandDmg: Math.round((total * percents.brand[idx]) / 100),
    buffAtkDmg: Math.round((total * percents.buffAtk[idx]) / 100),
    identityDmg: Math.round((total * percents.identity[idx]) / 100),
  }));
}

test('exact BigInt evaluation never rounds 89.96% up to 90% and never truncates true 90.0% to 89.9%', () => {
  // 89.96% across all 3 DPS: must FAIL threshold 90 and display 89.9%, never 90.0%.
  const nearMiss = evaluateSupportBuffs(
    [
      { totalDmg: 10_000, brandDmg: 8_996, buffAtkDmg: 9_500, identityDmg: 7_000 },
      { totalDmg: 10_000, brandDmg: 8_996, buffAtkDmg: 9_500, identityDmg: 7_000 },
      { totalDmg: 10_000, brandDmg: 8_996, buffAtkDmg: 9_500, identityDmg: 7_000 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.equal(nearMiss.ok, true);
  assert.equal(nearMiss.passed, false);
  assert.equal(nearMiss.metrics.brandTenths, 899);
  assert.equal(nearMiss.formatted.brand, '89.9%');

  // Exact 90.0% across awkward denominators (3, 7, 13) where IEEE-754 floats drift.
  const exactBoundary = evaluateSupportBuffs(
    [
      { totalDmg: 300_000_000n, brandDmg: 270_000_000n, buffAtkDmg: 270_000_000n, identityDmg: 180_000_000n },
      { totalDmg: 700_000_000n, brandDmg: 630_000_000n, buffAtkDmg: 630_000_000n, identityDmg: 420_000_000n },
      { totalDmg: 1_300_000_000n, brandDmg: 1_170_000_000n, buffAtkDmg: 1_170_000_000n, identityDmg: 780_000_000n },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.equal(exactBoundary.ok, true);
  assert.equal(exactBoundary.passed, true);
  assert.equal(exactBoundary.formatted.brand, '90.0%');
  assert.equal(exactBoundary.formatted.buffAtk, '90.0%');
  assert.equal(exactBoundary.formatted.identity, '60.0%');
});

test('real Belgardin G2 Hard figures evaluate accurately in [Brand, Atk, Identity] order', () => {
  const dpsRows = makeDpsRows({
    brand: [97.4, 97.6, 94.6],
    buffAtk: [99.9, 99.7, 100.0],
    identity: [73.3, 71.5, 73.1],
  });
  const result = evaluateSupportBuffs(dpsRows, { brand: 90, buffAtk: 90, identity: 60 });
  assert.equal(result.ok, true);
  assert.equal(result.passed, true);
  assert.deepEqual(result.formatted, {
    brand: '96.5%',
    buffAtk: '99.8%',
    identity: '72.6%',
  });
});

test('unweighted vs weighted aggregation behave deterministically on skewed DPS damage', () => {
  // Two strong DPS (100M each, 95% brand) + one low DPS (10M, 60% brand):
  // Unweighted mean = (95 + 95 + 60) / 3 = 83.33% -> fails 90
  // Weighted mean = (95 + 95 + 6) / 210 = 93.33% -> passes 90
  const rows = [
    { totalDmg: 100_000_000, brandDmg: 95_000_000, buffAtkDmg: 95_000_000, identityDmg: 70_000_000 },
    { totalDmg: 100_000_000, brandDmg: 95_000_000, buffAtkDmg: 95_000_000, identityDmg: 70_000_000 },
    { totalDmg: 10_000_000, brandDmg: 6_000_000, buffAtkDmg: 9_500_000, identityDmg: 7_000_000 },
  ];
  const unweighted = evaluateSupportBuffs(rows, { brand: 90, buffAtk: 90, identity: 60 }, {
    aggregationMode: AGGREGATION_MODE.UNWEIGHTED,
  });
  assert.equal(unweighted.passed, false);
  assert.equal(unweighted.formatted.brand, '83.3%');

  const weighted = evaluateSupportBuffs(rows, { brand: 90, buffAtk: 90, identity: 60 }, {
    aggregationMode: AGGREGATION_MODE.WEIGHTED,
  });
  assert.equal(weighted.passed, true);
  assert.equal(weighted.formatted.brand, '93.3%');
});

test('zero-damage DPS, wrong party size, and non-integer thresholds fail closed', () => {
  const zeroDmg = evaluateSupportBuffs(
    [
      { totalDmg: 1000, brandDmg: 950, buffAtkDmg: 950, identityDmg: 700 },
      { totalDmg: 1000, brandDmg: 950, buffAtkDmg: 950, identityDmg: 700 },
      { totalDmg: 0, brandDmg: 0, buffAtkDmg: 0, identityDmg: 0 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.deepEqual(zeroDmg, { ok: false, reason: 'invalid_dps_damage' });

  const twoDps = evaluateSupportBuffs(
    [
      { totalDmg: 1000, brandDmg: 950, buffAtkDmg: 950, identityDmg: 700 },
      { totalDmg: 1000, brandDmg: 950, buffAtkDmg: 950, identityDmg: 700 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.deepEqual(twoDps, { ok: false, reason: 'invalid_party_size' });

  const decimalThreshold = evaluateSupportBuffs(
    makeDpsRows({ brand: [95, 95, 95], buffAtk: [95, 95, 95], identity: [70, 70, 70] }),
    { brand: 92.5, buffAtk: 90, identity: 60 },
  );
  assert.deepEqual(decimalThreshold, { ok: false, reason: 'invalid_thresholds' });
});

test('support class, positive support-spec guard for all four classes, anonymous names, and raid filter', () => {
  assert.equal(isRealCharacterName('Holyshield'), true);
  assert.equal(isRealCharacterName('Paladin #1'), false);
  assert.equal(isRealCharacterName(''), false);

  assert.equal(validateSupportSpec({ className: 'Bard', spec: 'Desperate Salvation' }).ok, true);
  assert.equal(validateSupportSpec({ className: 'Paladin', spec: 'Blessed Aura' }).ok, true);
  assert.equal(validateSupportSpec({ className: 'Artist', spec: 'Full Bloom' }).ok, true);
  assert.equal(validateSupportSpec({ className: 'Valkyrie', spec: 'Liberator' }).ok, true);
  assert.equal(validateSupportSpec({ className: 'Valkyrie', isSupportSpec: true }).ok, true);

  assert.deepEqual(validateSupportSpec({ className: 'Valkyrie', spec: 'Shining Knight' }), {
    ok: false,
    reason: 'dps_spec',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Paladin', spec: 'Judgment' }), {
    ok: false,
    reason: 'dps_spec',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Artist', spec: 'Recurrence' }), {
    ok: false,
    reason: 'dps_spec',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Bard', spec: 'True Courage' }), {
    ok: false,
    reason: 'dps_spec',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Bard', spec: 'Unknown' }), {
    ok: false,
    reason: 'support_spec_unconfirmed',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Artist', spec: '' }), {
    ok: false,
    reason: 'support_spec_unconfirmed',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Bard', spec: 'Blessed Aura' }), {
    ok: false,
    reason: 'support_spec_unconfirmed',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Valkyrie', spec: '' }), {
    ok: false,
    reason: 'support_spec_unconfirmed',
  });
  assert.deepEqual(validateSupportSpec({ className: 'Deathblade' }), {
    ok: false,
    reason: 'not_support_class',
  });

  assert.deepEqual(resolveEligibleRaid('belgardin', 'Hard'), { label: 'Belgardin Hard', gates: ['G1', 'G2'] });
  assert.deepEqual(resolveEligibleRaid('serca', 'Nightmare'), { label: 'Serca NM', gates: ['G1', 'G2'] });
  assert.deepEqual(resolveEligibleRaid('horizon', 'Level 3'), { label: 'Horizon Lv3', gates: ['G1', 'G2'] });
  assert.deepEqual(resolveEligibleRaid('belgardin', 'Normal'), { label: 'Belgardin Nor', gates: ['G1', 'G2'] });
  assert.equal(resolveEligibleRaid('belgardin', 'Solo'), null);
  assert.equal(resolveEligibleRaid('armoche', 'Hard'), null);
  assert.equal(resolveEligibleRaid('kazeros', 'Normal'), null);
  assert.equal(resolveEligibleRaid('horizon', 'Level 2'), null);
  assert.equal(resolveEligibleRaid('guardian', 'Hard'), null);
});

test('LOA Logs fraction doubles evaluate without rounding up and reject zero-dps or mixed rows', () => {
  // Real Kazeros Hard sample from spec section 5 (party 0).
  const sample = evaluateSupportBuffs(
    [
      { dps: 120_000_000, brandFraction: 0.9873, buffAtkFraction: 0.9698, identityFraction: 0.79 },
      { dps: 115_000_000, brandFraction: 0.9899, buffAtkFraction: 0.9737, identityFraction: 0.8094 },
      { dps: 110_000_000, brandFraction: 0.9801, buffAtkFraction: 0.9713, identityFraction: 0.8551 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.equal(sample.ok, true);
  assert.equal(sample.passed, true);
  assert.deepEqual(sample.formatted, {
    brand: '98.5%',
    buffAtk: '97.1%',
    identity: '81.8%',
  });

  // Near-miss fraction 0.899999999 must fail 90 and display 89.9%, never 90.0%.
  const nearMiss = evaluateSupportBuffs(
    [
      { dps: 100_000, brandFraction: 0.899999999, buffAtkFraction: 0.9, identityFraction: 0.6 },
      { dps: 100_000, brandFraction: 0.899999999, buffAtkFraction: 0.9, identityFraction: 0.6 },
      { dps: 100_000, brandFraction: 0.899999999, buffAtkFraction: 0.9, identityFraction: 0.6 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.equal(nearMiss.ok, true);
  assert.equal(nearMiss.passed, false);
  assert.equal(nearMiss.formatted.brand, '89.9%');
  assert.equal(nearMiss.formatted.buffAtk, '90.0%');
  assert.equal(nearMiss.formatted.identity, '60.0%');

  // Exact 0.9 / 0.9 / 0.6 passes 90 / 90 / 60 cleanly.
  const exact = evaluateSupportBuffs(
    [
      { dps: 100_000, brandFraction: 0.9, buffAtkFraction: 0.9, identityFraction: 0.6 },
      { dps: 100_000, brandFraction: 0.9, buffAtkFraction: 0.9, identityFraction: 0.6 },
      { dps: 100_000, brandFraction: 0.9, buffAtkFraction: 0.9, identityFraction: 0.6 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.equal(exact.ok, true);
  assert.equal(exact.passed, true);
  assert.deepEqual(exact.formatted, { brand: '90.0%', buffAtk: '90.0%', identity: '60.0%' });

  // Zero DPS fails closed.
  const zeroDps = evaluateSupportBuffs(
    [
      { dps: 100_000, brandFraction: 0.95, buffAtkFraction: 0.95, identityFraction: 0.7 },
      { dps: 100_000, brandFraction: 0.95, buffAtkFraction: 0.95, identityFraction: 0.7 },
      { dps: 0, brandFraction: 0.95, buffAtkFraction: 0.95, identityFraction: 0.7 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.deepEqual(zeroDps, { ok: false, reason: 'invalid_dps_damage' });

  // Mixed raw and fraction rows fail closed.
  const mixed = evaluateSupportBuffs(
    [
      { dps: 100_000, brandFraction: 0.95, buffAtkFraction: 0.95, identityFraction: 0.7 },
      { totalDmg: 10_000, brandDmg: 9_500, buffAtkDmg: 9_500, identityDmg: 7_000 },
      { dps: 100_000, brandFraction: 0.95, buffAtkFraction: 0.95, identityFraction: 0.7 },
    ],
    { brand: 90, buffAtk: 90, identity: 60 },
  );
  assert.deepEqual(mixed, { ok: false, reason: 'invalid_dps_damage' });
});

test('evaluateSupportCandidate rejects disabled config and bus logs, and formats reason clearly', () => {
  const dpsRows = makeDpsRows({ brand: [95, 95, 95], buffAtk: [96, 96, 96], identity: [70, 70, 70] });
  const baseCandidate = {
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    isBus: false,
    support: { name: 'Aurelia', className: 'Paladin', spec: 'Blessed Aura' },
    dpsRows,
  };

  assert.deepEqual(
    evaluateSupportCandidate(baseCandidate, { ...ENABLED_CONFIG, enabled: false }),
    { ok: false, reason: 'disabled' },
  );
  assert.deepEqual(
    evaluateSupportCandidate({ ...baseCandidate, isBus: true }, ENABLED_CONFIG),
    { ok: false, reason: 'bus_log' },
  );

  const ok = evaluateSupportCandidate(baseCandidate, ENABLED_CONFIG);
  assert.equal(ok.ok, true);
  assert.equal(ok.raidLabel, 'Kazeros Hard');
  assert.equal(formatTenthsPercent(ok.metrics.brandTenths), '95.0%');

  const reason = formatAutoWhitelistReason({
    raidLabel: 'Kazeros Hard',
    gates: [
      { gate: 'G2', brandTenths: 942, buffAtkTenths: 961, identityTenths: 685 },
      { gate: 'G1', brandTenths: 950, buffAtkTenths: 960, identityTenths: 700 },
    ],
    source: 'local',
  });
  const enLocalVariants = t('dialogue.approval.artist.defaultReason.variants', 'en', { source: 'local log' });
  assert.equal(enLocalVariants.length, 7);
  assert.ok(enLocalVariants.includes(reason), `unexpected reason: ${reason}`);
  assert.equal(formatAutoWhitelistReason({ source: 'local', index: 0 }), enLocalVariants[0]);
});

test('Bard Z1/Z2 effective 3-bar math blocks 1-bar spammers, enforces separate Z2 threshold, and formats breakdown', () => {
  // Screenshot case: 18.5% 2-bar + 61.8% 3-bar -> 12.333% + 61.8% = 74.1% effective 3-bar.
  const goodBardRows = [0, 1, 2].map(() => ({
    dps: 120_000_000,
    brandFraction: 0.95,
    buffAtkFraction: 0.96,
    identityFraction: 0.803,
    bardZ: {
      effectiveDenom: 1000,
      z1: { b1: 0, b2: 185, b3: 618 },
      z2: { b1: 0, b2: 12, b3: 737 },
    },
  }));
  const good = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'Melody', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: goodBardRows,
  }, ENABLED_CONFIG);
  assert.equal(good.ok, true);
  assert.equal(good.formatted.identity, '74.1%');
  assert.equal(good.formatted.identityZ2, '74.5%');
  assert.equal(good.metrics.identityTenths, 741);
  assert.equal(good.metrics.identityZ2Tenths, 745);

  // 1-bar spammer: 80.0% raw Z1 (all 1-bar) -> only 26.6% effective 3-bar -> fails 60%.
  const spammerRows = [0, 1, 2].map(() => ({
    dps: 120_000_000,
    brandFraction: 0.95,
    buffAtkFraction: 0.96,
    identityFraction: 0.8,
    bardZ: {
      effectiveDenom: 1000,
      z1: { b1: 800, b2: 0, b3: 0 },
      z2: { b1: 0, b2: 0, b3: 750 },
    },
  }));
  const spammer = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'OneBarSpam', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: spammerRows,
  }, ENABLED_CONFIG);
  assert.equal(spammer.ok, false);
  assert.equal(spammer.reason, 'below_threshold');
  assert.equal(spammer.formatted.identity, '26.6%');

  // Z2 at 59.9% effective fails 60% threshold without rounding up even when Z1 passes.
  const lowZ2 = evaluateBardIdentityEffective(
    [0, 1, 2].map(() => ({
      bardZ: {
        effectiveDenom: 1000,
        z1: { b1: 0, b2: 0, b3: 750 },
        z2: { b1: 0, b2: 0, b3: 599 },
      },
    })),
    { identity: 60, identityZ2: 60 },
  );
  assert.equal(lowZ2.ok, true);
  assert.equal(lowZ2.passed, false);
  assert.equal(lowZ2.z2.effTenths, 599);

  // Bard candidate missing bardZ breakdown fails closed.
  const missingBreakdown = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'NoStats', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: makeDpsRows({ brand: [95, 95, 95], buffAtk: [96, 96, 96], identity: [80, 80, 80] }),
  }, ENABLED_CONFIG);
  assert.deepEqual(missingBreakdown, { ok: false, reason: 'missing_bard_z_breakdown' });

  const bardReason = formatAutoWhitelistReason({
    raidLabel: 'Kazeros Hard',
    gates: [{ gate: 'G1', ...good.metrics }],
    source: 'local',
  });
  const enLocalPool = t('dialogue.approval.artist.defaultReason.variants', 'en', { source: 'local log' });
  assert.ok(enLocalPool.includes(bardReason), bardReason);

  const enPublicPool = t('dialogue.approval.artist.defaultReason.variants', 'en', { source: 'public log' });
  const publicReason = formatAutoWhitelistReason({ source: 'public' });
  assert.ok(enPublicPool.includes(publicReason), publicReason);

  // The line follows the language it is asked for, the owner server's in production.
  const viPool = t('dialogue.approval.artist.defaultReason.variants', 'vi', { source: 'log public' });
  const vi = formatAutoWhitelistReason({ source: 'public', lang: 'vi', index: 2 });
  assert.equal(vi, viPool[2]);
  assert.equal(vi, 'Buff mượt quá trời, Artist lén ghi tên vào sổ ngoan rồi nha~ (log public)');
  assert.ok(!vi.includes('Kazeros Hard') && !vi.includes('G1'), 'raid name and gate list stay out of the default reason');
  const jpPool = t('dialogue.approval.artist.defaultReason.variants', 'jp', { source: 'ローカルログ' });
  const jp = formatAutoWhitelistReason({ source: 'local', lang: 'jp' });
  assert.ok(jpPool.includes(jp) && jp.includes('ローカルログ') && !jp.includes('Kazeros Hard') && !jp.includes('G1'), jp);
});

test('shared altBranch passes high-identity supports across all four classes when primary is 95/95', () => {
  const strictConfig = {
    enabled: true,
    thresholds: {
      Bard: { brand: 95, buffAtk: 95, identity: 60, identityZ2: 60 },
      Paladin: { brand: 95, buffAtk: 95, identity: 60 },
      Artist: { brand: 95, buffAtk: 95, identity: 60 },
      Valkyrie: { brand: 95, buffAtk: 95, identity: 60 },
    },
    altBranch: { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 },
  };

  // Non-Bard classes: 91/92/82 misses 95/95 primary but passes 90/90/80 alt branch.
  for (const [className, spec] of [
    ['Paladin', 'Blessed Aura'],
    ['Artist', 'Full Bloom'],
    ['Valkyrie', 'Liberator'],
  ]) {
    const res = evaluateSupportCandidate({
      raidKey: 'kazeros',
      difficulty: 'Hard',
      gate: 'G1',
      support: { name: `HighId${className}`, className, spec },
      dpsRows: makeDpsRows({ brand: [91, 91, 91], buffAtk: [92, 92, 92], identity: [82, 82, 82] }),
    }, strictConfig);
    assert.equal(res.ok, true, `${className} should pass alt branch`);
    assert.equal(res.matchedBranch, 'alt');
  }

  // Bard 90/90/90/90 (3-bar effective) misses 95/95 primary but passes 90/90/80/80 alt branch.
  const bardRows = (brand, atk, z1b3, z2b3) => [0, 1, 2].map(() => ({
    dps: 120_000_000,
    brandFraction: brand,
    buffAtkFraction: atk,
    identityFraction: z1b3 / 1000,
    bardZ: {
      effectiveDenom: 1000,
      z1: { b1: 0, b2: 0, b3: z1b3 },
      z2: { b1: 0, b2: 0, b3: z2b3 },
    },
  }));
  const goodBard = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'BardNinety', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: bardRows(0.9, 0.9, 900, 900),
  }, strictConfig);
  assert.equal(goodBard.ok, true);
  assert.equal(goodBard.matchedBranch, 'alt');

  // Strict no-rounding-up on alt branch floor (89.9% brand or 79.9% Z2 fails).
  const lowFloor = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'LowFloor', className: 'Valkyrie', spec: 'Liberator' },
    dpsRows: makeDpsRows({ brand: [89.9, 89.9, 89.9], buffAtk: [95, 95, 95], identity: [90, 90, 90] }),
  }, strictConfig);
  assert.equal(lowFloor.ok, false);
  assert.equal(lowFloor.reason, 'below_threshold');

  const lowBardZ2 = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'BardLowZ2', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: bardRows(0.92, 0.92, 850, 799),
  }, strictConfig);
  assert.equal(lowBardZ2.ok, false);
  assert.equal(lowBardZ2.reason, 'below_threshold');

  // Disabling altBranch enforces primary 95/95 strictly.
  const disabledAlt = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'BardNinety', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: bardRows(0.9, 0.9, 900, 900),
  }, { ...strictConfig, altBranch: { ...strictConfig.altBranch, enabled: false } });
  assert.equal(disabledAlt.ok, false);
  assert.equal(disabledAlt.reason, 'below_threshold');
});

test('near-miss weighted shortfall uses exact integer tenths, honors Tight/Loose/Off margins, and never rounds 94.99% into pass', () => {
  const baseThresholds = {
    Bard: { brand: 95, buffAtk: 95, identity: 60, identityZ2: 60 },
    Paladin: { brand: 95, buffAtk: 95, identity: 60 },
    Artist: { brand: 95, buffAtk: 95, identity: 60 },
    Valkyrie: { brand: 95, buffAtk: 95, identity: 60 },
  };
  const tightConfig = {
    enabled: true,
    nearMissMarginTenths: 10,
    thresholds: baseThresholds,
    altBranch: { enabled: false, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 },
  };
  const looseConfig = { ...tightConfig, nearMissMarginTenths: 15 };
  const offConfig = { ...tightConfig, nearMissMarginTenths: 0 };

  const paladinCandidate = (dpsRows) => ({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G2',
    support: { name: 'HairUnder', className: 'Paladin', spec: 'Blessed Aura' },
    dpsRows,
  });

  // 12-08 case: Atk 94.9% against 95% -> hA = 1 tenth, weighted = 17 <= 400 -> near (0.04 pts).
  const hairUnder = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [96, 96, 96], buffAtk: [94.9, 94.9, 94.9], identity: [70, 70, 70] })),
    tightConfig,
  );
  assert.equal(hairUnder.ok, true);
  assert.equal(hairUnder.passed, false);
  assert.equal(hairUnder.tier, 'near');
  assert.equal(hairUnder.matchedBranch, 'primary');
  assert.equal(hairUnder.shortfallHundredths, 4);
  assert.deepEqual(hairUnder.thresholdsTenths, { brand: 950, buffAtk: 950, identity: 600 });
  assert.deepEqual(hairUnder.metricShortfallsTenths, { brand: 0, buffAtk: 1, identity: 0 });

  // Off (margin 0) rejects the same candidate strictly.
  const offRes = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [96, 96, 96], buffAtk: [94.9, 94.9, 94.9], identity: [70, 70, 70] })),
    offConfig,
  );
  assert.equal(offRes.ok, false);
  assert.equal(offRes.reason, 'below_threshold');
  assert.equal(offRes.tier, 'fail');

  // 94.99% never passes 95%; under Tight it becomes near, never pass.
  const ninetyFourNineNine = evaluateSupportCandidate(
    paladinCandidate([0, 1, 2].map(() => ({
      totalDmg: 10_000,
      brandDmg: 9_600,
      buffAtkDmg: 9_499,
      identityDmg: 7_000,
    }))),
    tightConfig,
  );
  assert.equal(ninetyFourNineNine.ok, true);
  assert.equal(ninetyFourNineNine.passed, false);
  assert.equal(ninetyFourNineNine.tier, 'near');

  // Exact boundary: Brand 91.0% vs 95% -> hB = 40 tenths -> 10*40 = 400 === 40*10 -> near on Tight.
  const exactTight = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [91, 91, 91], buffAtk: [95, 95, 95], identity: [60, 60, 60] })),
    tightConfig,
  );
  assert.equal(exactTight.ok, true);
  assert.equal(exactTight.tier, 'near');
  assert.equal(exactTight.shortfallHundredths, 100);

  // One tenth below boundary: Brand 90.9% -> 10*41 = 410 > 400 -> fail on Tight, near on Loose (<= 600).
  const pastTight = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [90.9, 90.9, 90.9], buffAtk: [95, 95, 95], identity: [60, 60, 60] })),
    tightConfig,
  );
  assert.equal(pastTight.ok, false);
  assert.equal(pastTight.tier, 'fail');

  const looseHit = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [90.9, 90.9, 90.9], buffAtk: [95, 95, 95], identity: [60, 60, 60] })),
    looseConfig,
  );
  assert.equal(looseHit.ok, true);
  assert.equal(looseHit.tier, 'near');
  assert.equal(looseHit.shortfallHundredths, 103);

  // Full pass returns tier 'pass', shortfallHundredths 0, and thresholdsTenths.
  const fullPass = evaluateSupportCandidate(
    paladinCandidate(makeDpsRows({ brand: [96, 96, 96], buffAtk: [96, 96, 96], identity: [70, 70, 70] })),
    tightConfig,
  );
  assert.equal(fullPass.ok, true);
  assert.equal(fullPass.passed, true);
  assert.equal(fullPass.tier, 'pass');
  assert.equal(fullPass.shortfallHundredths, 0);
  assert.deepEqual(fullPass.thresholdsTenths, { brand: 950, buffAtk: 950, identity: 600 });
});

test('near-miss compares primary and enabled altBranch, and Bard Z2 below threshold always fails that branch', () => {
  const config = {
    enabled: true,
    nearMissMarginTenths: 10,
    thresholds: {
      Bard: { brand: 95, buffAtk: 95, identity: 60, identityZ2: 60 },
      Paladin: { brand: 95, buffAtk: 95, identity: 60 },
      Artist: { brand: 95, buffAtk: 95, identity: 60 },
      Valkyrie: { brand: 95, buffAtk: 95, identity: 60 },
    },
    altBranch: { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 },
  };

  // Non-Bard: 90/89.5/80 -> primary misses Brand by 5 + Atk by 5.5 (huge); alt misses Atk by 0.5 -> picks alt!
  const altCloser = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'AltNear', className: 'Artist', spec: 'Full Bloom' },
    dpsRows: makeDpsRows({ brand: [90, 90, 90], buffAtk: [89.5, 89.5, 89.5], identity: [80, 80, 80] }),
  }, config);
  assert.equal(altCloser.ok, true);
  assert.equal(altCloser.tier, 'near');
  assert.equal(altCloser.matchedBranch, 'alt');
  assert.deepEqual(altCloser.thresholdsTenths, { brand: 900, buffAtk: 900, identity: 800 });
  assert.equal(altCloser.shortfallHundredths, 21);

  const bardRows = (brand, atk, z1b3, z2b3) => [0, 1, 2].map(() => ({
    dps: 120_000_000,
    brandFraction: brand,
    buffAtkFraction: atk,
    identityFraction: z1b3 / 1000,
    bardZ: {
      effectiveDenom: 1000,
      z1: { b1: 0, b2: 0, b3: z1b3 },
      z2: { b1: 0, b2: 0, b3: z2b3 },
    },
  }));

  // Bard with Z2 59.9% (< 60 primary and < 80 alt) MUST fail even though Brand/Atk/Z1 are 99%.
  const lowZ2Both = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'BardZ2Fail', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: bardRows(0.99, 0.99, 900, 599),
  }, config);
  assert.equal(lowZ2Both.ok, false);
  assert.equal(lowZ2Both.reason, 'below_threshold');
  assert.equal(lowZ2Both.tier, 'fail');

  // Bard with Z2 79.9% fails alt (80) but passes primary (60); Brand/Atk 94.5% is near on primary!
  const z2PassesPrimaryOnly = evaluateSupportCandidate({
    raidKey: 'kazeros',
    difficulty: 'Hard',
    gate: 'G1',
    support: { name: 'BardPrimaryNear', className: 'Bard', spec: 'Desperate Salvation' },
    dpsRows: bardRows(0.945, 0.945, 850, 799),
  }, config);
  assert.equal(z2PassesPrimaryOnly.ok, true);
  assert.equal(z2PassesPrimaryOnly.tier, 'near');
  assert.equal(z2PassesPrimaryOnly.matchedBranch, 'primary');
  assert.deepEqual(z2PassesPrimaryOnly.thresholdsTenths, { brand: 950, buffAtk: 950, identity: 600, identityZ2: 600 });
});

test('formatNearMissReason picks playful Artist-voice variants with missed metrics in en, vi and jp', () => {
  const gates = [
    {
      gate: 'G2',
      tier: 'near',
      brandTenths: 955,
      buffAtkTenths: 949,
      identityTenths: 700,
      thresholdsTenths: { brand: 950, buffAtk: 950, identity: 600 },
    },
    {
      gate: 'G1',
      tier: 'pass',
      brandTenths: 960,
      buffAtkTenths: 960,
      identityTenths: 700,
      thresholdsTenths: { brand: 950, buffAtk: 950, identity: 600 },
    },
  ];
  const expectedDetails = 'G2 Atk 94.9%/95% (-0.1)';
  for (const [lang, source] of [['en', 'public'], ['vi', 'public'], ['jp', 'local']]) {
    const sourceText = t(`dialogue.approval.artist.reasonSource.${source}`, lang);
    const pool = t('dialogue.approval.artist.nearMissReason.variants', lang, {
      details: expectedDetails,
      source: sourceText,
    });
    assert.equal(pool.length, 7);
    const picked = formatNearMissReason({ gates, source, lang });
    assert.ok(pool.includes(picked), `unexpected ${lang} near-miss reason: ${picked}`);
    assert.equal(formatNearMissReason({ gates, source, lang, index: 0 }), pool[0]);
    assert.ok(picked.includes(expectedDetails));
  }
});
