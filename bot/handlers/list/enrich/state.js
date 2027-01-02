import { createExpiringSessionStore } from '../../../utils/expiringSessionStore.js';
import { createCooldownStore } from '../../../utils/cooldownStore.js';
import { normalizeNameKey } from '../../../utils/names.js';

const ENRICH_COOLDOWN_MS = 30 * 1000;
const SESSION_TTL_MS = 5 * 60 * 1000;

const enrichCooldown = createCooldownStore(ENRICH_COOLDOWN_MS);
const sessionStore = createExpiringSessionStore({ ttlMs: SESSION_TTL_MS });
// Sessions currently owned by an in-flight Continue, Confirm, or Cancel press.
// Kept outside the idle TTL store so a long scan cannot expire mid-run while
// still letting a second press distinguish "busy" from "expired".
const claimedSessions = new Map();

/**
 * @param {string} name Character whose scan cooldown is checked.
 * @returns {number} Remaining cooldown rounded up to seconds.
 */
export function getCooldownWaitSeconds(name) {
  return Math.ceil(enrichCooldown.remainingMs(normalizeNameKey(name)) / 1000);
}

/**
 * @param {string} name Character whose scan starts now.
 * @returns {void}
 */
export function markCooldown(name) {
  enrichCooldown.mark(normalizeNameKey(name));
}

export function createEnrichSession(payload) {
  return sessionStore.create(payload);
}

/**
 * Refresh the TTL on an existing session so a Continue-scan resume does
 * not race the 5-minute expiry that started when the original scan
 * landed. Mutates the session in-place; returns the session for chain.
 */
export function touchEnrichSession(sessionId) {
  return sessionStore.touch(sessionId);
}

/**
 * Keep a long-running Continue pass alive while the worker is active.
 * `touchEnrichSession()` only works while the session is still in the
 * map; a 10-15 minute resume can otherwise outlive the 5-minute action
 * TTL and render fresh buttons backed by an expired session.
 */
export function refreshEnrichSession(session) {
  if (!session?.sessionId) return null;
  claimedSessions.delete(session.sessionId);
  return sessionStore.refresh(session);
}

export function getEnrichSession(sessionId) {
  return sessionStore.get(sessionId);
}

export function clearEnrichSession(sessionId) {
  claimedSessions.delete(sessionId);
  sessionStore.clear(sessionId);
}

/**
 * Synchronously claim an idle session for its owner before any await.
 * A second press by the owner while another press owns the session gets
 * `busy` so it can acknowledge quietly without overwriting the card;
 * another user gets `not-owner` without disturbing the session.
 * @param {string} sessionId - the session to claim
 * @param {string} userId - Discord user id of the clicker
 * @returns {{status: 'claimed', session: object}|{status: 'busy'}|{status: 'not-owner'}|{status: 'missing'}}
 */
export function claimEnrichSession(sessionId, userId) {
  const claimed = claimedSessions.get(sessionId);
  if (claimed) {
    return claimed.callerId === userId ? { status: 'busy' } : { status: 'not-owner' };
  }
  const session = sessionStore.get(sessionId);
  if (!session) return { status: 'missing' };
  if (session.callerId !== userId) return { status: 'not-owner' };
  sessionStore.clear(sessionId);
  claimedSessions.set(sessionId, session);
  return { status: 'claimed', session };
}

/**
 * Return a still-claimed session to the idle store with a fresh TTL.
 * No-op when the session was already refreshed or cleared.
 * @param {object|null|undefined} session - session returned by `claimEnrichSession`
 * @returns {object|null}
 */
export function releaseEnrichSession(session) {
  if (!session?.sessionId || claimedSessions.get(session.sessionId) !== session) return null;
  claimedSessions.delete(session.sessionId);
  return sessionStore.refresh(session);
}
