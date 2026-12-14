/**
 * services/whitelist-sup-auto/httpServer.js
 * Minimal zero-dependency Node HTTP server exposing authenticated internal
 * endpoints for RaidManage to query shared auto-whitelist config and submit
 * extracted support buff candidates. Fails closed when INTERNAL_API_SECRET is
 * unset or shorter than 16 characters.
 */

import crypto from 'node:crypto';
import http from 'node:http';

const MIN_SECRET_LENGTH = 16;
const MAX_BODY_BYTES = 64 * 1024;
// Read-only monitor state for RaidManage, behind the same Bearer secret.
const SERVER_STATUS_PATH = '/internal/server-status';
// An oversized body is read and dropped up to this many times the limit, so
// the 413 answer reaches the client; past it the socket is cut (chosen).
const DRAIN_LIMIT_FACTOR = 16;
const MAX_EVIDENCE_BYTES = 6 * 1024 * 1024;
const MAX_CANDIDATES_PER_BATCH = 64;
const DEFAULT_SHUTDOWN_GRACE_MS = 5_000;
const DEFAULT_HEADERS_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PROPOSAL_EVIDENCE_PATH = /^\/internal\/whitelist-sup-auto\/proposals\/([a-zA-Z0-9-]{8,64})\/evidence$/;

const BASE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
});

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function isAuthorized(req, expectedSecret) {
  const header = String(req.headers?.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const provided = match[1].trim();
  if (!provided) return false;
  return crypto.timingSafeEqual(sha256(provided), sha256(expectedSecret));
}

function sendJson(res, status, payload) {
  res.writeHead(status, BASE_HEADERS);
  res.end(JSON.stringify(payload));
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    const tooLarge = () => Object.assign(new Error('request body too large'), { status: 413 });

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes * DRAIN_LIMIT_FACTOR) {
        settled = true;
        reject(tooLarge());
        req.destroy();
        return;
      }
      if (totalBytes <= maxBytes) chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (totalBytes > maxBytes) reject(tooLarge());
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const raw = (await readRawBody(req, maxBytes)).toString('utf8').trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const err = new Error('invalid JSON body');
    err.status = 400;
    throw err;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('JSON object body required');
    err.status = 400;
    throw err;
  }
  return parsed;
}

/**
 * Start the internal HTTP server for auto-whitelist bridge calls.
 * Returns null if `secret` is missing or shorter than 16 characters.
 * @param {object} options
 * @param {string} options.secret - shared Bearer secret (min 16 chars)
 * @param {number} [options.port=0] - port to bind (0 selects ephemeral port in tests)
 * @param {string} [options.host='0.0.0.0']
 * @param {Function} options.getConfig - returns current shared config
 * @param {Function} options.evaluateCandidates - processes candidate batch
 * @param {Function} [options.getServerStatus] - the monitor's server read for
 *   GET /internal/server-status; without it that path is 404
 * @param {Console} [options.log=console]
 * @param {number} [options.shutdownGraceMs=5000]
 * @returns {{ server: http.Server, ready: Promise<{ port: number }>, stop: () => Promise<void> } | null}
 */
