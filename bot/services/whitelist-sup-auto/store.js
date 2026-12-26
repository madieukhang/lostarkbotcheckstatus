/**
 * services/whitelist-sup-auto/store.js
 * Persistence helpers for the support auto-whitelist and auto-blacklist
 * settings, one document each, and per-support rejection cooldowns.
 */

import { connectDB } from '../../db.js';
import WhitelistSupAutoConfig, {
  ALLOWED_NEAR_MISS_MARGIN_TENTHS,
  BLACKLIST_CONFIG_KEY,
  CONFIG_SINGLETON_KEY,
  DEFAULT_ALT_BRANCH,
  DEFAULT_NEAR_MISS_MARGIN_TENTHS,
  buildDefaultBlacklistThresholds,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import WhitelistSupAutoState, {
  BlacklistSupAutoState,
} from '../../models/WhitelistSupAutoState.js';
import { normalizeNameKey } from '../../utils/names.js';
import { isValidThresholdValue, normalizeSupportClassName } from './evaluator.js';

export const DEFAULT_REJECTION_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_NEAR_MISS_REJECTION_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

// Each class's stored row over that list's defaults, which also say which
// columns a class has. A missing or invalid value falls back to its default.
function normalizeThresholds(stored, defaults) {
  return Object.fromEntries(Object.entries(defaults).map(([className, row]) => [
    className,
    Object.fromEntries(Object.entries(row).map(([key, fallback]) => {
      const value = stored?.[className]?.[key];
      return [key, isValidThresholdValue(value) ? value : fallback];
    })),
  ]));
}

const normalizeAudit = (doc) => ({
  updatedByUserId: String(doc?.updatedByUserId || ''),
  updatedByTag: String(doc?.updatedByTag || ''),
  updatedAt: doc?.updatedAt || null,
});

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
 * @returns {{ enabled: boolean, nearMissMarginTenths: number, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, altBranch: { enabled: boolean, brand: number, buffAtk: number, identity: number, identityZ2: number }, updatedByUserId: string, updatedByTag: string, updatedAt: Date | null }}
 */
function normalizeWhitelistSupAutoConfig(doc) {
  return {
    enabled: doc?.enabled === true,
    nearMissMarginTenths: normalizeNearMissMarginTenths(doc?.nearMissMarginTenths),
    thresholds: normalizeThresholds(doc?.thresholds, buildDefaultSupportThresholds()),
    altBranch: normalizeAltBranch(doc?.altBranch),
    ...normalizeAudit(doc),
  };
}

/**
 * Normalize the auto-blacklist settings. The alt branch and the near-miss
 * margin that the shared schema fills in belong to the whitelist alone.
 * @param {object | null | undefined} doc
 * @returns {{ enabled: boolean, thresholds: Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>, updatedByUserId: string, updatedByTag: string, updatedAt: Date | null }}
 */
function normalizeBlacklistSupAutoConfig(doc) {
  return {
    enabled: doc?.enabled === true,
    thresholds: normalizeThresholds(doc?.thresholds, buildDefaultBlacklistThresholds()),
    ...normalizeAudit(doc),
  };
}

// The settings document of each list and how it is read back. The schema's
// defaults are the whitelist's, so a new blacklist document must not get them.
const WHITELIST_SETTINGS = Object.freeze({
  key: CONFIG_SINGLETON_KEY,
  normalize: normalizeWhitelistSupAutoConfig,
  setDefaultsOnInsert: true,
});
const BLACKLIST_SETTINGS = Object.freeze({
  key: BLACKLIST_CONFIG_KEY,
  normalize: normalizeBlacklistSupAutoConfig,
  setDefaultsOnInsert: false,
});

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

// The paths one class's form writes, after its class and values are checked.
function classThresholdChange(className, thresholds) {
  const canonical = normalizeSupportClassName(className);
  if (!canonical) throw new Error(`Unsupported support class: ${className}`);
  const hasBardZ2 = assertThresholdValues(thresholds, { allowZ2: canonical === 'Bard' });
  const keys = ['brand', 'buffAtk', 'identity', ...(hasBardZ2 ? ['identityZ2'] : [])];
  return Object.fromEntries(keys.map((key) => [`thresholds.${canonical}.${key}`, thresholds[key]]));
}

/**
 * One upsert of a list's settings document: $set carries the change and who made
 * it, and insertDefaults fill a config this write creates. A default must not
 * share a path with the change, which Mongo refuses.
 * @param {object} change - fields to set
 * @param {{ userId?: string, userTag?: string }} audit - who changed it
 * @param {object} insertDefaults - fields for a newly created config
 * @param {{ ConfigModel: object, connectDBFn: Function }} deps
 * @param {{ key: string, normalize: Function, setDefaultsOnInsert: boolean }} [settings] - the list written
 * @returns {Promise<object>} the normalized settings after the write
 */
async function updateConfig(change, audit, insertDefaults, { ConfigModel, connectDBFn }, settings = WHITELIST_SETTINGS) {
  await connectDBFn();
  const doc = await ConfigModel.findOneAndUpdate(
    { key: settings.key },
    {
      $set: {
        ...change,
        updatedByUserId: String(audit.userId || ''),
        updatedByTag: String(audit.userTag || ''),
      },
      $setOnInsert: { key: settings.key, ...insertDefaults },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: settings.setDefaultsOnInsert },
  ).lean();
  return settings.normalize(doc);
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
 * Update the integer thresholds for one support class (including optional identityZ2 for Bard).
 * @param {string} className
 * @param {{ brand: number, buffAtk: number, identity: number, identityZ2?: number }} thresholds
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
  return updateConfig(classThresholdChange(className, thresholds), audit, { enabled: false }, { ConfigModel, connectDBFn });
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
 * Load the auto-blacklist settings (its defaults, off, if not yet persisted).
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeBlacklistSupAutoConfig>>}
 */
export async function getBlacklistSupAutoConfig({
  ConfigModel = WhitelistSupAutoConfig,
  connectDBFn = connectDB,
} = {}) {
  await connectDBFn();
  return normalizeBlacklistSupAutoConfig(await ConfigModel.findOne({ key: BLACKLIST_CONFIG_KEY }).lean());
}

/**
 * Switch the auto-blacklist on or off.
 * @param {boolean} enabled
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeBlacklistSupAutoConfig>>}
 */
export async function setBlacklistSupAutoEnabled(
  enabled,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    { enabled: enabled === true },
    audit,
    { thresholds: buildDefaultBlacklistThresholds() },
    { ConfigModel, connectDBFn },
    BLACKLIST_SETTINGS,
  );
}

