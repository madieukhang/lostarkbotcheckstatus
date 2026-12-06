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

export const CONFIG_SINGLETON_KEY = 'default';

/**
 * Build a fresh default threshold map keyed by support class name.
 * @returns {Record<string, { brand: number, buffAtk: number, identity: number }>}
 */
export function buildDefaultSupportThresholds() {
  return Object.fromEntries(
    SUPPORT_CLASSES.map((className) => [className, { ...DEFAULT_SUPPORT_THRESHOLDS }]),
  );
}

const thresholdSchema = new mongoose.Schema({
  brand: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.brand },
  buffAtk: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.buffAtk },
  identity: { type: Number, min: 0, max: 100, default: DEFAULT_SUPPORT_THRESHOLDS.identity },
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
  thresholds: {
    Bard: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
    Paladin: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
    Artist: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
    Valkyrie: { type: thresholdSchema, default: () => ({ ...DEFAULT_SUPPORT_THRESHOLDS }) },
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