export function startWhitelistSupAutoHttpServer({
  secret,
  port = 3000,
  host = '0.0.0.0',
  getConfig,
  evaluateCandidates,
  attachProposalEvidence = null,
  getServerStatus = null,
  log = console,
  shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS,
} = {}) {
  const trimmedSecret = String(secret || '').trim();
  if (trimmedSecret.length < MIN_SECRET_LENGTH) {
    return null;
  }
  if (typeof getConfig !== 'function' || typeof evaluateCandidates !== 'function') {
    throw new Error('[whitelist-sup-auto/http] getConfig and evaluateCandidates are required');
  }

  async function handleConfig(_req, res) {
    const cfg = await getConfig();
    sendJson(res, 200, {
      ok: true,
      enabled: cfg.enabled,
      captureEvidence: cfg.captureEvidence === true,
      nearMissMarginTenths: cfg.nearMissMarginTenths,
      thresholds: cfg.thresholds,
      altBranch: cfg.altBranch,
    });
  }

  async function handleEvaluate(req, res) {
    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (err) {
      sendJson(res, err.status || 400, { ok: false, error: err.message || 'bad_body' });
      return;
    }
    if (!Array.isArray(body.candidates) || body.candidates.length > MAX_CANDIDATES_PER_BATCH) {
      sendJson(res, 400, {
        ok: false,
        error: `candidates array required (max ${MAX_CANDIDATES_PER_BATCH})`,
      });
      return;
    }
    const isValidOptionalCap = (value) => value === undefined
      || value === null
      || (Number.isInteger(value) && value >= 0);
    if (!isValidOptionalCap(body.maxProposals)) {
      sendJson(res, 400, { ok: false, error: 'maxProposals must be a non-negative integer' });
      return;
    }
    if (!isValidOptionalCap(body.maxHistoricalProposals)) {
      sendJson(res, 400, { ok: false, error: 'maxHistoricalProposals must be a non-negative integer' });
      return;
    }
    const outcome = await evaluateCandidates({
      source: body.source,
      weekKey: body.weekKey,
      isHistorical: body.isHistorical === true,
      reportedByDiscordId: body.reportedByDiscordId,
      maxProposals: body.maxProposals,
      maxHistoricalProposals: body.maxHistoricalProposals,
      candidates: body.candidates,
    });
    sendJson(res, 200, { ok: true, ...outcome });
  }

  async function handleProposalEvidence(req, res, match) {
    if (typeof attachProposalEvidence !== 'function') {
      sendJson(res, 501, { ok: false, error: 'evidence_upload_not_configured' });
      return;
    }
    let buffer;
    try {
      buffer = await readRawBody(req, MAX_EVIDENCE_BYTES);
    } catch (err) {
      sendJson(res, err.status || 400, { ok: false, error: err.message || 'bad_body' });
      return;
    }
    if (buffer.length < PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      sendJson(res, 400, { ok: false, error: 'valid PNG body required' });
      return;
    }
    const requestId = match[1];
    const outcome = await attachProposalEvidence({
      requestId,
      buffer,
      filename: `sup-buffs-${requestId.slice(0, 8)}.png`,
    });
    sendJson(res, outcome?.ok === false ? 503 : 200, outcome || { ok: false, status: 'failed' });
  }

  const internalRoutes = [
    ...(typeof getServerStatus === 'function' ? [{
      method: 'GET',
      match: (pathname) => (pathname === SERVER_STATUS_PATH ? true : null),
      handle: async (_req, res) => sendJson(res, 200, await getServerStatus()),
    }] : []),
    {
      method: 'GET',
      match: (pathname) => (pathname === '/internal/whitelist-sup-auto/config' ? true : null),
      handle: handleConfig,
    },
    {
      method: 'POST',
      match: (pathname) => (pathname === '/internal/whitelist-sup-auto/evaluate' ? true : null),
      handle: handleEvaluate,
    },
    {
      method: 'POST',
      match: (pathname) => PROPOSAL_EVIDENCE_PATH.exec(pathname),
      handle: handleProposalEvidence,
    },
  ];

  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
        res.writeHead(200, {
          'X-Content-Type-Options': 'nosniff',
          'Content-Type': 'text/plain; charset=utf-8',
        });
        res.end('ok');
        return;
      }

      if (!pathname.startsWith('/internal/whitelist-sup-auto/') && pathname !== SERVER_STATUS_PATH) {
        sendJson(res, 404, { ok: false, error: 'not_found' });
        return;
      }

      if (!isAuthorized(req, trimmedSecret)) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }

      const pathRoutes = internalRoutes
        .map((route) => ({ route, matched: route.match(pathname) }))
        .filter((entry) => entry.matched);
      const hit = pathRoutes.find((entry) => entry.route.method === req.method);
      if (hit) {
        await hit.route.handle(req, res, hit.matched);
        return;
      }

      // A known path with another method is 405; an unknown path is 404.
      sendJson(res, pathRoutes.length > 0 ? 405 : 404, {
        ok: false,
        error: pathRoutes.length > 0 ? 'method_not_allowed' : 'not_found',
      });
    } catch (err) {
      log.error('[whitelist-sup-auto/http] handler failed:', err?.message || err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'internal_error' });
      }
    }
  });

  server.headersTimeout = DEFAULT_HEADERS_TIMEOUT_MS;
  server.requestTimeout = DEFAULT_REQUEST_TIMEOUT_MS;

  let settled = false;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  server.on('error', (err) => {
    if (!settled) {
      settled = true;
      rejectReady(err);
      return;
    }
    log.error('[whitelist-sup-auto/http] server error:', err?.message || err);
  });

  server.listen(port, host, () => {
    const addr = server.address();
    const actualPort = addr && typeof addr === 'object' ? addr.port : port;
    settled = true;
    log.log?.(`[whitelist-sup-auto/http] listening on ${host}:${actualPort}`);
    resolveReady({ port: actualPort });
  });

  let stopPromise = null;
  return {
    server,
    ready,
    stop() {
      if (stopPromise) return stopPromise;
      if (!server.listening) return Promise.resolve();
      stopPromise = new Promise((resolve, reject) => {
        let forceTimer = null;
        const finish = (err) => {
          if (forceTimer) clearTimeout(forceTimer);
          if (err) reject(err);
          else resolve();
        };
        try {
          server.close(finish);
          server.closeIdleConnections?.();
          forceTimer = setTimeout(() => {
            server.closeAllConnections?.();
          }, shutdownGraceMs);
          forceTimer.unref?.();
        } catch (err) {
          finish(err);
        }
      });
      return stopPromise;
    },
  };
}
