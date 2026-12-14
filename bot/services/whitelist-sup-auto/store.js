/**
 * services/whitelist-sup-auto/store.js
 * Persistence helpers for the singleton support auto-whitelist config and
 * per-support rejection cooldowns.
 */

import { connectDB } from '../../db.js';
import WhitelistSupAutoConfig, {
  ALLOWED_NEAR_MISS_MARGIN_TENTHS,
  CONFIG_SINGLETON_KEY,
  DEFAULT_ALT_BRANCH,
  DEFAULT_BARD_IDENTITY_Z2,
  DEFAULT_NEAR_MISS_MARGIN_TENTHS,
  DEFAULT_SUPPORT_THRESHOLDS,
  SUPPORT_CLASSES,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import WhitelistSupAutoState from '../../models/WhitelistSupAutoState.js';
import { normalizeNameKey } from '../../utils/names.js';
import { isValidThresholdValue, normalizeSupportClassName } from './evaluator.js';

export const DEFAULT_REJECTION_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeThresholdRow(row, className) {
  const base = {
    brand: isValidThresholdValue(row?.brand) ? row.brand : DEFAULT_SUPPORT_THRESHOLDS.brand,
    buffAtk: isValidThresholdValue(row?.buffAtk) ? row.buffAtk : DEFAULT_SUPPORT_THRESHOLDS.buffAtk,
    identity: isValidThresholdValue(row?.identity) ? row.identity : DEFAULT_SUPPORT_THRESHOLDS.identity,
  };
  if (className === 'Bard') {
    base.identityZ2 = isValidThresholdValue(row?.identityZ2)
      ? row.identityZ2
      : DEFAULT_BARD_IDENTITY_Z2;
  }
  return base;
}

function normalizeAltBranch(branch) {
  return {
    enabled: branch?.enabled === undefined ? DEFAULT_ALT_BRANCH.enabled : branch.enabled === true,
    brand: isValidThresholdValue(branch?.brand) ? branch.brand : DEFAULT_ALT_BRANCH.brand,
    buffAtk: isValidThresholdValue(branch?.buffAtk) ? branch.buffAtk : DEFAULT_ALT_BRANCH.buffAtk,
    identity: isValidThresholdValue(branch?.identity) ? branch.identity : DEFAULT_ALT_BRANCH.identity,
    identityZ2: isValidThresholdValue(branch?.identityZ2) ? branch.identityZ2 : DEFAULT_ALT_BRANCH.identityZ2,
  };
}

function normalizeNearMissMarginTenths(value) {
  return typeof value === 'number' && ALLOWED_NEAR_MISS_MARGIN_TENTHS.includes(value)
    ? value
    : DEFAULT_NEAR_MISS_MARGIN_TENTHS;
}

/**
 * Normalize a persisted or missing config document into a complete plain object.
 * @param {object | null | undefined} doc
 * @returns {{ enabled: boolean, captureEvidence: boolean, nearMissMarginTenths: number, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, altBranch: { enabled: boolean, brand: number, buffAtk: number, identity: number, identityZ2: number }, updatedByUserId: string, updatedByTag: string, updatedAt: Date | null }}
 */
function normalizeWhitelistSupAutoConfig(doc) {
  const thresholds = {};
  for (const className of SUPPORT_CLASSES) {
    thresholds[className] = normalizeThresholdRow(doc?.thresholds?.[className], className);
  }
  return {
    enabled: doc?.enabled === true,
    captureEvidence: doc?.captureEvidence === true,
    nearMissMarginTenths: normalizeNearMissMarginTenths(doc?.nearMissMarginTenths),
    thresholds,
    altBranch: normalizeAltBranch(doc?.altBranch),
    updatedByUserId: String(doc?.updatedByUserId || ''),
    updatedByTag: String(doc?.updatedByTag || ''),
    updatedAt: doc?.updatedAt || null,
  };
}

const INVALID_THRESHOLDS = 'Thresholds must be whole integers between 0 and 100.';

/**
 * Throw unless brand, buffAtk, identity and, when allowed and given,
 * identityZ2 are whole numbers from 0 to 100.
 * @param {object} thresholds - submitted values
 * @param {{ allowZ2?: boolean }} [options] - whether identityZ2 is read
 * @returns {boolean} whether identityZ2 was given and checked
 */
function assertThresholdValues(thresholds, { allowZ2 = true } = {}) {
  const hasZ2 = allowZ2 && thresholds?.identityZ2 !== undefined;
  const values = [thresholds?.brand, thresholds?.buffAtk, thresholds?.identity, ...(hasZ2 ? [thresholds.identityZ2] : [])];
  if (!values.every((value) => isValidThresholdValue(value))) throw new Error(INVALID_THRESHOLDS);
  return hasZ2;
}

/**
 * One upsert of the singleton config: $set carries the change and who made
 * it, and insertDefaults fill a config this write creates. A default must not
 * share a path with the change, which Mongo refuses.
 * @param {object} change - fields to set
 * @param {{ userId?: string, userTag?: string }} audit - who changed it
 * @param {object} insertDefaults - fields for a newly created config
 * @param {{ ConfigModel: object, connectDBFn: Function }} deps
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
async function updateConfig(change, audit, insertDefaults, { ConfigModel, connectDBFn }) {
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        ...change,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: { key: CONFIG_SINGLETON_KEY, ...insertDefaults },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
}

/**
 * Load the shared auto-whitelist config (returns defaults if not yet persisted).
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function getWhitelistSupAutoConfig({
  ConfigModel = WhitelistSupAutoConfig,
  connectDBFn = connectDB,
} = {}) {
  await connectDBFn();
  const doc = await ConfigModel.findOne({ key: CONFIG_SINGLETON_KEY }).lean();
  return normalizeWhitelistSupAutoConfig(doc);
}

/**
 * Toggle the shared auto-whitelist feature on or off.
 * @param {boolean} enabled
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setWhitelistSupAutoEnabled(
  enabled,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    { enabled: enabled === true },
    audit,
    { thresholds: buildDefaultSupportThresholds() },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Toggle opt-in post-proposal support buff screenshot capture on or off.
 * Keeps the main enabled switch and thresholds unchanged.
 * @param {boolean} captureEvidence
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setWhitelistSupAutoCaptureEvidence(
  captureEvidence,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    { captureEvidence: captureEvidence === true },
    audit,
    { enabled: false, thresholds: buildDefaultSupportThresholds() },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Update the three integer thresholds for one support class.
 * @param {string} className
 * @param {{ brand: number, buffAtk: number, identity: number }} thresholds
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setSupportClassThresholds(
  className,
  thresholds,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  const canonical = normalizeSupportClassName(className);
  if (!canonical) throw new Error(`Unsupported support class: ${className}`);
  const hasBardZ2 = assertThresholdValues(thresholds, { allowZ2: canonical === 'Bard' });
  return updateConfig(
    {
      [`thresholds.${canonical}.brand`]: thresholds.brand,
      [`thresholds.${canonical}.buffAtk`]: thresholds.buffAtk,
      [`thresholds.${canonical}.identity`]: thresholds.identity,
      ...(hasBardZ2 ? { [`thresholds.${canonical}.identityZ2`]: thresholds.identityZ2 } : {}),
    },
    audit,
    { enabled: false },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Toggle the shared high-identity alternate pass branch on or off without
 * changing its numeric thresholds or the primary class thresholds.
 * @param {boolean} enabled
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setWhitelistSupAutoAltEnabled(
  enabled,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    { 'altBranch.enabled': enabled === true },
    audit,
    { enabled: false, thresholds: buildDefaultSupportThresholds() },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Update the numeric thresholds of the shared high-identity alternate branch
 * without changing its enabled toggle.
 * @param {{ brand: number, buffAtk: number, identity: number, identityZ2?: number }} thresholds
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setWhitelistSupAutoAltThresholds(
  thresholds,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  const hasZ2 = assertThresholdValues(thresholds);
  return updateConfig(
    {
      'altBranch.brand': thresholds.brand,
      'altBranch.buffAtk': thresholds.buffAtk,
      'altBranch.identity': thresholds.identity,
      ...(hasZ2 ? { 'altBranch.identityZ2': thresholds.identityZ2 } : {}),
    },
    audit,
    { enabled: false, thresholds: buildDefaultSupportThresholds() },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Update the near-miss weighted shortfall margin (0 = Off, 10 = Tight, 15 = Loose).
 * Keeps the main enabled switch and thresholds unchanged.
 * @param {number} marginTenths
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function setWhitelistSupAutoNearMissMargin(
  marginTenths,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  if (typeof marginTenths !== 'number' || !ALLOWED_NEAR_MISS_MARGIN_TENTHS.includes(marginTenths)) {
    throw new Error(`Near-miss margin must be one of ${ALLOWED_NEAR_MISS_MARGIN_TENTHS.join(', ')}.`);
  }
  return updateConfig(
    { nearMissMarginTenths: marginTenths },
    audit,
    { enabled: false, thresholds: buildDefaultSupportThresholds() },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Reset all four support classes and the shared alternate branch back to their
 * default numeric thresholds while keeping all on/off toggles unchanged.
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeWhitelistSupAutoConfig>>}
 */
export async function resetWhitelistSupAutoThresholds(
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    {
      thresholds: buildDefaultSupportThresholds(),
      'altBranch.brand': DEFAULT_ALT_BRANCH.brand,
      'altBranch.buffAtk': DEFAULT_ALT_BRANCH.buffAtk,
      'altBranch.identity': DEFAULT_ALT_BRANCH.identity,
      'altBranch.identityZ2': DEFAULT_ALT_BRANCH.identityZ2,
    },
    audit,
    { enabled: false },
    { ConfigModel, connectDBFn },
  );
}

