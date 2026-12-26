/**
 * services/whitelist-sup-auto/evaluator.js
 * Pure evaluation logic for automatic support whitelist candidates:
 * endgame raid eligibility (Hard/NM plus Belgardin Normal), support class + spec validation,
 * exact BigInt threshold checks with zero rounding up, and integer-derived
 * truncated 1-decimal display formatting.
 */

import {
  DEFAULT_BARD_IDENTITY_Z2,
  SUPPORT_CLASSES,
} from '../../models/WhitelistSupAutoConfig.js';
import { t, tPick } from '../i18n/index.js';
import { isLowGate } from './lowBuffs.js';

export const AGGREGATION_MODE = Object.freeze({
  UNWEIGHTED: 'unweighted',
  WEIGHTED: 'weighted',
});

// Default matches Bible's observed 3-DPS average on Belgardin G2 Hard;
// switchable cleanly once a skewed-damage real log confirms weighting.
export const DEFAULT_AGGREGATION_MODE = AGGREGATION_MODE.UNWEIGHTED;

const SUPPORT_CLASS_LOOKUP = new Map(
  SUPPORT_CLASSES.map((name) => [name.toLowerCase(), name]),
);

// Anonymous Bible placeholders such as "Paladin #1" or "Bard #2".
const ANONYMOUS_NAME_PATTERN = /#\d+\s*$/;

// Known DPS engravings for classes that can play support.
const KNOWN_DPS_SPECS = new Set([
  'shining knight',
  'judgment',
  'true courage',
  'recurrence',
]);

// Positive support-spec names per support class. Every support class has a DPS
// build (and LOA Logs can record "Unknown"), so spec validation fails closed.
export const SUPPORT_SPECS_BY_CLASS = Object.freeze({
  Bard: Object.freeze(['Desperate Salvation']),
  Paladin: Object.freeze(['Blessed Aura']),
  Artist: Object.freeze(['Full Bloom']),
  Valkyrie: Object.freeze(['Liberator']),
});

const SUPPORT_SPEC_SETS = new Map(
  Object.entries(SUPPORT_SPECS_BY_CLASS).map(([className, specs]) => [
    className,
    new Set(specs.map((spec) => spec.toLowerCase())),
  ]),
);

const FRACTION_SCALE = 1_000_000_000;
const FRACTION_SCALE_BIG = 1_000_000_000n;
const MAX_FRACTION_TOLERANCE = 1.000001;

// Weighted shortfall weights scaled by 40: Brand 25% (10), AP buff 42.5% (17),
// Identity 32.5% (13). With metric gaps in tenths of a percentage point,
// 10*hB + 17*hA + 13*hI equals 400 * shortfall, compared against 40 * marginTenths.
const SHORTFALL_WEIGHT_BRAND = 10;
const SHORTFALL_WEIGHT_ATK = 17;
const SHORTFALL_WEIGHT_IDENTITY = 13;
const SHORTFALL_SCALE_PER_TENTH = 40;

const NEAR_MISS_METRIC_FIELDS = Object.freeze([
  ['brand', 'brandTenths'],
  ['buffAtk', 'buffAtkTenths'],
  ['identity', 'identityTenths'],
  ['identityZ2', 'identityZ2Tenths'],
]);

// Eligible endgame raids and their canonical LoaLogs labels + required gates:
// Hard/NM, plus Belgardin Normal. Act 4, other Normal modes, Solo, Guardian
// Raid, and Horizon Lv1/Lv2 are deliberately excluded.
const ELIGIBLE_RAID_SPECS = Object.freeze([
  { raidKey: 'kazeros', difficulties: ['hard'], label: 'Kazeros Hard', gates: ['G1', 'G2'] },
  { raidKey: 'serca', difficulties: ['hard'], label: 'Serca Hard', gates: ['G1', 'G2'] },
  { raidKey: 'serca', difficulties: ['nightmare', 'nm'], label: 'Serca NM', gates: ['G1', 'G2'] },
  { raidKey: 'horizon', difficulties: ['nightmare', 'level 3', 'lv3', 'nm'], label: 'Horizon Lv3', gates: ['G1', 'G2'] },
  { raidKey: 'belgardin', difficulties: ['normal'], label: 'Belgardin Nor', gates: ['G1', 'G2'] },
  { raidKey: 'belgardin', difficulties: ['hard'], label: 'Belgardin Hard', gates: ['G1', 'G2'] },
  { raidKey: 'belgardin', difficulties: ['nightmare', 'nm'], label: 'Belgardin NM', gates: ['G1', 'G2'] },
]);

