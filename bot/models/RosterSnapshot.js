/**
 * models/RosterSnapshot.js
 * Stores item level snapshots for characters to track progression over time.
 * Each document represents one character's latest known state.
 */

import mongoose from 'mongoose';
import { ACCENT_INSENSITIVE_COLLATION, CASE_INSENSITIVE_COLLATION } from './collation.js';

const rosterSnapshotSchema = new mongoose.Schema({
  /** Character name (unique per snapshot) */
  name: { type: String, required: true, trim: true },

  /** Item level at time of snapshot */
  itemLevel: { type: Number, default: 0 },

  /** Class ID from lostark.bible */
  classId: { type: String, default: '' },

  /** Combat score at time of snapshot */
  combatScore: { type: String, default: '' },

  /** The roster/account this character belongs to (main character name) */
  rosterName: { type: String, default: '', trim: true },

  /**
   * In-game server, as bible reports it (`world` in its SSR payload):
   * "Thaemine", "Elpon". Empty for snapshots written before this field
   * existed; every render site treats that as "unknown" and omits the
   * line rather than guessing.
   */
  world: { type: String, default: '', trim: true },

  /** When this snapshot was last updated */
  updatedAt: { type: Date, default: Date.now },
});

rosterSnapshotSchema.index(
  { name: 1 },
  { unique: true, collation: CASE_INSENSITIVE_COLLATION }
);

// The /la-check accent correction looks names up with the accent-insensitive
// collation; Mongo uses only an index built with the query's collation, so
// this one sits beside the unique case-insensitive index under its own name.
rosterSnapshotSchema.index(
  { name: 1 },
  { collation: ACCENT_INSENSITIVE_COLLATION, name: 'name_ci_base' }
);

rosterSnapshotSchema.index({ rosterName: 1 });

export default mongoose.model('RosterSnapshot', rosterSnapshotSchema, 'roster_snapshots');