/**
 * Record a rejection cooldown for a support after an approver rejects an
 * auto-whitelist proposal, preventing immediate re-proposals on the next sync.
 * @param {string} name
 * @param {{ now?: Date, cooldownMs?: number, StateModel?: object, connectDBFn?: Function }} [options]
 * @returns {Promise<Date | null>}
 */
export async function stampSupportAutoRejectionCooldown(
  name,
  {
    now = new Date(),
    cooldownMs = DEFAULT_REJECTION_COOLDOWN_MS,
    StateModel = WhitelistSupAutoState,
    connectDBFn = connectDB,
  } = {},
) {
  const trimmed = String(name || '').trim();
  const nameKey = normalizeNameKey(trimmed);
  if (!nameKey) return null;
  await connectDBFn();
  const rejectedUntil = new Date(now.getTime() + cooldownMs);
  await StateModel.findOneAndUpdate(
    { nameKey },
    {
      $set: {
        name: trimmed,
        rejectedUntil,
        proposalInFlightUntil: null,
        gateProgress: [],
      },
      $setOnInsert: { nameKey },
    },
    { upsert: true, returnDocument: 'after' },
  );
  return rejectedUntil;
}

/**
 * Record a near-miss-only cooldown after an approver skips a near-miss card.
 * Blocks further near-miss cards for 7 days while leaving full passes eligible.
 * @param {string} name
 * @param {{ now?: Date, cooldownMs?: number, StateModel?: object, connectDBFn?: Function }} [options]
 * @returns {Promise<Date | null>}
 */
export async function stampSupportAutoNearMissRejectionCooldown(
  name,
  {
    now = new Date(),
    cooldownMs = DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS,
    StateModel = WhitelistSupAutoState,
    connectDBFn = connectDB,
  } = {},
) {
  const trimmed = String(name || '').trim();
  const nameKey = normalizeNameKey(trimmed);
  if (!nameKey) return null;
  await connectDBFn();
  const nearMissRejectedUntil = new Date(now.getTime() + cooldownMs);
  await StateModel.findOneAndUpdate(
    { nameKey },
    {
      $set: {
        name: trimmed,
        nearMissRejectedUntil,
        proposalInFlightUntil: null,
      },
      // Drop only near-miss gates so passing gates in other raids stay eligible for a full pass (D10).
      $pull: { gateProgress: { tier: 'near' } },
      $setOnInsert: { nameKey },
    },
    { upsert: true, returnDocument: 'after' },
  );
  return nearMissRejectedUntil;
}