const ELIGIBLE_RAID_MAP = new Map();
for (const spec of ELIGIBLE_RAID_SPECS) {
  for (const difficulty of spec.difficulties) {
    ELIGIBLE_RAID_MAP.set(`${spec.raidKey}::${difficulty}`, spec);
  }
}

/**
 * Resolve an incoming raidKey + difficulty pair to its eligible LoaLogs raid
 * label and required gate list, or null when ineligible (Act 4, Solo, Guardian, other Normal modes, unknown).
 * @param {string} raidKey
 * @param {string} difficulty
 * @returns {{ label: string, gates: string[] } | null}
 */
export function resolveEligibleRaid(raidKey, difficulty) {
  const rKey = String(raidKey || '').trim().toLowerCase();
  const dKey = String(difficulty || '').trim().toLowerCase();
  const spec = ELIGIBLE_RAID_MAP.get(`${rKey}::${dKey}`);
  return spec ? { label: spec.label, gates: [...spec.gates] } : null;
}

/**
 * Normalize a class name to one of the four supported support classes, or null.
 * @param {string} className
 * @returns {string | null}
 */
export function normalizeSupportClassName(className) {
  return SUPPORT_CLASS_LOOKUP.get(String(className || '').trim().toLowerCase()) || null;
}

/**
 * Check whether a character name is a non-empty real player name (not an
 * anonymous Bible placeholder like "Paladin #1").
 * @param {string} name
 * @returns {boolean}
 */
export function isRealCharacterName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed.length > 32) return false;
  if (ANONYMOUS_NAME_PATTERN.test(trimmed)) return false;
  return true;
}

/**
 * Validate whether a candidate's class + spec qualifies as a support.
 * Fails closed for all four support classes unless a positive support spec
 * matches that class (or isSupportSpec === true when no spec string is given).
 * @param {{ className: string, spec?: string, isSupportSpec?: boolean }} support
 * @returns {{ ok: boolean, className?: string, reason?: string }}
 */
export function validateSupportSpec(support) {
  const className = normalizeSupportClassName(support?.className);
  if (!className) return { ok: false, reason: 'not_support_class' };

  const specKey = String(support?.spec || '').trim().toLowerCase();
  if (specKey && KNOWN_DPS_SPECS.has(specKey)) {
    return { ok: false, reason: 'dps_spec' };
  }
  if (specKey) {
    return SUPPORT_SPEC_SETS.get(className)?.has(specKey)
      ? { ok: true, className }
      : { ok: false, reason: 'support_spec_unconfirmed' };
  }
  if (support?.isSupportSpec === true) {
    return { ok: true, className };
  }
  return { ok: false, reason: 'support_spec_unconfirmed' };
}

/**
 * Validate an integer threshold in [0, 100].
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidThresholdValue(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}

/**
 * Parse a non-negative integer into BigInt (accepts bigint, integer number, or
 * non-negative base-10 digit string). Returns null on invalid input.
 * @param {unknown} value
 * @returns {bigint | null}
 */
function parseNonNegativeBigInt(value) {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return BigInt(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    return BigInt(trimmed);
  }
  return null;
}

/**
 * Format integer tenths of a percent (e.g. 965 -> "96.5%").
 * @param {number} tenths
 * @returns {string}
 */
export function formatTenthsPercent(tenths) {
  return `${formatTenthsNumber(tenths)}%`;
}

function parseFractionToScaledBigInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > MAX_FRACTION_TOLERANCE) return null;
  const clamped = value > 1 ? 1 : value;
  return BigInt(Math.floor(clamped * FRACTION_SCALE));
}

