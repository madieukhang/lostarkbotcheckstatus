/**
 * models/WhitelistSupAutoConfig.js
 * Singleton bot-wide configuration for automatic support whitelist proposals.
 * Shared across Local Reader and Public log sources; defaults ship OFF with
 * 90/90/60 (Brand / Atk / Identity) thresholds for all four support classes.
 */

import mongoose from 'mongoose';

export const SUPPORT_CLASSES = Object.freeze([
  'Bard',
  'Paladin',
  'Artist',
  'Valkyrie',
]);

export const DEFAULT_SUPPORT_THRESHOLDS = Object.freeze({
  brand: 90,
  buffAtk: 90,
  identity: 60,
});

// Bard has a second separate identity column (Major Chord / Z2) evaluated with
// the same effective 3-bar formula as Serenade of Courage (Z1).
export const DEFAULT_BARD_IDENTITY_Z2 = 60;

const DEFAULT_BARD_THRESHOLDS = Object.freeze({
  ...DEFAULT_SUPPORT_THRESHOLDS,
  identityZ2: DEFAULT_BARD_IDENTITY_Z2,
});

// Shared high-identity alternate pass branch across all four support classes
// (Bard uses both identity and identityZ2; other classes ignore identityZ2).
export const DEFAULT_ALT_BRANCH = Object.freeze({
  enabled: true,
  brand: 90,
  buffAtk: 90,
  identity: 80,
  identityZ2: 80,
});

export const CONFIG_SINGLETON_KEY = 'default';

// Allowed weighted shortfall margins for near-miss proposals, in tenths of a
// percentage point: 0 (Off), 10 (Tight, 1.0 pt, default), 15 (Loose, 1.5 pt).
export const DEFAULT_NEAR_MISS_MARGIN_TENTHS = 10;
export const ALLOWED_NEAR_MISS_MARGIN_TENTHS = Object.freeze([0, 10, 15]);

/**
 * Build a fresh default threshold map keyed by support class name.
 * @returns {Record<string, { brand: number, buffAtk: number, identity: number, identityZ2?: number }>}
 */
export function buildDefaultSupportThresholds() {
  return Object.fromEntries(
    SUPPORT_CLASSES.map((className) => [
      className,
      className === 'Bard'
        ? { ...DEFAULT_BARD_THRESHOLDS }
        : { ...DEFAULT_SUPPORT_THRESHOLDS },
    ]),
  );
}

const thresholdSchema = new mongoose.Schema({
  brand: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.brand },
  buffAtk: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.buffAtk },
  identity: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.identity },
}, { _id: false });

const bardThresholdSchema = new mongoose.Schema({
  brand: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.brand },
  buffAtk: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.buffAtk },
  identity: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.identity },
  identityZ2: { type: Number, min: 0, max: 100, default: DEFAULT_BARD_IDENTITY_Z2 },
}, { _id: false });

const altBranchSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: DEFAULT_ALT_BRANCH.enabled },
  brand: { type: Number, min: 0, max: 100, default: DEFAULT_ALT_BRANCH.brand },
  buffAtk: { type: Number, min: 0, max: 100, default: DEFAULT_ALT_BRANCH.buffAtk },
  identity: { type: Number, min: 0, max: 100, default: DEFAULT_ALT_BRANCH.identity },
  identityZ2: { type: Number, min: 0, max: 100, default: DEFAULT_ALT_BRANCH.identityZ2 },
}, { _id: false });

const whitelistSupAutoConfigSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    default: CONFIG_SINGLETON_KEY,
  },
  enabled: {
    type: Boolean,
    default: false,
  },
  /** Opt-in post-proposal Party Buffs screenshot capture (off by default to protect server RAM). */
  captureEvidence: {
    type: Boolean,
    default: false,
  },
  thresholds: {
    Bard: { type: bardThresholdSchema, default: () => ({ ...DEFAULT_BARD_THRESHOLDS }) },
    Paladin: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
    Artist: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
    Valkyrie: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
  },
  altBranch: {
    type: altBranchSchema,
    default: () => ({ ...DEFAULT_ALT_BRANCH }),
  },
  nearMissMarginTenths: {
    type: Number,
    enum: ALLOWED_NEAR_MISS_MARGIN_TENTHS,
    default: DEFAULT_NEAR_MISS_MARGIN_TENTHS,
  },
  updatedByUserId: { type: String, default: '' },
  updatedByTag: { type: String, default: '' },
}, {
  timestamps: true,
});

export default mongoose.model(
  'WhitelistSupAutoConfig',
  whitelistSupAutoConfigSchema,
  'whitelist_sup_auto_configs',
);
