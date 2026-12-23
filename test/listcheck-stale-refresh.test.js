import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';
process.env.BIBLE_WORKER_ENABLED = 'false';
process.env.SCRAPERAPI_KEY = '';
process.env.SCRAPERAPI_KEY_2 = '';
process.env.SCRAPERAPI_KEY_3 = '';

const { enrichListCheckResults } = await import('../bot/services/list-check/enrichment.js');
const { clearNameSuggestionCache } = await import('../bot/services/roster/search.js');
const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
const { default: WorkerHeartbeat } = await import('../bot/models/WorkerHeartbeat.js');

const DAY_MS = 24 * 60 * 60 * 1000;

// A checked name whose class and item level came from a snapshot of the given age.
const checkedName = (name, ageDays, itemLevel = 1725, extra = {}) => ({
  name,
  identityVerified: true,
  identityVerificationSource: 'roster-snapshot',
  snapClassId: 'bard',
  snapClassName: 'Bard',
  snapItemLevel: itemLevel,
  snapCombatScore: '4100',
  snapWorld: 'Thaemine',
  snapUpdatedAt: new Date(Date.now() - ageDays * DAY_MS),
  discoveredAlts: [],
  ...extra,
});

// Bible's name search answers from `hits` (queried name -> one suggestion);
// the worker is offline, so the search route is the one in use.
function mockBible(t, hits = {}) {
  clearNameSuggestionCache();
  t.after(clearNameSuggestionCache);
  t.mock.method(WorkerHeartbeat, 'findOne', () => ({ lean: async () => null }));
  const queried = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const payload = new URL(String(url)).searchParams.get('payload');
    const name = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))[1];
    queried.push(name);
    const hit = hits[name];
    const data = hit ? [[1], [2, 3, 4], hit.name, hit.cls, hit.itemLevel] : [[]];
    return Response.json({ type: 'result', result: JSON.stringify(data) });
  });
  const writes = [];
  t.mock.method(RosterSnapshot, 'bulkWrite', async (operations) => {
    writes.push(...operations.map((operation) => ({
      name: operation.updateOne.filter.name,
      ...operation.updateOne.update.$set,
    })));
    return {};
  });
  return { queried, writes };
}

test('a check refreshes a snapshot older than a week and keeps the name', async (t) => {
  const { writes } = mockBible(t, { Shawlion: { name: 'Shawlion', cls: 'bard', itemLevel: 1755 } });
  const item = checkedName('Shawlion', 10);
  await enrichListCheckResults([item]);
  assert.equal(item.name, 'Shawlion');
  assert.equal(item.snapItemLevel, 1755);
  assert.equal(item.identityVerificationSource, 'roster-snapshot');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, 'Shawlion');
  assert.equal(writes[0].itemLevel, 1755);
  assert.equal(writes[0].classId, 'bard');
});

test('a check leaves a snapshot from this week alone', async (t) => {
  const { queried, writes } = mockBible(t);
  await enrichListCheckResults([checkedName('Shawlion', 2)]);
  assert.deepEqual(queried, []);
  assert.deepEqual(writes, []);
});

test('a stale refresh never renames a character to a near match', async (t) => {
  mockBible(t, { Shawlion: { name: 'Shawlions', cls: 'bard', itemLevel: 1760 } });
  const item = checkedName('Shawlion', 10);
  await enrichListCheckResults([item]);
  assert.equal(item.name, 'Shawlion');
  assert.equal(item.snapItemLevel, 1725);
});

test('a check refreshes at most three stale names, the oldest first', async (t) => {
  const { queried } = mockBible(t);
  const items = [10, 50, 20, 40, 30].map((age) => checkedName(`Stale${age}`, age));
  await enrichListCheckResults(items);
  assert.deepEqual(queried.sort(), ['Stale30', 'Stale40', 'Stale50']);
});