function parsePositiveWeight(row) {
  const totalDmg = parseNonNegativeBigInt(row?.totalDmg);
  if (totalDmg !== null && totalDmg > 0n) return totalDmg;
  const dps = Number(row?.dps);
  if (!Number.isFinite(dps) || dps <= 0) return null;
  return BigInt(Math.max(1, Math.floor(dps)));
}

function isFractionDpsRow(row) {
  return row != null && (
    row.brandFraction !== undefined
    || row.buffAtkFraction !== undefined
    || row.identityFraction !== undefined
  );
}

function parseRawDpsRow(row) {
  const totalDmg = parseNonNegativeBigInt(row?.totalDmg);
  const brandDmg = parseNonNegativeBigInt(row?.brandDmg);
  const buffAtkDmg = parseNonNegativeBigInt(row?.buffAtkDmg);
  const identityDmg = parseNonNegativeBigInt(row?.identityDmg);
  if (totalDmg === null || totalDmg <= 0n) return null;
  if (brandDmg === null || buffAtkDmg === null || identityDmg === null) return null;
  if (brandDmg > totalDmg || buffAtkDmg > totalDmg || identityDmg > totalDmg) return null;
  return { kind: 'raw', totalDmg, brand: brandDmg, buffAtk: buffAtkDmg, identity: identityDmg };
}

function parseFractionDpsRow(row) {
  const weight = parsePositiveWeight(row);
  if (weight === null) return null;
  const brand = parseFractionToScaledBigInt(row?.brandFraction);
  const buffAtk = parseFractionToScaledBigInt(row?.buffAtkFraction);
  const identity = parseFractionToScaledBigInt(row?.identityFraction);
  if (brand === null || buffAtk === null || identity === null) return null;
  return { kind: 'fraction', weight, brand, buffAtk, identity };
}

function evaluateMetricExact(rows, field, threshold, aggregationMode) {
  let num;
  let den;
  if (rows[0].kind === 'fraction') {
    if (aggregationMode === AGGREGATION_MODE.WEIGHTED) {
      num = (rows[0][field] * rows[0].weight)
        + (rows[1][field] * rows[1].weight)
        + (rows[2][field] * rows[2].weight);
      den = (rows[0].weight + rows[1].weight + rows[2].weight) * FRACTION_SCALE_BIG;
    } else {
      num = rows[0][field] + rows[1][field] + rows[2][field];
      den = 3n * FRACTION_SCALE_BIG;
    }
  } else if (aggregationMode === AGGREGATION_MODE.WEIGHTED) {
    num = rows[0][field] + rows[1][field] + rows[2][field];
    den = rows[0].totalDmg + rows[1].totalDmg + rows[2].totalDmg;
  } else {
    const [r0, r1, r2] = rows;
    num = (r0[field] * r1.totalDmg * r2.totalDmg)
      + (r1[field] * r0.totalDmg * r2.totalDmg)
      + (r2[field] * r0.totalDmg * r1.totalDmg);
    den = 3n * r0.totalDmg * r1.totalDmg * r2.totalDmg;
  }
  const passed = 100n * num >= BigInt(threshold) * den;
  // Derive display tenths purely from integer math so float drift can never
  // truncate a true 90.0% to 89.9% or round 89.96% up to 90.0%.
  const tenths = Number((1000n * num) / den);
  return { passed, tenths };
}

/**
 * Evaluate 3 DPS rows (either raw integer damage or LOA Logs [0, 1] fraction
 * doubles) against integer thresholds with zero rounding up.
 * @param {Array<object>} dpsRows
 * @param {{ brand: number, buffAtk: number, identity: number }} thresholds
 * @param {{ aggregationMode?: 'unweighted'|'weighted' }} [options]
 * @returns {{ ok: boolean, passed?: boolean, reason?: string, metrics?: { brandTenths: number, buffAtkTenths: number, identityTenths: number }, formatted?: { brand: string, buffAtk: string, identity: string } }}
 */
