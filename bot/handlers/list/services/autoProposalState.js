/**
 * handlers/list/services/autoProposalState.js
 * What an approver's answer changes in the state of the auto-list that
 * proposed the name. The whitelist and the blacklist keep their state apart,
 * so the source of the request picks the write, never the list the approver
 * chose. A request a person sent has no such state.
 */

import { autoProposalKind } from '../approvalCards.js';

// Best effort: a failed write is logged and never blocks the decision.
async function writeByKind(writes, payload, purpose) {
  const write = writes[autoProposalKind(payload)];
  if (!write) return;
  try {
    await write(payload.name);
  } catch (err) {
    console.warn(`[whitelist-sup-auto] Failed to ${purpose}:`, err?.message || err);
  }
}

/**
 * Start the rest period after an approver rejects or skips a proposal.
 * @param {object} payload - the pending request
 * @param {{ pass: Function, near: Function, black: Function }} stamps - the
 *   write of each proposal kind, called with the character name
 * @returns {Promise<void>}
 */
export function stampAutoProposalRejection(payload, stamps) {
  return writeByKind(stamps, payload, 'stamp rejection cooldown');
}

/**
 * Drop the resend schedule once a proposal has been answered.
 * @param {object} payload - the pending request
 * @param {{ white: Function, black: Function }} clears - the write of each
 *   auto-list, called with the character name
 * @returns {Promise<void>}
 */
export function clearAutoProposalSchedule(payload, { white, black }) {
  return writeByKind({ pass: white, near: white, black }, payload, 'clear unanswered resend state');
}
