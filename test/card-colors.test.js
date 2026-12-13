import test from 'node:test';
import assert from 'node:assert/strict';

import { COLORS } from '../bot/utils/ui.js';
import { buildSearchResultEmbed } from '../bot/handlers/search/ui.js';
import { buildRemoteServerEmbed } from '../bot/handlers/setup/remote.js';
import { parseListEntryRef } from '../bot/handlers/list/listContext.js';

const { createBulkServices } = await import('../bot/handlers/list/services/bulk.js');

const row = (flags) => ({
  name: 'Ainslinn', cls: 'bard', itemLevel: 1700,
  black: null, white: null, watch: null, trusted: null, ...flags,
});
const hit = { name: 'Ainslinn', reason: 'r' };
const searchColor = (results) => buildSearchResultEmbed({ name: 'Ains', results, lang: 'en' }).toJSON().color;

test('/la-search card color follows black, then watch, then white or trusted', () => {
  assert.equal(searchColor([row({ black: hit }), row({ watch: hit })]), COLORS.danger);
  assert.equal(searchColor([row({ watch: hit }), row({ white: hit })]), COLORS.warning);
  assert.equal(searchColor([row({ white: hit })]), COLORS.success);
  assert.equal(searchColor([row({ trusted: hit })]), COLORS.success);
  assert.equal(searchColor([row({})]), COLORS.info);
});

test('multiadd summary color: any failure warns, otherwise added succeeds and nothing added fails', () => {
  const { buildBulkSummaryEmbed } = createBulkServices({ client: {}, executeListAddToDatabase: async () => ({ ok: true }) });
  const color = (results) => buildBulkSummaryEmbed(
    { added: [], skipped: [], failed: [], ...results },
    { requesterDisplayName: 'Tester' },
    'en',
  ).toJSON().color;
  const added = [{ name: 'Added', type: 'black' }];
  assert.equal(color({ added, failed: [{ name: 'Failed', error: 'x' }] }), COLORS.warning);
  assert.equal(color({ added, retryable: [{ name: 'Later', error: 'x' }] }), COLORS.warning);
  assert.equal(color({ added }), COLORS.success);
  assert.equal(color({ skipped: [{ name: 'Skipped', reason: 'duplicate' }] }), COLORS.danger);
});

test('/la-remote server card color: owner gold, configured info, unconfigured grey', () => {
  const color = (config, isOwner) => buildRemoteServerEmbed({ id: 'g', name: 'G' }, config, { isOwner, lang: 'en' }).toJSON().color;
  assert.equal(color({ globalNotifyEnabled: true }, true), COLORS.gold);
  assert.equal(color({ globalNotifyEnabled: true }, false), COLORS.info);
  assert.equal(color(null, false), COLORS.greyDark);
});

test('parseListEntryRef accepts the three list types and nothing inherited', () => {
  const id = 'a'.repeat(24);
  assert.deepEqual(parseListEntryRef(`white:${id}`), { listType: 'white', id });
  assert.equal(parseListEntryRef(`constructor:${id}`), null);
  assert.equal(parseListEntryRef(`__proto__:${id}`), null);
  assert.equal(parseListEntryRef(`gray:${id}`), null);
});