export function evaluateSupportBuffs(
  dpsRows,
  thresholds,
  { aggregationMode = DEFAULT_AGGREGATION_MODE } = {},
) {
  if (!Array.isArray(dpsRows) || dpsRows.length !== 3) {
    return { ok: false, reason: 'invalid_party_size' };
  }
  if (
    !isValidThresholdValue(thresholds?.brand)
    || !isValidThresholdValue(thresholds?.buffAtk)
    || !isValidThresholdValue(thresholds?.identity)
  ) {
    return { ok: false, reason: 'invalid_thresholds' };
  }
  const fractionFlags = dpsRows.map(isFractionDpsRow);
  const allFraction = fractionFlags.every(Boolean);
  const allRaw = fractionFlags.every((flag) => !flag);
  if (!allFraction && !allRaw) {
    return { ok: false, reason: 'invalid_dps_damage' };
  }
  const parsed = dpsRows.map(allFraction ? parseFractionDpsRow : parseRawDpsRow);
  if (parsed.some((row) => row === null)) {
    return { ok: false, reason: 'invalid_dps_damage' };
  }

  const brand = evaluateMetricExact(parsed, 'brand', thresholds.brand, aggregationMode);
  const buffAtk = evaluateMetricExact(parsed, 'buffAtk', thresholds.buffAtk, aggregationMode);
  const identity = evaluateMetricExact(parsed, 'identity', thresholds.identity, aggregationMode);

  return {
    ok: true,
    passed: brand.passed && buffAtk.passed && identity.passed,
    metrics: {
      brandTenths: brand.tenths,
      buffAtkTenths: buffAtk.tenths,
      identityTenths: identity.tenths,
    },
    formatted: {
      brand: formatTenthsPercent(brand.tenths),
      buffAtk: formatTenthsPercent(buffAtk.tenths),
      identity: formatTenthsPercent(identity.tenths),
    },
  };
}

function parseBardZGroup(group, denom) {
  const b1 = parseNonNegativeBigInt(group?.b1 ?? 0);
  const b2 = parseNonNegativeBigInt(group?.b2 ?? 0);
  const b3 = parseNonNegativeBigInt(group?.b3 ?? 0);
  if (b1 === null || b2 === null || b3 === null) return null;
  if (b1 + b2 + b3 > denom) return null;
  return { b1, b2, b3, weighted: b1 + (2n * b2) + (3n * b3) };
}

function parseBardZRow(row) {
  const bardZ = row?.bardZ;
  if (!bardZ || typeof bardZ !== 'object') return null;
  const denom = parseNonNegativeBigInt(bardZ.effectiveDenom);
  if (denom === null || denom <= 0n) return null;
  const z1 = parseBardZGroup(bardZ.z1, denom);
  const z2 = parseBardZGroup(bardZ.z2, denom);
  if (!z1 || !z2) return null;
  return { denom, z1, z2 };
}

function evaluateBardGroupEffective(rows, groupKey, threshold, aggregationMode) {
  let effNum;
  let effDen;
  if (aggregationMode === AGGREGATION_MODE.WEIGHTED) {
    effNum = rows[0][groupKey].weighted + rows[1][groupKey].weighted + rows[2][groupKey].weighted;
    effDen = 3n * (rows[0].denom + rows[1].denom + rows[2].denom);
  } else {
    const [r0, r1, r2] = rows;
    effNum = (r0[groupKey].weighted * r1.denom * r2.denom)
      + (r1[groupKey].weighted * r0.denom * r2.denom)
      + (r2[groupKey].weighted * r0.denom * r1.denom);
    effDen = 9n * r0.denom * r1.denom * r2.denom;
  }
  const passed = 100n * effNum >= BigInt(threshold) * effDen;
  const effTenths = Number((1000n * effNum) / effDen);
  return { passed, effTenths };
}