/**
 * Save the auto-blacklist bars of one support class (with Z2 for Bard).
 * @param {string} className
 * @param {{ brand: number, buffAtk: number, identity: number, identityZ2?: number }} thresholds
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeBlacklistSupAutoConfig>>}
 */
export async function setBlacklistClassThresholds(
  className,
  thresholds,
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    classThresholdChange(className, thresholds),
    audit,
    { enabled: false },
    { ConfigModel, connectDBFn },
    BLACKLIST_SETTINGS,
  );
}

/**
 * Put the auto-blacklist bars of all four classes back to their defaults and
 * keep the on/off switch.
 * @param {{ userId?: string, userTag?: string }} [audit]
 * @param {{ ConfigModel?: object, connectDBFn?: Function }} [deps]
 * @returns {Promise<ReturnType<typeof normalizeBlacklistSupAutoConfig>>}
 */
export async function resetBlacklistSupAutoThresholds(
  audit = {},
  { ConfigModel = WhitelistSupAutoConfig, connectDBFn = connectDB } = {},
) {
  return updateConfig(
    { thresholds: buildDefaultBlacklistThresholds() },
    audit,
    { enabled: false },
    { ConfigModel, connectDBFn },
    BLACKLIST_SETTINGS,
  );
}

async function stampCooldown(
  name,
  { now = new Date(), cooldownMs, StateModel = WhitelistSupAutoState, connectDBFn = connectDB },
  buildUpdate,
) {
  const trimmed = String(name || '').trim();
  const nameKey = normalizeNameKey(trimmed);
  if (!nameKey) return null;
  await connectDBFn();
  const until = new Date(now.getTime() + cooldownMs);
  await StateModel.findOneAndUpdate(
    { nameKey },
    {
      ...buildUpdate(trimmed, until),
      $setOnInsert: { nameKey },
    },
    { upsert: true, returnDocument: 'after' },
  );
  return until;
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
  return stampCooldown(
    name,
    { now, cooldownMs, StateModel, connectDBFn },
    (trimmed, rejectedUntil) => ({
      $set: {
        name: trimmed,
        rejectedUntil,
        proposalInFlightUntil: null,
        gateProgress: [],
      },
      $unset: { unanswered: '' },
    }),
  );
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
  return stampCooldown(
    name,
    { now, cooldownMs, StateModel, connectDBFn },
    (trimmed, nearMissRejectedUntil) => ({
      $set: {
        name: trimmed,
        nearMissRejectedUntil,
        proposalInFlightUntil: null,
      },
      $unset: { unanswered: '' },
      // Drop only near-miss gates so passing gates in other raids stay eligible for a full pass.
      $pull: { gateProgress: { tier: 'near' } },
    }),
  );
}

/**
 * Clear any pending resend schedule for a support after an approver answers
 * (approve, watchlist approve, keep existing, or add to history).
 * @param {string} name
 * @param {{ StateModel?: object, connectDBFn?: Function }} [options]
 * @returns {Promise<boolean>}
 */
export async function clearSupportAutoUnanswered(
  name,
  {
    StateModel = WhitelistSupAutoState,
    connectDBFn = connectDB,
  } = {},
) {
  const nameKey = normalizeNameKey(name);
  if (!nameKey) return false;
  await connectDBFn();
  await StateModel.updateOne(
    { nameKey },
    { $unset: { unanswered: '' } },
  );
  return true;
}

/**
 * Record a 14-day skip/rejection cooldown on the auto-blacklist state collection,
 * clearing any pending blacklist resend schedule and gate progress without
 * touching auto-whitelist state.
 * @param {string} name
 * @param {{ now?: Date, cooldownMs?: number, StateModel?: object, connectDBFn?: Function }} [options]
 * @returns {Promise<Date | null>}
 */
export async function stampBlacklistAutoRejectionCooldown(
  name,
  {
    now = new Date(),
    cooldownMs = DEFAULT_REJECTION_COOLDOWN_MS,
    StateModel = BlacklistSupAutoState,
    connectDBFn = connectDB,
  } = {},
) {
  return stampSupportAutoRejectionCooldown(name, { now, cooldownMs, StateModel, connectDBFn });
}

/**
 * Clear any pending auto-blacklist resend schedule without touching whitelist state.
 * @param {string} name
 * @param {{ StateModel?: object, connectDBFn?: Function }} [options]
 * @returns {Promise<boolean>}
 */
export async function clearBlacklistAutoUnanswered(
  name,
  {
    StateModel = BlacklistSupAutoState,
    connectDBFn = connectDB,
  } = {},
) {
  return clearSupportAutoUnanswered(name, { StateModel, connectDBFn });
}
