/**
 * models/WhitelistSupAutoState.js
 * Per-support progress and rejection-cooldown tracking for auto-whitelist
 * proposals. Records qualifying gates within a raid week so a proposal is
 * raised only after every gate of an eligible raid clear qualifies, and pauses
 * re-proposals after an approver rejects or skips a candidate.
 */

import mongoose from 'mongoose';

const thresholdsTenthsSchema = new mongoose.Schema({
  brand: { type: Number, required: true },
  buffAtk: { type: Number, required: true },
  identity: { type: Number, required: true },
  identityZ2: { type: Number, default: null },
}, { _id: false });

const gateProgressSchema = new mongoose.Schema({
  weekKey: { type: String, required: true },
  raid: { type: String, required: true },
  gate: { type: String, required: true },
  encounterId: { type: String, default: '' },
  source: { type: String, default: 'local' },
  tier: { type: String, enum: ['', 'pass', 'near'], default: '' },
  branch: { type: String, enum: ['', 'primary', 'alt'], default: '' },
  thresholdsTenths: { type: thresholdsTenthsSchema, default: undefined },
  shortfallHundredths: { type: Number, default: null },
  brandTenths: { type: Number, required: true },
  buffAtkTenths: { type: Number, required: true },
  identityTenths: { type: Number, required: true },
  identityZ2Tenths: { type: Number, default: null },
  logsUrl: { type: String, default: '' },
  clearedAt: { type: Date, default: null },
  deaths: { type: Number, default: undefined },
  seenAt: { type: Date, default: Date.now },
}, { _id: false });

const settledGateSchema = new mongoose.Schema({
  weekKey: { type: String, required: true },
  raid: { type: String, required: true },
  gate: { type: String, required: true },
  seenAt: { type: Date, default: Date.now },
}, { _id: false });

const unansweredGateSchema = new mongoose.Schema({
  gate: { type: String, required: true },
  brandTenths: { type: Number, required: true },
  buffAtkTenths: { type: Number, required: true },
  identityTenths: { type: Number, required: true },
  identityZ2Tenths: { type: Number, default: null },
  logsUrl: { type: String, default: '' },
  clearedAt: { type: Date, default: undefined },
  deaths: { type: Number, default: undefined },
  tier: { type: String, enum: ['', 'pass', 'near'], default: undefined },
  branch: { type: String, enum: ['', 'primary', 'alt'], default: undefined },
  thresholdsTenths: { type: thresholdsTenthsSchema, default: undefined },
  shortfallHundredths: { type: Number, default: undefined },
}, { _id: false });

const unansweredDmMessageSchema = new mongoose.Schema({
  approverId: { type: String, default: '' },
  channelId: { type: String, default: '' },
  messageId: { type: String, default: '' },
}, { _id: false });

const unansweredProposalSchema = new mongoose.Schema({
  weekKey: { type: String, default: '' },
  raid: { type: String, required: true },
  tier: { type: String, enum: ['pass', 'near', 'black'], required: true },
  source: { type: String, enum: ['local', 'public'], default: 'local' },
  reportedByDiscordId: { type: String, default: '' },
  autoGates: { type: [unansweredGateSchema], default: [] },
  sentCount: { type: Number, required: true, min: 1 },
  firstSentAt: { type: Date, required: true },
  nextSendAt: { type: Date, required: true },
  lastDmMessages: { type: [unansweredDmMessageSchema], default: [] },
}, { _id: false });

function buildSupportAutoStateSchema() {
  return new mongoose.Schema({
    /** Lowercased canonical character name key */
    nameKey: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    className: {
      type: String,
      default: '',
      trim: true,
    },
    gateProgress: {
      type: [gateProgressSchema],
      default: [],
    },
    /** Gates settled as not-low so a partial log of the same gate cannot trigger a blacklist card */
    settledNotLowGates: {
      type: [settledGateSchema],
      default: [],
    },
    /** Active proposal lease preventing duplicate DMs on concurrent syncs */
    proposalInFlightUntil: {
      type: Date,
      default: null,
    },
    lastProposalRequestId: {
      type: String,
      default: '',
    },
    lastProposalAt: {
      type: Date,
      default: null,
    },
    /** Unanswered proposal schedule for periodic resends until decided or logs age out */
    unanswered: {
      type: unansweredProposalSchema,
      default: undefined,
    },
    /** Rejecting a proposal suppresses new proposals until this timestamp */
    rejectedUntil: {
      type: Date,
      default: null,
    },
    /** Skipping a near-miss card suppresses further near-miss cards until this timestamp (full passes still propose) */
    nearMissRejectedUntil: {
      type: Date,
      default: null,
    },
  }, {
    timestamps: true,
  });
}

const WhitelistSupAutoState = mongoose.model(
  'WhitelistSupAutoState',
  buildSupportAutoStateSchema(),
  'whitelist_sup_auto_states',
);

/** Separate state collection for auto-blacklist progress, leases, cooldowns, and resends */
export const BlacklistSupAutoState = mongoose.model(
  'BlacklistSupAutoState',
  buildSupportAutoStateSchema(),
  'blacklist_sup_auto_states',
);

export default WhitelistSupAutoState;
