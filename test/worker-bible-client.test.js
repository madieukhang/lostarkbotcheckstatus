import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerBibleClient } from '../bot/services/roster/workerBibleClient.js';

// Minimal in-memory stand-in for the Mongoose ScrapeJob model. Captures
// the inserted job, exposes a helper to advance its status the way a
// real worker process would, and supports findById().lean().
function buildFakeScrapeJob({ pendingCount = 0 } = {}) {
  let stored = null;
  let initialInsert = null;
  let nextId = 1;
  const updates = [];

  return {
    // Snapshot of the document at insert time. Useful for assertions
    // about the 'pending' state even after a flipTo('done') has mutated
    // the live record.
    inserted: () => (initialInsert ? { ...initialInsert } : null),
    updates: () => [...updates],
    flipTo(state) {
      if (!stored) throw new Error('No job to flip');
      Object.assign(stored, state);
    },
    async countDocuments() {
      return pendingCount;
    },
    async create(payload) {
      stored = {
        _id: `fake-${nextId++}`,
        ...payload,
      };
      initialInsert = { ...stored };
      return stored;
    },
    async updateOne(filter, update) {
      updates.push({ filter, update });
      if (!stored || stored._id !== filter._id) return { modifiedCount: 0 };
      const allowed = filter.status?.$in || [filter.status];
      if (!allowed.includes(stored.status)) return { modifiedCount: 0 };
      Object.assign(stored, update.$set || {});
      return { modifiedCount: 1 };
    },
    findById(id) {
      return {
        async lean() {
          if (!stored || stored._id !== id) return null;
          return { ...stored };
        },
      };
    },
  };
}

test('workerBibleClient returns a Response when worker marks job done', async () => {
  const ScrapeJob = buildFakeScrapeJob();
  let nowValue = 0;
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
    now: () => nowValue,
  });

  // Schedule the worker-side completion right after the first poll.
  setTimeout(() => {
    ScrapeJob.flipTo({
      status: 'done',
      result: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: '{"ok":true}',
      },
    });
  }, 5);

  const res = await client.fetch('https://lostark.bible/character/NA/Test/__data.json');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.deepEqual(await res.json(), { ok: true });

  const inserted = ScrapeJob.inserted();
  assert.equal(inserted.url, 'https://lostark.bible/character/NA/Test/__data.json');
  assert.equal(inserted.status, 'pending');
});

test('workerBibleClient throws when worker marks job failed', async () => {
  const ScrapeJob = buildFakeScrapeJob();
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
  });

  setTimeout(() => {
    ScrapeJob.flipTo({ status: 'failed', error: 'connect ETIMEDOUT' });
  }, 5);

  await assert.rejects(
    () => client.fetch('https://lostark.bible/character/NA/Test/__data.json'),
    /Worker fetch failed: connect ETIMEDOUT/,
  );
});

test('workerBibleClient honors the caller timeoutMs hint with a buffer', async () => {
  const ScrapeJob = buildFakeScrapeJob();
  let virtualNow = 0;
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 60_000,
    // Each call to now() advances by 1 second so the polling loop hits
    // the deadline deterministically without real time passing.
    now: () => {
      virtualNow += 1_000;
      return virtualNow;
    },
  });

  await assert.rejects(
    () => client.fetch('https://lostark.bible/character/NA/Test/__data.json', { timeoutMs: 2_000 }),
    /Worker fetch timed out after 7000ms/,
  );

  const inserted = ScrapeJob.inserted();
  assert.equal(inserted.deadlineAt.toISOString(), '1970-01-01T00:00:08.000Z');
  assert.equal(ScrapeJob.updates().length, 1);
  assert.deepEqual(ScrapeJob.updates()[0].filter, {
    _id: inserted._id,
    status: { $in: ['pending', 'in_progress'] },
  });
  assert.equal(ScrapeJob.updates()[0].update.$set.status, 'cancelled');
});

test('workerBibleClient strips non-serializable options before insert', async () => {
  const ScrapeJob = buildFakeScrapeJob();
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 1_000,
  });

  setTimeout(() => {
    ScrapeJob.flipTo({
      status: 'done',
      result: { status: 204, headers: {}, body: '' },
    });
  }, 2);

  await client.fetch('https://lostark.bible/character/NA/Test/__data.json', {
    timeoutMs: 1500,
    signal: AbortSignal.timeout(99999),       // must be dropped
    allowScraperApi: true,                     // worker doesn't use it
    preferScraperApi: true,                    // ditto
    fallbackOnRateLimit: true,                 // ditto
  });

  const inserted = ScrapeJob.inserted();
  assert.deepEqual(inserted.options, { timeoutMs: 1500 });
});

