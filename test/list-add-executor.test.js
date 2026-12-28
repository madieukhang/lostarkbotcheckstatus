import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/test';

const { disconnectDB } = await import('../bot/db.js');
const { default: Blacklist } = await import('../bot/models/Blacklist.js');
const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
const { default: TrustedUser } = await import('../bot/models/TrustedUser.js');
const { default: Watchlist } = await import('../bot/models/Watchlist.js');
const { bibleClient } = await import('../bot/services/roster/bibleClient.js');
const {
  buildUnusableRosterResult,
  createListAddExecutor,
} = await import('../bot/handlers/list/services/addExecutor.js');

const queryOf = (value) => ({ collation() { return this; }, lean: async () => value });

test('a lookup outage can be tried again; a missing character cannot', async () => {
  const outage = await buildUnusableRosterResult('Char', { hasValidRoster: false, failReason: 'HTTP 429' }, 'en');
  assert.equal(outage.retryable, true);

  const missing = await buildUnusableRosterResult(
    'MissingChar',
    { hasValidRoster: false, failReason: null },
    'en',
    { fetchSuggestions: async () => [] },
  );
  assert.notEqual(missing.retryable, true);
});

test('an add finds the entry stored under another alt of the live roster', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(TrustedUser, 'findOne', () => queryOf(null));
  t.mock.method(RosterSnapshot, 'bulkWrite', async () => ({}));
  t.after(disconnectDB);

  const rosterHtml = '<!doctype html><html><head><title>MainChar (NA) | lostark.bible</title></head><body>'
    + '<a href="/character/NA/MainChar"><div class="text-lg font-semibold">MainChar<span>1750</span><span>3600</span></div></a>'
    + '<a href="/character/NA/HiddenAlt"><div class="text-lg font-semibold">HiddenAlt<span>1720</span><span>3100</span></div></a>'
    + '<script>header:{rosterLevel:200,stronghold:{level:50,name:"Keep"},world:"Thaemine",class:"berserker",ilvl:1750},'
    + 'roster:[{id:1,name:"MainChar",class:"berserker",ilvl:1750,combatPower:{id:1,score:3600},combatPowerIsEstimate:false},'
    + '{id:2,name:"HiddenAlt",class:"bard",ilvl:1720,combatPower:{id:2,score:3100},combatPowerIsEstimate:false}]</script>'
    + '</body></html>';
  t.mock.method(bibleClient, 'fetch', async () => new Response(rosterHtml, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  }));

  let capturedQuery = null;
  t.mock.method(Blacklist, 'findOne', (query) => {
    capturedQuery = query;
    const orClauses = query.$or || query.$and?.[0]?.$or || [];
    const matchesHiddenAlt = orClauses.some((clause) => {
      const candidates = clause?.name?.$in || clause?.allCharacters?.$in || [];
      return candidates.includes('HiddenAlt');
    });
    return queryOf(matchesHiddenAlt ? {
      _id: 'dup-1',
      name: 'HiddenAlt',
      reason: 'Old hidden entry',
      raid: 'Serca Hard',
      scope: 'global',
      allCharacters: ['HiddenAlt'],
      addedAt: new Date(),
    } : null);
  });
  let created = false;
  t.mock.method(Blacklist, 'create', async () => { created = true; return {}; });

  const execute = createListAddExecutor({ client: {}, broadcastListChange: async () => {} });
  const result = await execute({
    type: 'black',
    name: 'MainChar',
    reason: 'New report',
    raid: 'Serca Hard',
    scope: 'global',
    guildId: 'guild-1',
    requestedByUserId: 'officer-1',
    requestedByDisplayName: 'Officer',
    lang: 'en',
  });

  assert.equal(result.isDuplicate, true, `expected duplicate via HiddenAlt; query was ${JSON.stringify(capturedQuery)}`);
  assert.equal(created, false);
});

test('an add shows the image it has just archived without fetching it, and a lost race is a duplicate', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(disconnectDB);
  t.mock.method(TrustedUser, 'findOne', () => queryOf(null));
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
      return findCalls === 3 ? existingDoc : null;
    },
  }));

  let createCalls = 0;
  t.mock.method(Watchlist, 'create', async (doc) => {
    createCalls += 1;
    if (createCalls === 2) {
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

  const freshRes = await execute({
    type: 'watch', name: 'Mokoko', reason: 'Single', raid: 'Serca Hard',
    imageMessageId: 'm1', imageChannelId: 'ch1',
    freshImageUrl: 'https://cdn.test/fresh.png',
    requestedByUserId: 'officer-1',
  });
  assert.equal(freshRes.ok, true);
  assert.equal(freshRes.embeds[0].toJSON().image.url, 'https://cdn.test/fresh.png');
  assert.deepEqual(restCalls, []);

  // The unique index refuses the second of two adds that ran at once.
  const racedRes = await execute({
    type: 'watch', name: 'Mokoko', reason: 'Race', raid: 'Serca Hard',
    requestedByUserId: 'officer-1',
  });
  assert.equal(racedRes.ok, false);
  assert.equal(racedRes.isDuplicate, true);
});
