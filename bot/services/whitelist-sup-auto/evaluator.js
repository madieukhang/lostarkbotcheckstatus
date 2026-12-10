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
  const safe = Math.max(0, Math.trunc(Number(tenths) || 0));
  return `${Math.floor(safe / 10)}.${safe % 10}%`;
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

function evaluateBardTierTenths(rows, groupKey, tierKey, aggregationMode) {
  let num;
  let den;
  if (aggregationMode === AGGREGATION_MODE.WEIGHTED) {
    num = rows[0][groupKey][tierKey] + rows[1][groupKey][tierKey] + rows[2][groupKey][tierKey];
    den = rows[0].denom + rows[1].denom + rows[2].denom;
  } else {
    const [r0, r1, r2] = rows;
    num = (r0[groupKey][tierKey] * r1.denom * r2.denom)
      + (r1[groupKey][tierKey] * r0.denom * r2.denom)
      + (r2[groupKey][tierKey] * r0.denom * r1.denom);
    den = 3n * r0.denom * r1.denom * r2.denom;
  }
  return Number((1000n * num) / den);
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
  const b1Tenths = evaluateBardTierTenths(rows, groupKey, 'b1', aggregationMode);
  const b2Tenths = evaluateBardTierTenths(rows, groupKey, 'b2', aggregationMode);
  const b3Tenths = evaluateBardTierTenths(rows, groupKey, 'b3', aggregationMode);
  return { passed, effTenths, b1Tenths, b2Tenths, b3Tenths };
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
  const formatBreakdown = (g) => (
    `${formatTenthsPercent(g.effTenths)} [1b ${formatTenthsPercent(g.b1Tenths)} · 2b ${formatTenthsPercent(g.b2Tenths)} · 3b ${formatTenthsPercent(g.b3Tenths)}]`
  );

  return {
    ok: true,
    passed: z1.passed && z2.passed,
    z1,
    z2,
    bardBreakdown: `Z1 ${formatBreakdown(z1)} / Z2 ${formatBreakdown(z2)}`,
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
    metrics: {
      brandTenths: buffResult.metrics.brandTenths,
      buffAtkTenths: buffResult.metrics.buffAtkTenths,
      identityTenths: bardIdentity.z1.effTenths,
      identityZ2Tenths: bardIdentity.z2.effTenths,
      bardBreakdown: bardIdentity.bardBreakdown,
    },
    formatted: {
      brand: buffResult.formatted.brand,
      buffAtk: buffResult.formatted.buffAtk,
      identity: formatTenthsPercent(bardIdentity.z1.effTenths),
      identityZ2: formatTenthsPercent(bardIdentity.z2.effTenths),
    },
  };
}

function evaluateAltBranchBuffs(className, dpsRows, altBranch, options) {
  if (altBranch?.enabled !== true) return null;
  const altThresholds = {
    brand: altBranch.brand,
    buffAtk: altBranch.buffAtk,
    identity: altBranch.identity,
    ...(className === 'Bard' ? { identityZ2: altBranch.identityZ2 } : {}),
  };
  return evaluateClassSupportBuffs(className, dpsRows, altThresholds, options);
}

/**
 * Evaluate a full support encounter candidate against the shared config.
 * Passes when a gate satisfies either the class primary thresholds or (when
 * enabled) the shared high-identity alternate branch.
 * @param {object} candidate
 * @param {{ enabled: boolean, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, altBranch?: { enabled?: boolean, brand: number, buffAtk: number, identity: number, identityZ2?: number } }} config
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

  let matchedBranch = buffResult.passed ? 'primary' : null;
  if (!matchedBranch) {
    const altResult = evaluateAltBranchBuffs(
      specCheck.className,
      candidate?.dpsRows,
      config.altBranch,
      options,
    );
    if (altResult && !altResult.ok) return altResult;
    if (altResult?.passed) matchedBranch = 'alt';
  }
  if (!matchedBranch) {
    return {
      ok: false,
      reason: 'below_threshold',
      metrics: buffResult.metrics,
      formatted: buffResult.formatted,
    };
  }

  return {
    ok: true,
    passed: true,
    matchedBranch,
    raidLabel: raid.label,
    requiredGates: raid.gates,
    gate,
    supportName,
    className: specCheck.className,
    metrics: buffResult.metrics,
    formatted: buffResult.formatted,
  };
}

/**
 * Build a concise, factual reason line for an auto-whitelist proposal covering
 * all cleared gates of one raid.
 * @param {{ raidLabel: string, gates: Array<{ gate: string, brandTenths: number, buffAtkTenths: number, identityTenths: number, identityZ2Tenths?: number | null, bardBreakdown?: string }>, source: 'local'|'public' }} args
 * @returns {string}
 */
export function formatAutoWhitelistReason({ raidLabel, gates, source = 'local' }) {
  const sourceLabel = source === 'public' ? 'Public log' : 'Local log';
  const ordered = [...(gates || [])].sort((a, b) => String(a.gate).localeCompare(String(b.gate)));
  const isBard = ordered.some((entry) => entry?.bardBreakdown || entry?.identityZ2Tenths != null);
  const gateSummary = ordered
    .map((entry) => {
      const base = `${entry.gate} ${formatTenthsPercent(entry.brandTenths)}/${formatTenthsPercent(entry.buffAtkTenths)}`;
      if (entry?.bardBreakdown) {
        return `${base} · ${entry.bardBreakdown}`;
      }
      if (entry?.identityZ2Tenths != null) {
        return `${base}/${formatTenthsPercent(entry.identityTenths)}/${formatTenthsPercent(entry.identityZ2Tenths)}`;
      }
      return `${base}/${formatTenthsPercent(entry.identityTenths)}`;
    })
    .join(' · ');
  const metricHeader = isBard
    ? 'Brand/Atk · Z1/Z2 (3b-eq) avg 3 DPS'
    : 'Brand/Atk/Identity avg 3 DPS';
  return `Auto-whitelist (${sourceLabel}) · ${metricHeader} · ${raidLabel}: ${gateSummary}`;
}
