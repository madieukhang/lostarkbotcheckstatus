import test from 'node:test';
import assert from 'node:assert/strict';
import EvidenceImage from '../bot/models/EvidenceImage.js';
import { EVIDENCE_COPY_MAX_BYTES } from '../bot/utils/evidenceStore.js';
import { copyArchiveToDatabase } from '../bot/utils/imageRehost.js';

const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d', 'hex');

function makeClient(archiveHandler) {
  return {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        messages: { fetch: archiveHandler },
      }),
    },
  };
}

test('copyArchiveToDatabase downloads a live archive attachment and stores its database copy', async (t) => {
  const writes = [];
  t.mock.method(EvidenceImage, 'updateOne', async (filter, update, options) => {
    writes.push({ filter, update, options });
    return {};
  });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(PNG_BYTES, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });

  const client = makeClient(async () => ({
    attachments: { first: () => ({ url: 'https://cdn.discordapp.com/attachments/1/2/proof.png?ex=1' }) },
  }));

  const result = await copyArchiveToDatabase('m1', 'ch1', client);
  assert.deepEqual(result, { status: 'stored', error: '' });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].update.$setOnInsert.filename, 'proof.png');
  assert.equal(writes[0].update.$set.archiveMessageId, 'm1');
  assert.equal(writes[0].update.$set.archiveChannelId, 'ch1');
});

test('copyArchiveToDatabase distinguishes gone archive messages from transient probe errors', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let fetchCalled = false;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => { fetchCalled = true; return new Response(''); };

  const goneClient = makeClient(async () => {
    throw Object.assign(new Error('Unknown Message'), { code: 10008 });
  });
  const goneResult = await copyArchiveToDatabase('m-gone', 'ch1', goneClient);
  assert.deepEqual(goneResult, { status: 'gone', error: 'archive message is gone' });

  const transientClient = makeClient(async () => {
    throw new Error('socket hang up');
  });
  const transientResult = await copyArchiveToDatabase('m-err', 'ch1', transientClient);
  assert.deepEqual(transientResult, { status: 'failed', error: 'archive message could not be read' });
  assert.equal(fetchCalled, false);
});

test('copyArchiveToDatabase reports download HTTP, size-cap, and database failures', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const client = makeClient(async () => ({
    attachments: { first: () => ({ url: 'https://cdn.discordapp.com/attachments/1/2/evidence.png' }) },
  }));

  globalThis.fetch = async () => new Response('missing', { status: 404 });
  assert.deepEqual(
    await copyArchiveToDatabase('m1', 'ch1', client),
    { status: 'failed', error: 'download HTTP 404' },
  );

  globalThis.fetch = async () => new Response(PNG_BYTES, {
    status: 200,
    headers: { 'content-length': String(EVIDENCE_COPY_MAX_BYTES + 1) },
  });
  assert.deepEqual(
    await copyArchiveToDatabase('m1', 'ch1', client),
    { status: 'failed', error: 'image is over the database copy cap' },
  );

  t.mock.method(EvidenceImage, 'updateOne', async () => { throw new Error('db down'); });
  globalThis.fetch = async () => new Response(PNG_BYTES, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
  assert.deepEqual(
    await copyArchiveToDatabase('m1', 'ch1', client),
    { status: 'failed', error: 'database copy failed' },
  );
});
