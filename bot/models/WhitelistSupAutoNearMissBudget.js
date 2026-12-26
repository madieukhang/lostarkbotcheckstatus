/**
 * models/WhitelistSupAutoNearMissBudget.js
 * Server-wide daily counter for near-miss auto-whitelist proposals, keyed by
 * Vietnam calendar day (UTC+7, YYYY-MM-DD). Auto-expires after 7 days.
 */

import mongoose from 'mongoose';

export const DEFAULT_NEAR_MISS_DAILY_CAP = 5;
export const DEFAULT_BLACKLIST_DAILY_CAP = 5;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const BUDGET_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Format a timestamp into its Vietnam calendar day key (`YYYY-MM-DD`, UTC+7).
 * @param {Date} [now]
 * @returns {string}
 */
export function formatVnDayKey(now = new Date()) {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function buildDailyBudgetSchema() {
  return new mongoose.Schema({
    dayKey: {
      type: String,
      required: true,
      unique: true,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: BUDGET_TTL_SECONDS,
    },
  });
}

const WhitelistSupAutoNearMissBudget = mongoose.model(
  'WhitelistSupAutoNearMissBudget',
  buildDailyBudgetSchema(),
  'whitelist_sup_auto_near_miss_budgets',
);

/** Separate daily counter collection for auto-blacklist proposals (max 5/VN day) */
export const BlacklistSupAutoBudget = mongoose.model(
  'BlacklistSupAutoBudget',
  buildDailyBudgetSchema(),
  'blacklist_sup_auto_budgets',
);

export default WhitelistSupAutoNearMissBudget;
