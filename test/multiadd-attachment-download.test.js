import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadMultiaddAttachment } from '../bot/handlers/list/multiadd/attachment.js';

test('the multiadd file download has a time limit and a size limit', async (t) => {
  t.mock.method(console, 'error', () => {});
  let signal;
  t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
    signal = options.signal;
    return new Response('x'.repeat(2 * 1024 * 1024));
  });
  const result = await downloadMultiaddAttachment({ url: 'https://cdn.discordapp.com/a/file.xlsx' }, 'en');
  assert.ok(signal instanceof AbortSignal, 'the download passes an abort signal');
  assert.equal(result.ok, false, 'a body over 1 MB is refused');
});