test('a check refreshes stale names alongside the names it resolves', async (t) => {
  mockBible(t, {
    Newname: { name: 'Newname', cls: 'bard', itemLevel: 1740 },
    Shawlion: { name: 'Shawlion', cls: 'bard', itemLevel: 1755 },
  });
  const fresh = { name: 'Newname', snapClassId: '', snapClassName: '', snapItemLevel: 0, snapCombatScore: '', discoveredAlts: [] };
  const stale = checkedName('Shawlion', 10);
  await enrichListCheckResults([fresh, stale]);
  assert.equal(fresh.snapItemLevel, 1740);
  assert.equal(stale.snapItemLevel, 1755);
});

const HOUR_MS = 60 * 60 * 1000;

function rosterPageHtml({ name, classId, ilvl, score, world }) {
  return `<!doctype html><html><head><title>${name} (NA) | lostark.bible</title></head><body>`
    + `<a href="/character/NA/${encodeURIComponent(name)}"><div class="text-lg font-semibold">${name}`
    + `<span>${ilvl}</span><span>${score}</span></div></a>`
    + `<script>header:{rosterLevel:140,stronghold:{level:47,name:"AltWorld"},world:"${world}",class:"${classId}",ilvl:${ilvl}},`
    + `roster:[{id:1,name:"${name}",class:"${classId}",ilvl:${ilvl},combatPower:{id:1,score:3604.39},combatPowerIsEstimate:true}]</script>`
    + `</body></html>`;
}

function mockOnlineWorkerRoster(t, rosterHtmlByName = {}) {
  clearNameSuggestionCache();
  t.after(clearNameSuggestionCache);
  t.mock.method(WorkerHeartbeat, 'findOne', () => ({ lean: async () => ({ lastSeenAt: new Date() }) }));
  const fetchedUrls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const rawUrl = String(url);
    fetchedUrls.push(rawUrl);
    const match = rawUrl.match(/\/character\/NA\/([^/]+)\/roster$/);
    if (match) {
      const name = decodeURIComponent(match[1]);
      if (rosterHtmlByName[name]) {
        return new Response(rosterHtmlByName[name], { status: 200, headers: { 'content-type': 'text/html' } });
      }
    }
    return Response.json({ type: 'result', result: JSON.stringify([[]]) });
  });
  const writes = [];
  t.mock.method(RosterSnapshot, 'bulkWrite', async (operations) => {
    writes.push(...operations.map((operation) => ({
      name: operation.updateOne.filter.name,
      ...operation.updateOne.update.$set,
    })));
    return {};
  });
  return { fetchedUrls, writes };
}

test('when the worker is online, a thin snapshot older than 24h upgrades to full ilvl, CP, and server', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t, {
    Aürélià: rosterPageHtml({
      name: 'Aürélià',
      classId: 'valkyrie',
      ilvl: '1750',
      score: '≈3604.39',
      world: 'Thaemine',
    }),
  });
  const thin = checkedName('Aürélià', 2, 1716.67, {
    snapClassId: 'valkyrie',
    snapClassName: 'Valkyrie',
    snapCombatScore: '',
    snapWorld: '',
  });

  await enrichListCheckResults([thin]);

  assert.equal(fetchedUrls.length, 1);
  assert.equal(thin.snapItemLevel, 1750);
  assert.equal(thin.snapCombatScore, '≈3604.39');
  assert.equal(thin.snapWorld, 'Thaemine');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].itemLevel, 1750);
  assert.equal(writes[0].combatScore, '≈3604.39');
  assert.equal(writes[0].world, 'Thaemine');
});

test('when the worker is online, a thin snapshot younger than 24h waits before retrying', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t);
  const recentThin = checkedName('Hiddenalt', 0, 1730, {
    snapCombatScore: '',
    snapWorld: '',
    snapUpdatedAt: new Date(Date.now() - 6 * HOUR_MS),
  });

  await enrichListCheckResults([recentThin]);

  assert.deepEqual(fetchedUrls, []);
  assert.deepEqual(writes, []);
});

test('when the worker is offline, a thin snapshot from this week is left alone', async (t) => {
  const { queried, writes } = mockBible(t, {
    Aürélià: { name: 'Aürélià', cls: 'valkyrie', itemLevel: 1750 },
  });
  const thin = checkedName('Aürélià', 2, 1716.67, {
    snapClassId: 'valkyrie',
    snapClassName: 'Valkyrie',
    snapCombatScore: '',
    snapWorld: '',
  });

  await enrichListCheckResults([thin]);

  assert.deepEqual(queried, []);
  assert.deepEqual(writes, []);
});