/**
 * Evaluate Bard's Z1 (Serenade of Courage) and Z2 (Major Chord) using the
 * exact BigInt effective 3-bar formula (1/3 * 1-bar + 2/3 * 2-bar + 3-bar)
 * with zero rounding up.
 * @param {Array<{ bardZ?: { effectiveDenom: bigint|number|string, z1: { b1: bigint|number|string, b2: bigint|number|string, b3: bigint|number|string }, z2: { b1: bigint|number|string, b2: bigint|number|string, b3: bigint|number|string } } }>} dpsRows
 * @param {{ identity: number, identityZ2?: number }} thresholds
 * @param {{ aggregationMode?: 'unweighted'|'weighted' }} [options]
 * @returns {object}
 */
export function evaluateBardIdentityEffective(
  dpsRows,
  thresholds,
  { aggregationMode = DEFAULT_AGGREGATION_MODE } = {},
) {
  if (!Array.isArray(dpsRows) || dpsRows.length !== 3) {
    return { ok: false, reason: 'invalid_party_size' };
  }
  const z1Threshold = thresholds?.identity;
  const z2Threshold = thresholds?.identityZ2 ?? DEFAULT_BARD_IDENTITY_Z2;
  if (!isValidThresholdValue(z1Threshold) || !isValidThresholdValue(z2Threshold)) {
    return { ok: false, reason: 'invalid_thresholds' };
  }
  const parsed = dpsRows.map(parseBardZRow);
  if (parsed.some((row) => row === null)) {
    return { ok: false, reason: 'missing_bard_z_breakdown' };
  }

  const z1 = evaluateBardGroupEffective(parsed, 'z1', z1Threshold, aggregationMode);
  const z2 = evaluateBardGroupEffective(parsed, 'z2', z2Threshold, aggregationMode);

  return {
    ok: true,
    passed: z1.passed && z2.passed,
    z1,
    z2,
  };
}

function evaluateClassSupportBuffs(className, dpsRows, classThresholds, options) {
  if (className !== 'Bard') {
    return evaluateSupportBuffs(dpsRows, classThresholds, options);
  }

  const baseThresholds = {
    brand: classThresholds?.brand,
    buffAtk: classThresholds?.buffAtk,
    // Bard's Z1/Z2 identity is evaluated with effective 3-bar math below.
    identity: 0,
  };
  const buffResult = evaluateSupportBuffs(dpsRows, baseThresholds, options);
  if (!buffResult.ok) return buffResult;

  const bardIdentity = evaluateBardIdentityEffective(dpsRows, classThresholds, options);
  if (!bardIdentity.ok) return bardIdentity;

  return {
    ok: true,
    passed: buffResult.passed && bardIdentity.passed,
    z2Passed: bardIdentity.z2.passed,
    metrics: {
      brandTenths: buffResult.metrics.brandTenths,
      buffAtkTenths: buffResult.metrics.buffAtkTenths,
      identityTenths: bardIdentity.z1.effTenths,
      identityZ2Tenths: bardIdentity.z2.effTenths,
    },
    formatted: {
      brand: buffResult.formatted.brand,
      buffAtk: buffResult.formatted.buffAtk,
      identity: formatTenthsPercent(bardIdentity.z1.effTenths),
      identityZ2: formatTenthsPercent(bardIdentity.z2.effTenths),
    },
  };
}

function resolveAltThresholds(className, altBranch) {
  if (altBranch?.enabled !== true) return null;
  return {
    brand: altBranch.brand,
    buffAtk: altBranch.buffAtk,
    identity: altBranch.identity,
    ...(className === 'Bard' ? { identityZ2: altBranch.identityZ2 } : {}),
  };
}

function buildThresholdsTenths(className, thresholds) {
  return {
    brand: thresholds.brand * 10,
    buffAtk: thresholds.buffAtk * 10,
    identity: thresholds.identity * 10,
    ...(className === 'Bard'
      ? { identityZ2: (thresholds.identityZ2 ?? DEFAULT_BARD_IDENTITY_Z2) * 10 }
      : {}),
  };
}

