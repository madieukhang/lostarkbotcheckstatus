import { createExpiringSessionStore } from '../../../utils/expiringSessionStore.js';
import { createCooldownStore } from '../../../utils/cooldownStore.js';
import { normalizeNameKey } from '../../../utils/names.js';

const ENRICH_COOLDOWN_MS = 30 * 1000;
const SESSION_TTL_MS = 5 * 60 * 1000;

const enrichCooldown = createCooldownStore(ENRICH_COOLDOWN_MS);
const sessionStore = createExpiringSessionStore({ ttlMs: SESSION_TTL_MS });
// Sessions currently owned by an in-flight Continue, Confirm, or Cancel press.
// Each claim stores a fresh `{ session }` handle outside the idle TTL store so
// a long scan cannot expire mid-run, a second press sees "busy" instead of
// "expired", and a finished press's `finally` can never release a newer claim.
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
 * @returns {{status: 'claimed', session: object, claim: {session: object}}|{status: 'busy'}|{status: 'not-owner'}|{status: 'missing'}}
 */
export function claimEnrichSession(sessionId, userId) {
  const claimed = claimedSessions.get(sessionId);
  if (claimed) {
    return claimed.session.callerId === userId ? { status: 'busy' } : { status: 'not-owner' };
  }
  const session = sessionStore.get(sessionId);
  if (!session) return { status: 'missing' };
  if (session.callerId !== userId) return { status: 'not-owner' };
  sessionStore.clear(sessionId);
  const claim = { session };
  claimedSessions.set(sessionId, claim);
  return { status: 'claimed', session, claim };
}

/**
 * Return a still-claimed session to the idle store with a fresh TTL.
 * No-op unless `claim` is still the active handle for its session.
 * @param {{session: object}|null|undefined} claim - handle returned by `claimEnrichSession`
 * @returns {object|null}
 */
export function releaseEnrichSession(claim) {
  const sessionId = claim?.session?.sessionId;
  if (!sessionId || claimedSessions.get(sessionId) !== claim) return null;
  claimedSessions.delete(sessionId);
  return sessionStore.refresh(claim.session);
}
