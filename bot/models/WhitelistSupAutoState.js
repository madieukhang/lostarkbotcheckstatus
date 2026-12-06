/**
 * models/WhitelistSupAutoState.js
 * Per-support progress and rejection-cooldown tracking for auto-whitelist
 * proposals. Records qualifying gates within a raid week so a proposal is
 * raised only after every gate of one Hard/NM raid clear passes, and pauses
 * re-proposals after an approver rejects a candidate.
 */

import mongoose from 'mongoose';

const gateProgressSchema = new mongoose.Schema({
  weekKey: { type: String, required: true },
  raid: { type: String, required: true },
  gate: { type: String, required: true },
  encounterId: { type: String, default: '' },
  source: { type: String, default: 'local' },
  brandTenths: { type: Number, required: true },
  buffAtkTenths: { type: Number, required: true },
  identityTenths: { type: Number, required: true },
  identityZ2Tenths: { type: Number, default: null },
  bardBreakdown: { type: String, default: '' },
  logsUrl: { type: String, default: '' },
  seenAt: { type: Date, default: Date.now },
}, { _id: false });

const whitelistSupAutoStateSchema = new mongoose.Schema({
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
  /** Rejecting a proposal suppresses new proposals until this timestamp */
  rejectedUntil: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
});

export default mongoose.model(
  'WhitelistSupAutoState',
  whitelistSupAutoStateSchema,
  'whitelist_sup_auto_states',
);
