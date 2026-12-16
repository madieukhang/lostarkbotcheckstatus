/**
 * services/roster/workerBibleClient.js
 * Bridge from bot to the residential-IP scrape worker. Pushes jobs into
 * the ScrapeJob collection, polls until a worker fills in the response,
 * and re-hydrates a Fetch-Response-like object so callers using
 * bibleClient.fetch don't need to know the difference. Backpressure
 * gate (WORKER_QUEUE_BACKPRESSURE_THRESHOLD env, default 100) rejects
 * new inserts when the queue piles up · prevents callers from eating
 * 30s timeouts when the worker is offline.
 */

import ScrapeJobDefault, { buildUnexpiredJobFilter } from '../../models/ScrapeJob.js';
import { getWorkerHealth as getDefaultWorkerHealth } from '../worker/heartbeat.js';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_POLL_INTERVAL_MS = 500;
const DEFAULT_TIMEOUT_MS = 30_000;
// Backpressure threshold: if pending queue grows beyond this, reject
// new inserts with an explicit overload error. Tunable via env so prod
// can raise/lower without redeploy.
const DEFAULT_BACKPRESSURE_THRESHOLD = (() => {
  const raw = parseInt(process.env.WORKER_QUEUE_BACKPRESSURE_THRESHOLD, 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 100;
})();

// Convert a Mongoose-stored Map of header name -> value into a plain
// object that the Response constructor accepts.
function headersFromStored(stored) {
  if (!stored) return {};
  if (stored instanceof Map) return Object.fromEntries(stored);
  return stored;
}

const WORKER_TERMINAL_STATUS_HANDLERS = {
  done: ({ fresh }) => new Response(fresh.result?.body || null, {
    status: fresh.result?.status ?? 0,
    headers: headersFromStored(fresh.result?.headers),
  }),
  failed: ({ fresh }) => {
    throw new Error(`Worker fetch failed: ${fresh.error || 'unknown error'}`);
  },
  cancelled: ({ jobId }) => {
    throw new Error(`Worker job ${jobId} was cancelled.`);
  },
};

// Strip anything the worker cannot use or that won't survive the
// MongoDB round trip. Worker re-creates AbortSignal from timeoutMs.
function sanitizeOptions(options = {}) {
  const out = {};
  if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
    out.timeoutMs = options.timeoutMs;
  }
  return out;
}

// The heartbeat updates about every 15 s and counts as stale after 30 s, so
// reusing one read for 3 s (chosen) changes nothing a caller can notice
// while a deep scan stops reading it before each of its fetches.
const WORKER_HEALTH_CACHE_MS = 3_000;

/**
 * Wrap a heartbeat probe so reads within ttlMs share one answer, including
 * one still in flight.
 * @param {Function} probe - returns the worker health
 * @param {Function} now - clock in milliseconds
 * @param {number} ttlMs - how long one read is reused
 * @returns {Function} the cached probe
 */
function cacheHealthProbe(probe, now, ttlMs) {
  let cached = null;
  return () => {
    if (!cached || now() - cached.at >= ttlMs) {
      const read = Promise.resolve().then(probe);
      cached = { at: now(), read };
      // A failed read is not reused.
      read.catch(() => { if (cached?.read === read) cached = null; });
    }
    return cached.read;
  };
}

/**
 * Build a worker-routed bible client. Factory takes injected deps so
 * tests can pass a fake ScrapeJob model + shorter polling cadence.
 * Production singleton below the factory uses the real Mongoose model
 * and live cadence.
 * @param {object} [deps]
 * @param {object} [deps.ScrapeJob] - Mongoose model · defaults to real
 * @param {Function|null} [deps.getWorkerHealth] - heartbeat probe
 * @param {number} [deps.pollIntervalMs=500] - response-poll cadence
 * @param {number} [deps.defaultTimeoutMs=30000] - per-job ceiling
 * @param {number} [deps.backpressureThreshold] - max pending queue
 * @param {number} [deps.maxPendingAdmissions=backpressureThreshold] - max local admission waiters
 * @param {Function} [deps.now=Date.now]
 * @returns {{fetch: Function}} worker-routed fetch shim
 */