test('when the worker is online, a complete snapshot from this week stays untouched', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t);
  const complete = checkedName('Shawlion', 2, 1750, {
    snapCombatScore: '4100',
    snapWorld: 'Thaemine',
  });

  await enrichListCheckResults([complete]);

  assert.deepEqual(fetchedUrls, []);
  assert.deepEqual(writes, []);
});

function multiCharRosterPageHtml({ pageName, world, characters }) {
  const cards = characters.map(({ name, ilvl, score }) =>
    `<a href="/character/NA/${encodeURIComponent(name)}"><div class="text-lg font-semibold">${name}`
    + `<span>${ilvl}</span><span>${score}</span></div></a>`).join('');
  const payload = characters.map(({ name, classId, ilvl, rawScore, estimate = true }, idx) =>
    `{id:${idx + 1},name:"${name}",class:"${classId}",ilvl:${ilvl},combatPower:{id:1,score:${rawScore}},combatPowerIsEstimate:${estimate}}`).join(',');
  const first = characters[0];
  return `<!doctype html><html><head><title>${pageName} (NA) | lostark.bible</title></head><body>`
    + `${cards}<script>header:{rosterLevel:200,stronghold:{level:70,name:"Keep"},world:"${world}",class:"${first.classId}",ilvl:${first.ilvl}},`
    + `roster:[${payload}]</script></body></html>`;
}

function hiddenRosterPageHtml({ name, classId, ilvl, rawScore, world }) {
  return `<!doctype html><html><head><title>${name} (NA) | lostark.bible</title></head><body>`
    + `<h1>${name}</h1><script>header:{rosterLevel:210,stronghold:{level:70,name:"Secret"},`
    + `world:"${world}",class:"${classId}",ilvl:${ilvl},`
    + `maxCombatPower:{id:2,score:${rawScore}},estimatedMaxCombatPower:{id:2,score:${rawScore}}},`
    + `roster:[]</script></body></html>`;
}

test('stale refresh via worker saves all sibling CP snapshots and updates in-batch siblings without extra fetches', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t, {
    Mainchar: multiCharRosterPageHtml({
      pageName: 'Mainchar',
      world: 'Thaemine',
      characters: [
        { name: 'Mainchar', classId: 'bard', ilvl: '1760', score: '≈5200.5', rawScore: 5200.5 },
        { name: 'Freshalt', classId: 'blade', ilvl: '1740', score: '≈4100.25', rawScore: 4100.25 },
        { name: 'Offlinealt', classId: 'warlord', ilvl: '1710', score: '2900', rawScore: 2900, estimate: false },
      ],
    }),
  });
  const staleMain = checkedName('Mainchar', 10, 1740, { snapCombatScore: '4300', snapWorld: 'Thaemine' });
  const freshAlt = checkedName('Freshalt', 2, 1730, {
    snapClassId: 'blade',
    snapClassName: 'Deathblade',
    snapCombatScore: '3600',
    snapWorld: 'Thaemine',
  });

  await enrichListCheckResults([staleMain, freshAlt]);

  assert.equal(fetchedUrls.length, 1);
  assert.equal(staleMain.snapItemLevel, 1760);
  assert.equal(staleMain.snapCombatScore, '≈5200.5');
  assert.equal(freshAlt.snapItemLevel, 1740);
  assert.equal(freshAlt.snapCombatScore, '≈4100.25');
  const byName = new Map(writes.map((row) => [row.name, row]));
  assert.equal(writes.length, 3);
  assert.equal(byName.get('Mainchar')?.combatScore, '≈5200.5');
  assert.equal(byName.get('Freshalt')?.combatScore, '≈4100.25');
  assert.equal(byName.get('Offlinealt')?.combatScore, '2900');
  assert.equal(byName.get('Offlinealt')?.world, 'Thaemine');
});

