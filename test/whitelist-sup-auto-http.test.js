import test from 'node:test';
import assert from 'node:assert/strict';

import { startWhitelistSupAutoHttpServer } from '../bot/services/whitelist-sup-auto/httpServer.js';

const TEST_SECRET = 'super-secret-bridge-token-123456';

test('fails closed when secret is missing or too short', () => {
  assert.equal(startWhitelistSupAutoHttpServer({
    secret: '',
    getConfig: async () => ({}),
    evaluateCandidates: async () => ({}),
  }), null);
  assert.equal(startWhitelistSupAutoHttpServer({
    secret: 'too-short',
    getConfig: async () => ({}),
    evaluateCandidates: async () => ({}),
  }), null);
});

test('enforces Bearer auth, serves health/config/evaluate, and rejects oversized or invalid payloads', async () => {
  const received = [];
  const handle = startWhitelistSupAutoHttpServer({
    secret: TEST_SECRET,
    port: 0,
    host: '127.0.0.1',
    log: { log() {}, error() {} },
    getConfig: async () => ({
      enabled: true,
      nearMissMarginTenths: 10,
      thresholds: { Paladin: { brand: 90, buffAtk: 90, identity: 60 } },
    }),
    evaluateCandidates: async (batch) => {
      received.push(batch);
      return { enabled: true, results: [{ status: 'gate_recorded' }] };
    },
  });
  const { port } = await handle.ready;
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal(await health.text(), 'ok');

    const unauth = await fetch(`${base}/internal/whitelist-sup-auto/config`);
    assert.equal(unauth.status, 401);

    const wrongAuth = await fetch(`${base}/internal/whitelist-sup-auto/config`, {
      headers: { Authorization: 'Bearer wrong-token-value-123456' },
    });
    assert.equal(wrongAuth.status, 401);

    const cfgRes = await fetch(`${base}/internal/whitelist-sup-auto/config`, {
      headers: { Authorization: `Bearer ${TEST_SECRET}` },
    });
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.nearMissMarginTenths, 10);
    assert.equal(cfg.thresholds.Paladin.identity, 60);

    const evalRes = await fetch(`${base}/internal/whitelist-sup-auto/evaluate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TEST_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        source: 'public',
        weekKey: '2026-12-02',
        isHistorical: true,
        maxHistoricalProposals: 2,
        candidates: [{ gate: 'G1' }],
      }),
    });
    assert.equal(evalRes.status, 200);
    const evalJson = await evalRes.json();
    assert.equal(evalJson.ok, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].isHistorical, true);
    assert.equal(received[0].maxHistoricalProposals, 2);

    const tooMany = await fetch(`${base}/internal/whitelist-sup-auto/evaluate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TEST_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ candidates: Array.from({ length: 65 }, () => ({})) }),
    });
    assert.equal(tooMany.status, 400);

    for (const badBody of [
      { candidates: [], maxProposals: -1 },
      { candidates: [], maxProposals: '2' },
      { candidates: [], isHistorical: true, maxHistoricalProposals: -1 },
      { candidates: [], isHistorical: true, maxHistoricalProposals: '2' },
    ]) {
      const badCap = await fetch(`${base}/internal/whitelist-sup-auto/evaluate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TEST_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(badBody),
      });
      assert.equal(badCap.status, 400);
    }
  } finally {
    await handle.stop();
  }
});

test('an oversized body gets a 413 answer, and an unknown internal path is 404 while a known one with the wrong method is 405', async () => {
  const handle = startWhitelistSupAutoHttpServer({
    secret: TEST_SECRET,
    port: 0,
    host: '127.0.0.1',
    log: { log() {}, error() {} },
    getConfig: async () => ({ enabled: true }),
    evaluateCandidates: async () => ({ enabled: true, results: [] }),
  });
  const { port } = await handle.ready;
  const base = `http://127.0.0.1:${port}`;
  const auth = { Authorization: `Bearer ${TEST_SECRET}` };
  try {
    const oversized = await fetch(`${base}/internal/whitelist-sup-auto/evaluate`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidates: [], pad: 'x'.repeat(256 * 1024) }),
    });
    assert.equal(oversized.status, 413);

    const unknown = await fetch(`${base}/internal/whitelist-sup-auto/nope`, { headers: auth });
    assert.equal(unknown.status, 404);

    const wrongMethod = await fetch(`${base}/internal/whitelist-sup-auto/evaluate`, { headers: auth });
    assert.equal(wrongMethod.status, 405);
  } finally {
    await handle.stop();
  }
});

test('GET /internal/server-status needs the Bearer secret and returns the monitor read', async () => {
  const handle = startWhitelistSupAutoHttpServer({
    secret: TEST_SECRET,
    port: 0,
    host: '127.0.0.1',
    log: { log() {}, error() {} },
    getConfig: async () => ({ enabled: true }),
    evaluateCandidates: async () => ({ enabled: true, results: [] }),
    getServerStatus: async () => ({ ok: true, server: 'Thaemine', status: 'maintenance', recoveryPending: true, down: true, stale: false, lastCheckTime: '2026-11-04T08:59:00.000Z' }),
  });
  const { port } = await handle.ready;
  const base = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(`${base}/internal/server-status`)).status, 401);
    const res = await fetch(`${base}/internal/server-status`, { headers: { Authorization: `Bearer ${TEST_SECRET}` } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, server: 'Thaemine', status: 'maintenance', recoveryPending: true, down: true, stale: false, lastCheckTime: '2026-11-04T08:59:00.000Z' });
    const post = await fetch(`${base}/internal/server-status`, { method: 'POST', headers: { Authorization: `Bearer ${TEST_SECRET}` } });
    assert.equal(post.status, 405);
  } finally {
    await handle.stop();
  }
});