function evaluateBranchShortfall(className, branchResult, thresholds, branch) {
  // Bard Z2 stays outside the weighted shortfall and must pass its own threshold.
  if (className === 'Bard' && branchResult.z2Passed !== true) return null;
  const thresholdsTenths = buildThresholdsTenths(className, thresholds);
  const hBrand = Math.max(0, thresholdsTenths.brand - branchResult.metrics.brandTenths);
  const hAtk = Math.max(0, thresholdsTenths.buffAtk - branchResult.metrics.buffAtkTenths);
  const hIdentity = Math.max(0, thresholdsTenths.identity - branchResult.metrics.identityTenths);
  const weightedScaled = (SHORTFALL_WEIGHT_BRAND * hBrand)
    + (SHORTFALL_WEIGHT_ATK * hAtk)
    + (SHORTFALL_WEIGHT_IDENTITY * hIdentity);
  return {
    branch,
    weightedScaled,
    shortfallHundredths: Math.round(weightedScaled / 4),
    thresholdsTenths,
    metricShortfallsTenths: { brand: hBrand, buffAtk: hAtk, identity: hIdentity },
  };
}

function pickCloserShortfall(primaryShortfall, altShortfall) {
  if (!primaryShortfall) return altShortfall;
  if (!altShortfall) return primaryShortfall;
  return altShortfall.weightedScaled < primaryShortfall.weightedScaled
    ? altShortfall
    : primaryShortfall;
}

/**
 * Evaluate a full support encounter candidate against the shared config.
 * Passes when a gate satisfies either the class primary thresholds or (when
 * enabled) the shared high-identity alternate branch. When neither passes and
 * `config.nearMissMarginTenths > 0`, returns `tier: 'near'` if the smaller
 * weighted shortfall across eligible branches stays within the margin.
 * @param {object} candidate
 * @param {{ enabled: boolean, nearMissMarginTenths?: number, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, altBranch?: { enabled?: boolean, brand: number, buffAtk: number, identity: number, identityZ2?: number } }} config
 * @param {{ aggregationMode?: 'unweighted'|'weighted' }} [options]
 * @returns {object}
 */
export function evaluateSupportCandidate(candidate, config, options = {}) {
  if (!config?.enabled) return { ok: false, reason: 'disabled' };
  if (candidate?.isBus === true) return { ok: false, reason: 'bus_log' };

  const raid = resolveEligibleRaid(candidate?.raidKey, candidate?.difficulty);
  if (!raid) return { ok: false, reason: 'ineligible_raid' };

  const gate = String(candidate?.gate || '').trim().toUpperCase();
  if (!raid.gates.includes(gate)) return { ok: false, reason: 'invalid_gate' };

  const supportName = String(candidate?.support?.name || '').trim();
  if (!isRealCharacterName(supportName)) return { ok: false, reason: 'anonymous_name' };

  const specCheck = validateSupportSpec(candidate?.support);
  if (!specCheck.ok) return { ok: false, reason: specCheck.reason };

  const classThresholds = config.thresholds?.[specCheck.className];
  const buffResult = evaluateClassSupportBuffs(
    specCheck.className,
    candidate?.dpsRows,
    classThresholds,
    options,
  );
  if (!buffResult.ok) return buffResult;

  // The alternate branch is read only when the class thresholds miss.
  const altThresholds = buffResult.passed
    ? null
    : resolveAltThresholds(specCheck.className, config.altBranch);
  const altResult = altThresholds
    ? evaluateClassSupportBuffs(specCheck.className, candidate?.dpsRows, altThresholds, options)
    : null;
  if (altResult && !altResult.ok) return altResult;

  const baseResult = {
    ok: true,
    raidLabel: raid.label,
    requiredGates: raid.gates,
    gate,
    supportName,
    className: specCheck.className,
    metrics: buffResult.metrics,
    formatted: buffResult.formatted,
  };

  if (buffResult.passed || altResult?.passed) {
    const matchedBranch = buffResult.passed ? 'primary' : 'alt';
    const matchedThresholds = buffResult.passed ? classThresholds : altThresholds;
    return {
      ...baseResult,
      passed: true,
      tier: 'pass',
      matchedBranch,
      thresholdsTenths: buildThresholdsTenths(specCheck.className, matchedThresholds),
      shortfallHundredths: 0,
      metricShortfallsTenths: { brand: 0, buffAtk: 0, identity: 0 },
    };
  }

  const marginTenths = typeof config?.nearMissMarginTenths === 'number'
    && Number.isInteger(config.nearMissMarginTenths)
    && config.nearMissMarginTenths > 0
    ? config.nearMissMarginTenths
    : 0;
  if (marginTenths > 0) {
    const primaryShortfall = evaluateBranchShortfall(specCheck.className, buffResult, classThresholds, 'primary');
    const altShortfall = altResult
      ? evaluateBranchShortfall(specCheck.className, altResult, altThresholds, 'alt')
      : null;
    const best = pickCloserShortfall(primaryShortfall, altShortfall);
    if (best && best.weightedScaled > 0 && best.weightedScaled <= SHORTFALL_SCALE_PER_TENTH * marginTenths) {
      return {
        ...baseResult,
        passed: false,
        tier: 'near',
        matchedBranch: best.branch,
        thresholdsTenths: best.thresholdsTenths,
        shortfallHundredths: best.shortfallHundredths,
        metricShortfallsTenths: best.metricShortfallsTenths,
      };
    }
  }

  return {
    ok: false,
    reason: 'below_threshold',
    tier: 'fail',
    metrics: buffResult.metrics,
    formatted: buffResult.formatted,
  };
}

