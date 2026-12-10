/**
 * services/whitelist-sup-auto/store.js
 * Persistence helpers for the singleton support auto-whitelist config and
 * per-support rejection cooldowns.
 */

import { connectDB } from '../../db.js';
import WhitelistSupAutoConfig, {
  CONFIG_SINGLETON_KEY,
  DEFAULT_ALT_BRANCH,
  DEFAULT_BARD_IDENTITY_Z2,
  DEFAULT_SUPPORT_THRESHOLDS,
  SUPPORT_CLASSES,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import WhitelistSupAutoState from '../../models/WhitelistSupAutoState.js';
import { normalizeNameKey } from '../../utils/names.js';
import { isValidThresholdValue, normalizeSupportClassName } from './evaluator.js';

export const DEFAULT_REJECTION_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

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

/**
 * Normalize a persisted or missing config document into a complete plain object.
 * @param {object | null | undefined} doc
 * @returns {{ enabled: boolean, captureEvidence: boolean, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, altBranch: { enabled: boolean, brand: number, buffAtk: number, identity: number, identityZ2: number }, updatedByUserId: string, updatedByTag: string, updatedAt: Date | null }}
 */
function normalizeWhitelistSupAutoConfig(doc) {
  const thresholds = {};
  for (const className of SUPPORT_CLASSES) {
    thresholds[className] = normalizeThresholdRow(doc?.thresholds?.[className], className);
  }
  return {
    enabled: doc?.enabled === true,
    captureEvidence: doc?.captureEvidence === true,
    thresholds,
    altBranch: normalizeAltBranch(doc?.altBranch),
    updatedByUserId: String(doc?.updatedByUserId || ''),
    updatedByTag: String(doc?.updatedByTag || ''),
    updatedAt: doc?.updatedAt || null,
  };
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
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        enabled: enabled === true,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        thresholds: buildDefaultSupportThresholds(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        captureEvidence: captureEvidence === true,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        enabled: false,
        thresholds: buildDefaultSupportThresholds(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
  if (
    !isValidThresholdValue(thresholds?.brand)
    || !isValidThresholdValue(thresholds?.buffAtk)
    || !isValidThresholdValue(thresholds?.identity)
  ) {
    throw new Error('Thresholds must be whole integers between 0 and 100.');
  }
  const hasBardZ2 = canonical === 'Bard' && thresholds?.identityZ2 !== undefined;
  if (hasBardZ2 && !isValidThresholdValue(thresholds.identityZ2)) {
    throw new Error('Thresholds must be whole integers between 0 and 100.');
  }

  await connectDBFn();
  const setFields = {
    [`thresholds.${canonical}.brand`]: thresholds.brand,
    [`thresholds.${canonical}.buffAtk`]: thresholds.buffAtk,
    [`thresholds.${canonical}.identity`]: thresholds.identity,
    ...(hasBardZ2 ? { [`thresholds.${canonical}.identityZ2`]: thresholds.identityZ2 } : {}),
    updatedByUserId: String(audit.userId || ''),
    updatedByTag: String(audit.userTag || ''),
  };
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: setFields,
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        enabled: false,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        'altBranch.enabled': enabled === true,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        enabled: false,
        thresholds: buildDefaultSupportThresholds(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
  if (
    !isValidThresholdValue(thresholds?.brand)
    || !isValidThresholdValue(thresholds?.buffAtk)
    || !isValidThresholdValue(thresholds?.identity)
  ) {
    throw new Error('Thresholds must be whole integers between 0 and 100.');
  }
  const hasZ2 = thresholds?.identityZ2 !== undefined;
  if (hasZ2 && !isValidThresholdValue(thresholds.identityZ2)) {
    throw new Error('Thresholds must be whole integers between 0 and 100.');
  }

  await connectDBFn();
  const setFields = {
    'altBranch.brand': thresholds.brand,
    'altBranch.buffAtk': thresholds.buffAtk,
    'altBranch.identity': thresholds.identity,
    ...(hasZ2 ? { 'altBranch.identityZ2': thresholds.identityZ2 } : {}),
    updatedByUserId: String(audit.userId || ''),
    updatedByTag: String(audit.userTag || ''),
  };
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: setFields,
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        enabled: false,
        thresholds: buildDefaultSupportThresholds(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        thresholds: buildDefaultSupportThresholds(),
        'altBranch.brand': DEFAULT_ALT_BRANCH.brand,
        'altBranch.buffAtk': DEFAULT_ALT_BRANCH.buffAtk,
        'altBranch.identity': DEFAULT_ALT_BRANCH.identity,
        'altBranch.identityZ2': DEFAULT_ALT_BRANCH.identityZ2,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: {
        key: CONFIG_SINGLETON_KEY,
        enabled: false,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return normalizeWhitelistSupAutoConfig(doc);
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
