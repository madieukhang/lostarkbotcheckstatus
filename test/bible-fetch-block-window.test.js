import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithFallback } from '../bot/services/roster/bibleFetch.js';
import config from '../bot/config.js';

// Kept in its own file: a 403 opens the module-level direct-fetch block
// window, which would change how other fetch tests in the same process run.
test('a direct 403 falls back to ScraperAPI and sends the next call straight to it', async () => {
  const originalFetch = globalThis.fetch;
  const originalKeys = [...config.scraperApiKeys];
  const requested = [];
  config.scraperApiKeys.splice(0, config.scraperApiKeys.length, 'fake-scraper-key');
  globalThis.fetch = async (url) => {
    const viaProxy = String(url).startsWith('https://api.scraperapi.com/');
    requested.push(viaProxy ? 'proxy' : 'direct');
    return viaProxy ? new Response('proxied', { status: 200 }) : new Response('blocked', { status: 403 });
  };

  try {
    const first = await fetchWithFallback('https://lostark.bible/character/NA/Ainslinn');
    assert.equal(await first.text(), 'proxied');
    assert.deepEqual(requested, ['direct', 'proxy']);

    requested.length = 0;
    const second = await fetchWithFallback('https://lostark.bible/character/NA/Ainslinn');
    assert.equal(await second.text(), 'proxied');
    assert.deepEqual(requested, ['proxy'], 'the block window skips the direct fetch');
  } finally {
    config.scraperApiKeys.splice(0, config.scraperApiKeys.length, ...originalKeys);
    globalThis.fetch = originalFetch;
  }
});