function formatTenthsNumber(tenths) {
  const safe = Math.max(0, Math.trunc(Number(tenths) || 0));
  return `${Math.floor(safe / 10)}.${safe % 10}`;
}

function formatThresholdTenthsPercent(tenths) {
  const safe = Math.max(0, Math.trunc(Number(tenths) || 0));
  return safe % 10 === 0 ? `${Math.floor(safe / 10)}%` : `${formatTenthsNumber(safe)}%`;
}

/**
 * Pick one playful Artist-voice default reason for a near-miss proposal while
 * keeping each gate's missed metrics and gap against its evaluated threshold.
 * Used as the initial reason for both Whitelist and Watchlist picks unless an
 * approver edits it.
 * @param {{ gates?: Array<object>, source?: 'local'|'public', lang?: string, index?: number }} [args]
 * @returns {string}
 */
export function formatNearMissReason({ gates = [], source = 'local', lang = 'en', index } = {}) {
  const sourceKey = source === 'public' ? 'public' : 'local';
  const sorted = Array.isArray(gates)
    ? [...gates].sort((a, b) => String(a?.gate || '').localeCompare(String(b?.gate || '')))
    : [];
  const gateDetails = [];
  for (const gate of sorted) {
    const thresholds = gate?.thresholdsTenths;
    if (!thresholds) continue;
    const misses = [];
    for (const [metricKey, tenthsKey] of NEAR_MISS_METRIC_FIELDS) {
      const value = gate?.[tenthsKey];
      const threshold = thresholds?.[metricKey];
      if (value == null || threshold == null || value >= threshold) continue;
      const label = t(`dialogue.approval.artist.nearMissReason.metrics.${metricKey}`, lang);
      misses.push(
        `${label} ${formatTenthsPercent(value)}/${formatThresholdTenthsPercent(threshold)} (-${formatTenthsNumber(threshold - value)})`,
      );
    }
    if (misses.length > 0) {
      gateDetails.push(`${gate.gate} ${misses.join(', ')}`);
    }
  }
  const details = gateDetails.length > 0
    ? gateDetails.join('; ')
    : sorted.map((gate) => gate?.gate).filter(Boolean).join(' + ');
  const opts = Number.isInteger(index) ? { index } : {};
  return tPick('dialogue.approval.artist.nearMissReason', lang, {
    details,
    source: t(`dialogue.approval.artist.reasonSource.${sourceKey}`, lang),
  }, opts);
}

/**
 * Sanitize optional support death count forwarded by RaidManage.
 * @param {unknown} value
 * @returns {number | undefined}
 */