test('thin hidden-roster snapshot upgrades to full ilvl, CP, and server from header without search fallback', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t, {
    Hiddenace: hiddenRosterPageHtml({
      name: 'Hiddenace',
      classId: 'yinyangshi',
      ilvl: 1770,
      rawScore: 4820.75,
      world: 'Vairgrys',
    }),
  });
  const thinHidden = checkedName('Hiddenace', 2, 1740, {
    snapClassId: 'yinyangshi',
    snapClassName: 'Artist',
    snapCombatScore: '',
    snapWorld: '',
  });

  await enrichListCheckResults([thinHidden]);

  assert.equal(fetchedUrls.length, 1, 'hidden roster header meta must not fall back to search-direct');
  assert.equal(thinHidden.snapItemLevel, 1770);
  assert.equal(thinHidden.snapCombatScore, '≈4820.75');
  assert.equal(thinHidden.snapWorld, 'Vairgrys');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].combatScore, '≈4820.75');
  assert.equal(writes[0].world, 'Vairgrys');
});

test('online worker enrichment saves whole visible rosters and reuses prefetched stats for stale siblings', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t, {
    Newmain: multiCharRosterPageHtml({
      pageName: 'Newmain',
      world: 'Thaemine',
      characters: [
        { name: 'Newmain', classId: 'bard', ilvl: '1765', score: '≈5500.1', rawScore: 5500.1 },
        { name: 'Stalealt', classId: 'blade', ilvl: '1745', score: '≈4321.5', rawScore: 4321.5 },
        { name: 'Extraalt', classId: 'warlord', ilvl: '1700', score: '2600', rawScore: 2600, estimate: false },
      ],
    }),
  });
  const uncachedMain = { name: 'Newmain', snapClassId: '', snapClassName: '', snapItemLevel: 0, snapCombatScore: '', discoveredAlts: [] };
  const staleAlt = checkedName('Stalealt', 12, 1720, {
    snapClassId: 'blade',
    snapClassName: 'Deathblade',
    snapCombatScore: '3500',
    snapWorld: 'Thaemine',
  });

  await enrichListCheckResults([uncachedMain, staleAlt]);

  assert.equal(fetchedUrls.length, 1, 'stale sibling already scraped with Newmain must not trigger a second fetch');
  assert.equal(uncachedMain.snapCombatScore, '≈5500.1');
  assert.equal(staleAlt.snapItemLevel, 1745);
  assert.equal(staleAlt.snapCombatScore, '≈4321.5');
  const byName = new Map(writes.map((row) => [row.name, row]));
  assert.equal(writes.length, 3);
  assert.equal(byName.get('Newmain')?.combatScore, '≈5500.1');
  assert.equal(byName.get('Stalealt')?.combatScore, '≈4321.5');
  assert.equal(byName.get('Extraalt')?.combatScore, '2600');
  assert.equal(byName.get('Extraalt')?.rosterName, 'Newmain');
});

test('online worker enrichment extracts CP and server for hidden-roster characters from header meta', async (t) => {
  const { fetchedUrls, writes } = mockOnlineWorkerRoster(t, {
    Hiddennew: hiddenRosterPageHtml({
      name: 'Hiddennew',
      classId: 'valkyrie',
      ilvl: 1755,
      rawScore: 3910.4,
      world: 'Thaemine',
    }),
  });
  const uncachedHidden = { name: 'Hiddennew', snapClassId: '', snapClassName: '', snapItemLevel: 0, snapCombatScore: '', discoveredAlts: [] };

  await enrichListCheckResults([uncachedHidden]);

  assert.equal(fetchedUrls.length, 1);
  assert.equal(uncachedHidden.identityVerified, true);
  assert.equal(uncachedHidden.identityVerificationSource, 'bible-roster');
  assert.equal(uncachedHidden.snapClassId, 'valkyrie');
  assert.equal(uncachedHidden.snapItemLevel, 1755);
  assert.equal(uncachedHidden.snapCombatScore, '≈3910.4');
  assert.equal(uncachedHidden.snapWorld, 'Thaemine');
  assert.deepEqual(uncachedHidden.discoveredAlts, []);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].combatScore, '≈3910.4');
  assert.equal(writes[0].world, 'Thaemine');
});
