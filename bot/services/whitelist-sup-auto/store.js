/**
 * services/whitelist-sup-auto/store.js
 * Persistence helpers for the singleton support auto-whitelist config and
 * per-support rejection cooldowns.
 */

import { connectDB } from '../../db.js';
import WhitelistSupAutoConfig, {
  CONFIG_SINGLETON_KEY,
  DEFAULT_SUPPORT_THRESHOLDS,
  SUPPORT_CLASSES,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import WhitelistSupAutoState from '../../models/WhitelistSupAutoState.js';
import { normalizeNameKey } from '../../utils/names.js';
import { isValidThresholdValue, normalizeSupportClassName } from './evaluator.js';

export const DEFAULT_REJECTION_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

function normalizeThresholdRow(row) {
  return {
    brand: isValidThresholdValue(row?.brand) ? row.brand : DEFAULT_SUPPORT_THRESHOLDS.brand,
    buffAtk: isValidThresholdValue(row?.buffAtk) ? row.buffAtk : DEFAULT_SUPPORT_THRESHOLDS.buffAtk,
    identity: isValidThresholdValue(row?.identity) ? row.identity : DEFAULT_SUPPORT_THRESHOLDS.identity,
  };
}

/**
 * Normalize a persisted or missing config document into a complete plain object.
 * @param {object | null | undefined} doc
 * @returns {{ enabled: boolean, thresholds: Record<string, { brand: number, buffAtk: number, identity: number }>, updatedByUserId: string, updatedByTag: string, updatedAt: Date | null }}
 */
export function normalizeWhitelistSupAutoConfig(doc) {
  const thresholds = {};
  for (const className of SUPPORT_CLASSES) {
    thresholds[className] = normalizeThresholdRow(doc?.thresholds?.[className]);
  }
  return {
    enabled: doc?.enabled === true,
    thresholds,
    updatedByUserId: String(doc?.updatedByUserId || ''),
    updatedByTag: String(doc?.updatedByTag || ''),
    updatedAt: doc?.updatedAt || null,
  };
}

/**
 * Whether a class threshold row matches the built-in defaults.
 * @param {{ brand: number, buffAtk: number, identity: number }} row
 * @returns {boolean}
 */
export function isDefaultThresholdRow(row) {
  return (
    row?.brand === DEFAULT_SUPPORT_THRESHOLDS.brand
    && row?.buffAtk === DEFAULT_SUPPORT_THRESHOLDS.buffAtk
    && row?.identity === DEFAULT_SUPPORT_THRESHOLDS.identity
  );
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

  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: CONFIG_SINGLETON_KEY },
    {
      $set: {
        [`thresholds.${canonical}`]: {
          brand: thresholds.brand,
          buffAtk: thresholds.buffAtk,
          identity: thresholds.identity,
        },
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
 * Reset all four support classes back to the default thresholds (90/90/60).
 * Keeps the current enabled toggle unchanged.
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
