import { randomUUID } from 'node:crypto';

export const PENDING_APPROVAL_ACCESS = Object.freeze({
  authorized: 'authorized',
  notAuthorized: 'not_authorized',
  expired: 'expired',
  processing: 'processing',
});

const APPROVAL_LEASE_MS = 5 * 60 * 1000;

/**
 * Resolve an approver-scoped pending request without duplicating the
 * authorized lookup followed by the request-existence probe in every button
 * handler.
 */
export async function resolvePendingApprovalAccess({
  PendingApprovalModel,
  requestId,
  approverId,
  filters = {},
}) {
  if (!PendingApprovalModel) {
    throw new TypeError('resolvePendingApprovalAccess requires PendingApprovalModel');
  }

  const requestFilter = { ...filters, requestId };
  const authorizedFilter = {
    ...requestFilter,
    approverIds: approverId,
  };
  const payload = await PendingApprovalModel.findOne(authorizedFilter).lean();

  if (payload) {
    return {
      status: PENDING_APPROVAL_ACCESS.authorized,
      payload,
    };
  }

  const stillExists = await PendingApprovalModel.exists(requestFilter);
  return {
    status: stillExists
      ? PENDING_APPROVAL_ACCESS.notAuthorized
      : PENDING_APPROVAL_ACCESS.expired,
    payload: null,
  };
}

/**
 * Atomically claim a durable, renewable lease for one chosen decision. The
 * caller has already acknowledged the interaction. The lease token lives on
 * the PendingApproval document; all further writes must go through the
 * returned claim (assertOwned/complete/release) so an approval interrupted
 * after some writes is recognized instead of re-applied.
 * @param {object} options - resolvePendingApprovalAccess options
 *   (PendingApprovalModel, requestId, approverId, filters) plus:
 * @param {object} options.interaction - button interaction; the part of its
 *   custom id before `:` names the decision.
 * @param {Function} [options.now=Date.now] - test clock.
 * @param {number} [options.leaseMs=APPROVAL_LEASE_MS] - lease duration per renewal.
 * @param {number} [options.renewIntervalMs=60000] - auto-renew cadence; 0 disables.
 * @returns {Promise<object>} `{status, payload}` plus `claim`
 *   (assertOwned/complete/release) when payload is non-null; without payload,
 *   status says why (not authorized, expired or already processing).
 */
export async function claimApproval({
  interaction, now = Date.now, leaseMs = APPROVAL_LEASE_MS, renewIntervalMs = 60_000, ...options
}) {
  const { PendingApprovalModel, requestId, approverId, filters = {} } = options;
  const action = interaction.customId.split(':')[0];
  const token = randomUUID();
  // The conditional claim checks recipient access and lease state together.
  // Only unsuccessful claims need another read to explain the denial.
  const payload = await PendingApprovalModel.findOneAndUpdate({
    ...filters, requestId, approverIds: approverId,
    processingAction: { $in: [null, '', action] },
    $or: [{ processingUntil: null }, { processingUntil: { $lte: new Date(now()) } }],
  }, { $set: {
    processingAction: action, processingToken: token, processingUntil: new Date(now() + leaseMs),
  } }, { returnDocument: 'after' }).lean();
  if (!payload) {
    const current = await resolvePendingApprovalAccess(options);
    return { ...current, payload: null,
      status: current.payload ? PENDING_APPROVAL_ACCESS.processing : current.status };
  }

  let closed = false;
  let completed = false;
  let lost = false;
  let timer;
  const ownerFilter = { requestId, processingToken: token };
  const leaseLost = () => Object.assign(new Error('Approval ownership changed; retry the active decision.'), { code: 'APPROVAL_LEASE_LOST' });
  const stop = () => clearInterval(timer);
  const claim = {
    get completed() { return completed; },
    get lost() { return lost; },
    async assertOwned() {
      if (lost || closed) throw leaseLost();
      try {
        const renewed = await PendingApprovalModel.findOneAndUpdate({
          ...ownerFilter, processingUntil: { $gt: new Date(now()) },
        }, { $set: { processingUntil: new Date(now() + leaseMs) } }, { returnDocument: 'after' }).lean();
        if (!renewed) throw leaseLost();
      } catch (err) {
        lost = true;
        throw Object.assign(leaseLost(), { cause: err });
      }
    },
    async complete() {
      if (lost || closed) throw leaseLost();
      const result = await PendingApprovalModel.deleteOne({ ...ownerFilter, processingUntil: { $gt: new Date(now()) } });
      if (result.deletedCount !== 1) { lost = true; throw leaseLost(); }
      completed = true;
      closed = true;
      stop();
    },
    async release(patch = {}, { clearDecision = false } = {}) {
      stop();
      if (closed) return;
      const result = await PendingApprovalModel.updateOne(ownerFilter, {
        $set: patch,
        $unset: { processingToken: '', processingUntil: '', ...(clearDecision ? { processingAction: '' } : {}) },
      });
      if (result.matchedCount !== 1) { lost = true; throw leaseLost(); }
      closed = true;
    },
  };
  if (renewIntervalMs > 0) {
    timer = setInterval(() => {
      claim.assertOwned().catch(err => { stop(); console.warn('[approval] Lease renewal failed:', err.message); });
    }, renewIntervalMs);
    timer.unref?.();
  }
  return { status: PENDING_APPROVAL_ACCESS.authorized, payload, claim };
}

/**
 * Whether a request still waits on an approver: it exists, no decision holds
 * it and it is not in the duplicate keep or add-to-history phase. A redraw of
 * the pending card checks this right before it runs, so a card decided in the
 * meantime is not turned back into Approve and Reject buttons.
 * @param {import('mongoose').Model} PendingApprovalModel - PendingApproval model
 * @param {string} requestId - the request
 * @param {Date} [now] - clock for lease expiry
 * @returns {Promise<boolean>} true when the pending card may be drawn
 */
export async function isAwaitingDecision(PendingApprovalModel, requestId, now = new Date()) {
  return Boolean(await PendingApprovalModel.exists({
    requestId,
    processingAction: { $in: [null, ''] },
    duplicateEntryId: { $in: [null, ''] },
    $or: [{ processingUntil: null }, { processingUntil: { $lte: now } }],
  }));
}

/** Release unfinished decisions for retry; preserve their chosen action after partial writes. */
export async function runClaimedApproval(claim, execute) {
  try { return await execute(); }
  finally {
    await claim.release().catch(err => console.warn('[approval] Lease release failed:', err.message));
  }
}