export function createWorkerBibleClient({
  ScrapeJob = ScrapeJobDefault,
  getWorkerHealth = null,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  defaultTimeoutMs = DEFAULT_TIMEOUT_MS,
  backpressureThreshold = DEFAULT_BACKPRESSURE_THRESHOLD,
  maxPendingAdmissions = backpressureThreshold,
  now = () => Date.now(),
} = {}) {
  if (!Number.isInteger(maxPendingAdmissions) || maxPendingAdmissions < 0) {
    throw new RangeError('maxPendingAdmissions must be a non-negative integer');
  }
  const readWorkerHealth = getWorkerHealth
    ? cacheHealthProbe(getWorkerHealth, now, WORKER_HEALTH_CACHE_MS)
    : null;
  let admissionActive = false;
  const pendingAdmissions = [];

  function dispatchAdmission() {
    if (admissionActive || pendingAdmissions.length === 0) return;
    const waiter = pendingAdmissions.shift();
    waiter.detach();
    admissionActive = true;
    Promise.resolve().then(waiter.admit).finally(() => {
      admissionActive = false;
      dispatchAdmission();
    }).then(waiter.resolve, waiter.reject);
  }

  function createAdmittedJob(payload, signal, deadline, timeoutMs) {
    const timeoutError = () => new Error(
      `Worker fetch timed out before queue admission after ${timeoutMs}ms.`,
    );
    const remainingMs = deadline - now();
    signal?.throwIfAborted();
    if (remainingMs <= 0) return Promise.reject(timeoutError());
    if (admissionActive && pendingAdmissions.length >= maxPendingAdmissions) {
      return Promise.reject(new Error(
        `Scraping service overloaded: ${pendingAdmissions.length} requests waiting for queue admission ` +
        `(>= ${maxPendingAdmissions} threshold). Try again in a minute.`,
      ));
    }

    const admit = async () => {
      signal?.throwIfAborted();
      if (now() >= deadline) throw timeoutError();
      const pendingCount = await ScrapeJob.countDocuments({
        status: 'pending',
        ...buildUnexpiredJobFilter(new Date(now())),
      });
      signal?.throwIfAborted();
      if (now() >= deadline) throw timeoutError();
      if (pendingCount >= backpressureThreshold) {
        throw new Error(
          `Scraping service overloaded: ${pendingCount} pending jobs ` +
          `(>= ${backpressureThreshold} threshold). Worker may be offline ` +
          `or behind. Try again in a minute.`
        );
      }
      return ScrapeJob.create(payload);
    };

    // The count and insert are one process-local admission window. MongoDB's
    // count still observes other producers, but separate bot replicas can race.
    // Remove cancelled/expired waiters immediately; an active Mongo operation
    // keeps its slot until completion so inserts remain serial and cancellable.
    return new Promise((resolve, reject) => {
      const waiter = {
        admit, resolve, reject,
        detach: () => {
          clearTimeout(waiter.timer);
          signal?.removeEventListener('abort', abort);
        },
      };
      const remove = error => {
        const index = pendingAdmissions.indexOf(waiter);
        if (index < 0) return;
        pendingAdmissions.splice(index, 1);
        waiter.detach();
        reject(error);
      };
      const abort = () => remove(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      waiter.timer = setTimeout(() => remove(timeoutError()), remainingMs);
      waiter.timer.unref?.();
      pendingAdmissions.push(waiter);
      dispatchAdmission();
    });
  }

  async function cancelJob(jobId, error) {
    try {
      await ScrapeJob.updateOne(
        { _id: jobId, status: { $in: ['pending', 'in_progress'] } },
        { $set: { status: 'cancelled', completedAt: new Date(), error } },
      );
      return '';
    } catch (err) {
      return `; cancellation failed: ${err?.message || String(err)}`;
    }
  }

  return {
    async fetch(url, options = {}) {
      const signal = options.signal;
      signal?.throwIfAborted();
      const startedAtMs = now();
      const sanitized = sanitizeOptions(options);

      if (readWorkerHealth) {
        const health = await readWorkerHealth();
        signal?.throwIfAborted();
        if (!health.online) {
          const age = Number.isFinite(health.ageMs)
            ? `; last heartbeat ${Math.round(health.ageMs / 1000)}s ago`
            : '';
          throw new Error(
            `Stronghold lookup service is offline (${health.reason || 'unknown'}${age}). ` +
            'The bot owner\'s residential-IP worker is not running. Try again in a few minutes ' +
            'or ping the bot owner to start their local worker.'
          );
        }
      }

      // Bot-side timeout is the caller's hint plus a small buffer for
      // the round trip through Mongo. Persist the deadline before insert so
      // an offline worker cannot later process a request nobody is awaiting.
      const timeoutMs = sanitized.timeoutMs
        ? sanitized.timeoutMs + 5_000
        : defaultTimeoutMs;
      const deadline = startedAtMs + timeoutMs;

      const job = await createAdmittedJob({
        url,
        options: sanitized,
        status: 'pending',
        deadlineAt: new Date(deadline),
      }, signal, deadline, timeoutMs);

      let finalStatus;
      try {
        signal?.throwIfAborted();
        while (now() < deadline) {
          const fresh = await ScrapeJob.findById(job._id).lean();
          signal?.throwIfAborted();
          if (!fresh) {
            throw new Error(
              `Worker job ${job._id} disappeared (TTL expired or manually deleted).`
            );
          }
          // Status 204/205/304 disallow a non-null body; the done handler
          // coerces empty body strings to null before constructing Response.
          const terminalHandler = WORKER_TERMINAL_STATUS_HANDLERS[fresh.status];
          if (terminalHandler) return terminalHandler({ fresh, jobId: job._id });
          await sleep(pollIntervalMs, undefined, { signal });
        }

        const finalJob = await ScrapeJob.findById(job._id).lean();
        signal?.throwIfAborted();
        const finalHandler = WORKER_TERMINAL_STATUS_HANDLERS[finalJob?.status];
        if (finalHandler) return finalHandler({ fresh: finalJob, jobId: job._id });
        finalStatus = finalJob?.status || 'missing';
      } catch (err) {
        if (!signal?.aborted) throw err;
        const cancellationFailure = await cancelJob(
          job._id,
          `Caller stopped waiting: ${signal.reason?.message || String(signal.reason)}`,
        );
        if (cancellationFailure) console.warn(`[worker-client] job ${job._id}${cancellationFailure}`);
        throw signal.reason;
      }

      const cancellationFailure = await cancelJob(job._id, `Bot stopped waiting after ${timeoutMs}ms`);
      throw new Error(
        `Worker fetch timed out after ${timeoutMs}ms (job ${job._id} still ${finalStatus})${cancellationFailure}.`
      );
    },
  };
}

export const workerBibleClient = createWorkerBibleClient({
  getWorkerHealth: getDefaultWorkerHealth,
});
