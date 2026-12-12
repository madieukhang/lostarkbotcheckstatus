import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithFallback } from '../bot/services/roster/bibleFetch.js';
import config from '../bot/config.js';

// Each status gets its own key names: a dead key cools down in module state,
// so reusing a name would skip it in the next case.
for (const status of [401, 403, 429]) {
  test(`a ScraperAPI ${status} retires the key and the next key answers`, async () => {
    const originalFetch = globalThis.fetch;
    const originalKeys = [...config.scraperApiKeys];
    const tried = [];
    const [first, second] = [`dead-${status}`, `live-${status}`];
    config.scraperApiKeys.splice(0, config.scraperApiKeys.length, first, second);
    globalThis.fetch = async (url) => {
      const key = new URL(String(url)).searchParams.get('api_key');
      tried.push(key);
      return key === first ? new Response('refused', { status }) : new Response('ok', { status: 200 });
    };

    try {
      const res = await fetchWithFallback('https://lostark.bible/character/NA/Ainslinn', { preferScraperApi: true });
      assert.equal(await res.text(), 'ok');
      assert.deepEqual(tried, [first, second]);
    } finally {
      config.scraperApiKeys.splice(0, config.scraperApiKeys.length, ...originalKeys);
      globalThis.fetch = originalFetch;
    }
  });
}
