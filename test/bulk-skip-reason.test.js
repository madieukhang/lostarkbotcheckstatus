import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const { disconnectDB } = await import('../bot/db.js');
const { createBulkServices } = await import('../bot/handlers/list/services/bulk.js');

for (const { content, reason } of [
  { content: '⚠️ **Mokoko** is blocked\nsecond line', reason: 'Mokoko is blocked' },
  { content: '**Mokoko** is 🔒 locked', reason: 'Mokoko is 🔒 locked' },
]) {
  test(`bulk skip reason for ${JSON.stringify(content)} is ${JSON.stringify(reason)}`, async (t) => {
    t.mock.method(mongoose, 'connect', async () => mongoose);
    t.after(disconnectDB);
    const { executeBulkMultiadd } = createBulkServices({
      client: {},
      executeListAddToDatabase: async () => ({ ok: false, content }),
    });

    const results = await executeBulkMultiadd(
      [{ name: 'Mokoko', type: 'watch', reason: 'Left mid-raid' }],
      { requesterId: 'requester-1' },
    );

    assert.deepEqual(results.skipped, [{ name: 'Mokoko', reason }]);
  });
}

test('a retryable bulk row keeps the screenshot it already archived, so Retry does not upload it again', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(disconnectDB);
  let rehosts = 0;
  const { executeBulkMultiadd } = createBulkServices({
    client: {},
    executeListAddToDatabase: async () => ({ ok: false, retryable: true, content: 'Bible is unavailable' }),
    rehostImageFn: async () => {
      rehosts += 1;
      return { messageId: 'archived-1', channelId: 'evidence', freshUrl: 'https://cdn.test/archived-1.png' };
    },
  });

  const results = await executeBulkMultiadd(
    [{ name: 'Mokoko', type: 'watch', reason: 'Left mid-raid', image: 'https://cdn.test/upload.png' }],
    { requesterId: 'requester-1' },
  );

  assert.equal(rehosts, 1);
  const [{ row }] = results.retryable;
  assert.equal(row.imageMessageId, 'archived-1');
  assert.equal(row.imageChannelId, 'evidence');
});

test('bulk multiadd passes skipEmbedRender with skipBroadcast so per-row embed and REST image lookups are skipped', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(disconnectDB);
  const seenPayloads = [];
  const { executeBulkMultiadd } = createBulkServices({
    client: {},
    executeListAddToDatabase: async (payload) => {
      seenPayloads.push(payload);
      return { ok: true, entry: { name: payload.name } };
    },
  });

  const results = await executeBulkMultiadd(
    [{ name: 'Mokoko', type: 'watch', reason: 'Report' }],
    { requesterId: 'requester-1' },
  );

  assert.equal(results.added.length, 1);
  assert.equal(seenPayloads[0].skipBroadcast, true);
  assert.equal(seenPayloads[0].skipEmbedRender, true);
});

test('addExecutor skips Discord image fetch on skipEmbedRender, reuses freshImageUrl, and converts E11000 race into a duplicate result', async (t) => {
  const { createListAddExecutor } = await import('../bot/handlers/list/services/addExecutor.js');
  const { default: Watchlist } = await import('../bot/models/Watchlist.js');
  const { default: TrustedUser } = await import('../bot/models/TrustedUser.js');
  const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
  const { bibleClient } = await import('../bot/services/roster/bibleClient.js');

  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(disconnectDB);
  t.mock.method(TrustedUser, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(RosterSnapshot, 'bulkWrite', async () => ({}));
  const rosterHtml = '<!doctype html><html><head><title>Mokoko (NA) | lostark.bible</title></head><body>'
    + '<a href="/character/NA/Mokoko"><div class="text-lg font-semibold">Mokoko<span>1720</span><span>3100</span></div></a>'
    + '<script>header:{rosterLevel:200,stronghold:{level:50,name:"Keep"},world:"Thaemine",class:"bard",ilvl:1720},'
    + 'roster:[{id:1,name:"Mokoko",class:"bard",ilvl:1720,combatPower:{id:1,score:3100},combatPowerIsEstimate:false}]</script>'
    + '</body></html>';
  t.mock.method(bibleClient, 'fetch', async () => new Response(rosterHtml, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  }));

  const existingDoc = { _id: 'e'.repeat(24), name: 'Mokoko', reason: 'Old', allCharacters: ['Mokoko'] };
  let findCalls = 0;
  t.mock.method(Watchlist, 'findOne', () => ({
    collation() { return this; },
    lean: async () => {
      findCalls += 1;
      return findCalls === 4 ? existingDoc : null;
    },
  }));

  let createCalls = 0;
  t.mock.method(Watchlist, 'create', async (doc) => {
    createCalls += 1;
    if (createCalls === 3) {
      throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    }
    return { _id: `id-${createCalls}`, ...doc };
  });

  const restCalls = [];
  const client = {
    channels: {
      fetch: async (id) => { restCalls.push(id); throw new Error('should not fetch archive'); },
    },
  };
  const execute = createListAddExecutor({ client, broadcastListChange: async () => {} });

  // 1. Bulk path skips embed rendering and archive REST resolution.
  const bulkRes = await execute({
    type: 'watch', name: 'Mokoko', reason: 'Bulk', raid: 'Serca Hard',
    imageMessageId: 'm1', imageChannelId: 'ch1',
    skipBroadcast: true, skipEmbedRender: true,
    requestedByUserId: 'officer-1',
  });
  assert.equal(bulkRes.ok, true);
  assert.deepEqual(bulkRes.embeds, []);
  assert.deepEqual(restCalls, []);

  // 2. Freshly rehosted single add reuses freshImageUrl without archive REST fetch.
  const freshRes = await execute({
    type: 'watch', name: 'Mokoko', reason: 'Single', raid: 'Serca Hard',
    imageMessageId: 'm2', imageChannelId: 'ch1',
    freshImageUrl: 'https://cdn.test/fresh-m2.png',
    skipBroadcast: true,
    requestedByUserId: 'officer-1',
  });
  assert.equal(freshRes.ok, true);
  assert.equal(freshRes.embeds[0].toJSON().image.url, 'https://cdn.test/fresh-m2.png');
  assert.deepEqual(restCalls, []);

  // 3. E11000 race on create returns a clean duplicate result instead of throwing.
  const racedRes = await execute({
    type: 'watch', name: 'Mokoko', reason: 'Race', raid: 'Serca Hard',
    skipBroadcast: true,
    requestedByUserId: 'officer-1',
  });
  assert.equal(racedRes.ok, false);
  assert.equal(racedRes.isDuplicate, true);
});