function sanitizeSupportDeaths(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Evaluate a support encounter candidate for auto-blacklist: at least 2 of 3
 * buffs under their minimum bar (Bard Identity counts only when both Z1 and Z2
 * are under bar), confirmed under both plain (unweighted) and damage-weighted
 * 3-DPS averages so one early-dead DPS cannot drag a good support down.
 * @param {object} candidate
 * @param {{ enabled: boolean, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }> }} config
 * @returns {object}
 */
export function evaluateBlacklistCandidate(candidate, config) {
  if (!config?.enabled) return { ok: false, reason: 'disabled' };
  if (candidate?.isBus === true) return { ok: false, reason: 'bus_log' };

  const raid = resolveEligibleRaid(candidate?.raidKey, candidate?.difficulty);
  if (!raid) return { ok: false, reason: 'ineligible_raid' };

  const gate = String(candidate?.gate || '').trim().toUpperCase();
  if (!raid.gates.includes(gate)) return { ok: false, reason: 'invalid_gate' };

  const supportName = String(candidate?.support?.name || '').trim();
  if (!isRealCharacterName(supportName)) return { ok: false, reason: 'anonymous_name' };

  const specCheck = validateSupportSpec(candidate?.support);
  if (!specCheck.ok) return { ok: false, reason: specCheck.reason };

  const classThresholds = config.thresholds?.[specCheck.className];
  const plainResult = evaluateClassSupportBuffs(
    specCheck.className,
    candidate?.dpsRows,
    classThresholds,
    { aggregationMode: AGGREGATION_MODE.UNWEIGHTED },
  );
  if (!plainResult.ok) return plainResult;

  const weightedResult = evaluateClassSupportBuffs(
    specCheck.className,
    candidate?.dpsRows,
    classThresholds,
    { aggregationMode: AGGREGATION_MODE.WEIGHTED },
  );
  if (!weightedResult.ok) return weightedResult;

  const thresholdsTenths = buildThresholdsTenths(specCheck.className, classThresholds);
  const plainLow = isLowGate({ ...plainResult.metrics, thresholdsTenths });
  const weightedLow = isLowGate({ ...weightedResult.metrics, thresholdsTenths });
  if (!plainLow || !weightedLow) {
    return {
      ok: false,
      reason: 'not_low_enough',
      raidLabel: raid.label,
      gate,
      supportName,
      className: specCheck.className,
      metrics: plainResult.metrics,
      formatted: plainResult.formatted,
    };
  }

  const deaths = sanitizeSupportDeaths(candidate?.support?.deaths);
  return {
    ok: true,
    raidLabel: raid.label,
    requiredGates: raid.gates,
    gate,
    supportName,
    className: specCheck.className,
    metrics: plainResult.metrics,
    formatted: plainResult.formatted,
    thresholdsTenths,
    ...(deaths !== undefined ? { deaths } : {}),
  };
}

/**
 * Pick one playful Artist-voice default reason for an auto-blacklist proposal
 * from the log source.
 * @param {{ source?: 'local'|'public', lang?: string, index?: number }} [args]
 * @returns {string}
 */
export function formatAutoBlacklistReason({ source = 'local', lang = 'en', index } = {}) {
  const sourceKey = source === 'public' ? 'public' : 'local';
  const opts = Number.isInteger(index) ? { index } : {};
  return tPick('dialogue.approval.artist.blackReason', lang, {
    source: t(`dialogue.approval.artist.reasonSource.${sourceKey}`, lang),
  }, opts);
}

/**
 * Pick one playful Artist-voice default reason for an auto-whitelist proposal
 * from the log source. The raid sits in its own card field and per-gate buff
 * numbers stay in the gate table; the picked line is stored once so the DM
 * card, Edit prefill, Notify broadcast and /la-check all match.
 * @param {{ source?: 'local'|'public', lang?: string, index?: number }} [args]
 * @returns {string}
 */
export function formatAutoWhitelistReason({ source = 'local', lang = 'en', index } = {}) {
  const sourceKey = source === 'public' ? 'public' : 'local';
  const opts = Number.isInteger(index) ? { index } : {};
  return tPick('dialogue.approval.artist.defaultReason', lang, {
    source: t(`dialogue.approval.artist.reasonSource.${sourceKey}`, lang),
  }, opts);
}