test('workerBibleClient surfaces missing job (TTL expired or deleted)', async () => {
  const ScrapeJob = {
    async countDocuments() { return 0; },
    async create(payload) { return { _id: 'ghost-1', ...payload }; },
    findById() { return { async lean() { return null; } }; },
  };

  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
  });

  await assert.rejects(
    () => client.fetch('https://lostark.bible/character/NA/Ghost/__data.json'),
    /Worker job ghost-1 disappeared/,
  );
});

test('workerBibleClient fails fast when heartbeat says worker is offline', async () => {
  const ScrapeJob = buildFakeScrapeJob();
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
    getWorkerHealth: async () => ({
      online: false,
      reason: 'stale-heartbeat',
      ageMs: 45_000,
    }),
  });

  await assert.rejects(
    () => client.fetch('https://lostark.bible/character/NA/Offline/__data.json'),
    /Stronghold lookup service is offline \(stale-heartbeat; last heartbeat 45s ago\)/,
  );

  assert.equal(ScrapeJob.inserted(), null);
});

test('workerBibleClient rejects insert when pending queue is over backpressure threshold', async () => {
  // 5 pending jobs already in the queue, threshold set to 5 -> reject
  // immediately rather than wait for the worker to drain.
  const ScrapeJob = buildFakeScrapeJob({ pendingCount: 5 });
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
    backpressureThreshold: 5,
  });

  await assert.rejects(
    () => client.fetch('https://lostark.bible/character/NA/Overload/__data.json'),
    /Scraping service overloaded: 5 pending jobs \(>= 5 threshold\)/,
  );

  // No job should have been inserted because the count check ran first.
  assert.equal(ScrapeJob.inserted(), null);
});

test('workerBibleClient still inserts when pending queue is below backpressure threshold', async () => {
  // 2 pending jobs, threshold 100 (default) -> proceed normally.
  const ScrapeJob = buildFakeScrapeJob({ pendingCount: 2 });
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 1,
    defaultTimeoutMs: 5_000,
    backpressureThreshold: 100,
  });

  setTimeout(() => {
    ScrapeJob.flipTo({
      status: 'done',
      result: { status: 200, headers: {}, body: 'ok' },
    });
  }, 2);

  const res = await client.fetch('https://lostark.bible/character/NA/Fine/__data.json');
  assert.equal(res.status, 200);
  assert.ok(ScrapeJob.inserted());
});

test('workerBibleClient admits concurrent jobs without exceeding the pending threshold', async () => {
  const jobs = [];
  const controllers = Array.from({ length: 10 }, () => new AbortController());
  const ScrapeJob = {
    async countDocuments() {
      return jobs.filter((job) => job.status === 'pending').length;
    },
    async create(payload) {
      const job = { _id: `concurrent-${jobs.length + 1}`, ...payload };
      jobs.push(job);
      // Keep the insert open for one event-loop turn so concurrent callers
      // can expose a count-then-create admission race.
      await new Promise((resolve) => setImmediate(resolve));
      return job;
    },
    async updateOne(filter, update) {
      const job = jobs.find((entry) => entry._id === filter._id);
      if (!job || !filter.status.$in.includes(job.status)) return { modifiedCount: 0 };
      Object.assign(job, update.$set);
      return { modifiedCount: 1 };
    },
    findById(id) {
      return {
        async lean() {
          return jobs.find((entry) => entry._id === id) || null;
        },
      };
    },
  };
  const client = createWorkerBibleClient({
    ScrapeJob,
    pollIntervalMs: 60_000,
    defaultTimeoutMs: 60_000,
    backpressureThreshold: 5,
  });

  const requests = controllers.map((controller, index) => client.fetch(
    `https://lostark.bible/character/NA/Concurrent${index}/__data.json`,
    { signal: controller.signal },
  ));
  const outcomesPromise = Promise.allSettled(requests);
  while (jobs.length < 5) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  controllers.forEach((controller) => controller.abort(new Error('test cleanup')));
  const outcomes = await outcomesPromise;

  assert.equal(jobs.length, 5);
  assert.equal(
    outcomes.filter(({ reason }) => /Scraping service overloaded/.test(reason?.message)).length,
    5,
  );
});

test('workerBibleClient does not insert a queued request after its deadline', async () => {
  let nowValue = 0;
  let releaseCreate;
  let markCreateStarted;
  const createStarted = new Promise((resolve) => { markCreateStarted = resolve; });
  const createGate = new Promise((resolve) => { releaseCreate = resolve; });
  const jobs = [];
  const ScrapeJob = {
    async countDocuments() {
      return jobs.filter((job) => job.status === 'pending').length;
    },
    async create(payload) {
      const job = { _id: `deadline-${jobs.length + 1}`, ...payload };
      jobs.push(job);
      markCreateStarted();
      await createGate;
      return job;
    },
    async updateOne(filter, update) {
      const job = jobs.find((entry) => entry._id === filter._id);
      if (!job || !filter.status.$in.includes(job.status)) return { modifiedCount: 0 };
      Object.assign(job, update.$set);
      return { modifiedCount: 1 };
    },
  };
  const client = createWorkerBibleClient({
    ScrapeJob,
    defaultTimeoutMs: 100,
    backpressureThreshold: 10,
    now: () => nowValue,
  });
  const firstController = new AbortController();
  const firstReason = new Error('release first admission');
  const firstRequest = client.fetch('https://lostark.bible/first', {
    signal: firstController.signal,
  });
  const firstRejected = assert.rejects(firstRequest, (error) => error === firstReason);
  await createStarted;

  const queuedRequest = client.fetch('https://lostark.bible/expired-in-queue');
  const queuedRejected = assert.rejects(queuedRequest, /timed out before queue admission after 100ms/);
  nowValue = 101;
  firstController.abort(firstReason);
  releaseCreate();

  await Promise.all([firstRejected, queuedRejected]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].status, 'cancelled');
});

test('workerBibleClient rejects a pre-aborted caller before probing health or inserting a job', async () => {
  const controller = new AbortController();
  const reason = new Error('Caller phase ended');
  controller.abort(reason);
  const ScrapeJob = buildFakeScrapeJob();
  const client = createWorkerBibleClient({
    ScrapeJob, getWorkerHealth: async () => assert.fail('An aborted request must not probe health'),
  });
  await assert.rejects(client.fetch('https://lostark.bible/character/NA/Test', { signal: controller.signal }), error => error === reason);
  assert.equal(ScrapeJob.inserted(), null);
});

test('workerBibleClient does not insert if the caller aborts during the health probe', async () => {
  const controller = new AbortController();
  const ScrapeJob = buildFakeScrapeJob();
  const client = createWorkerBibleClient({
    ScrapeJob,
    getWorkerHealth: async () => { controller.abort(); return { online: true }; },
  });
  await assert.rejects(client.fetch('https://lostark.bible/character/NA/Test', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(ScrapeJob.inserted(), null);
});

test('workerBibleClient cancels a job created while its caller aborts', async t => {
  const controller = new AbortController();
  const reason = new Error('Caller phase ended during insert');
  const ScrapeJob = buildFakeScrapeJob();
  const create = ScrapeJob.create;
  t.mock.method(ScrapeJob, 'create', async payload => {
    controller.abort(reason);
    return create(payload);
  });
  t.mock.method(ScrapeJob, 'findById', () => assert.fail('An aborted caller must not poll its job'));
  const client = createWorkerBibleClient({ ScrapeJob });
  await assert.rejects(client.fetch('https://lostark.bible/character/NA/Test', { signal: controller.signal }), error => error === reason);
  assert.equal(ScrapeJob.updates()[0].update.$set.status, 'cancelled');
});

for (const workerDone of [false, true]) {
  test(`workerBibleClient interrupts polling and preserves a concurrently completed job (done=${workerDone})`, async t => {
    const controller = new AbortController();
    const reason = new Error('Caller phase ended during polling');
    const ScrapeJob = buildFakeScrapeJob();
    const findById = ScrapeJob.findById;
    let polls = 0;
    t.mock.method(ScrapeJob, 'findById', id => {
      polls++;
      setTimeout(() => {
        if (workerDone) ScrapeJob.flipTo({ status: 'done', result: { status: 200, body: 'ok' } });
        controller.abort(reason);
      }, 5);
      return findById(id);
    });
    const client = createWorkerBibleClient({ ScrapeJob, pollIntervalMs: 60_000 });
    await assert.rejects(client.fetch('https://lostark.bible/character/NA/Test', { signal: controller.signal }), error => error === reason);
    assert.equal(polls, 1);
    const stored = await findById(ScrapeJob.inserted()._id).lean();
    assert.equal(stored.status, workerDone ? 'done' : 'cancelled');
    assert.equal(ScrapeJob.updates().length, 1);
  });
}

test('the worker heartbeat is read once per few seconds, not before every fetch', async () => {
  let clock = 1_000_000;
  let reads = 0;
  const client = createWorkerBibleClient({
    ScrapeJob: {},
    now: () => clock,
    getWorkerHealth: async () => { reads += 1; return { online: false, reason: 'stale-heartbeat', ageMs: 60_000 }; },
  });
  const offline = /offline/;
  await assert.rejects(client.fetch('https://lostark.bible/a'), offline);
  clock += 2_000;
  await assert.rejects(client.fetch('https://lostark.bible/b'), offline);
  assert.equal(reads, 1, 'a second fetch within the cache window reuses the read');
  clock += 2_000;
  await assert.rejects(client.fetch('https://lostark.bible/c'), offline);
  assert.equal(reads, 2, 'a read older than the window is refreshed');
});
