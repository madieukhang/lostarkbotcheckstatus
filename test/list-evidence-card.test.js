import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const { buildEvidenceEmbed } = await import('../bot/handlers/list/view/ui.js');
const { decorateListEntry } = await import('../bot/handlers/list/helpers.js');
const { statMapFromRosterCharacters } = await import('../bot/handlers/list/trackedAltsRender.js');

const ZWSP = '​';

function makeEntry(overrides = {}) {
  return decorateListEntry({
    name: 'Tenshi',
    reason: 'Griefing report',
    raid: 'Kazeros Hard',
    addedAt: new Date('2026-08-30T09:00:00Z'),
    addedByDisplayName: 'Officer',
    allCharacters: ['Tenshi', 'Hanako', 'Mikazuki'],
    ...overrides,
  }, 'black');
}

const ROSTER = [
  { name: 'Tenshi', className: 'Souleater', itemLevel: '1755.00', combatScore: '≈4820.12' },
  { name: 'Hanako', className: 'Bard', itemLevel: '1730.83', combatScore: '≈3311.40' },
  { name: 'Mikazuki', className: 'Reaper', itemLevel: '1720.00', combatScore: '≈2984.55' },
];

const inlineNames = (embed) => embed.toJSON().fields.filter((f) => f.inline).map((f) => f.name);
const fieldValue = (embed, needle) =>
  embed.toJSON().fields.find((f) => f.name.includes(needle))?.value;

test('evidence card renders ilvl and CP when a stat map is supplied', () => {
  const embed = buildEvidenceEmbed(makeEntry(), 'https://cdn.example.test/e.png', {
    lang: 'vi',
    statMap: statMapFromRosterCharacters(ROSTER),
  });

  assert.equal(fieldValue(embed, 'ilvl'), '`1755.00`');
  assert.equal(fieldValue(embed, 'CP'), '`≈4820.12 CP`');
  // Alt rows inherit the same class + ilvl + CP shape /la-check renders.
  assert.match(fieldValue(embed, 'Danh sách roster'), /Bard \[Hanako\]\(\S+\) · `1730\.83` · `≈3311\.40 CP`/u);
});

test('evidence card without a stat map keeps its previous shape', () => {
  // Every caller that has no roster data in hand must not gain a grid of
  // "N/A" slots · the upgrade is opt-in per callsite.
  const embed = buildEvidenceEmbed(makeEntry(), 'https://cdn.example.test/e.png', { lang: 'vi' });
  const names = inlineNames(embed);

  assert.equal(names.some((n) => n.includes('ilvl')), false);
  assert.equal(names.some((n) => n.includes('CP')), false);
  assert.equal(names.filter((n) => n !== ZWSP).length, 3);
  assert.doesNotMatch(fieldValue(embed, 'Danh sách roster'), /CP/u);
});

test('the inline meta grid always fills whole three-column rows', () => {
  const statMap = statMapFromRosterCharacters(ROSTER);
  const cases = [
    buildEvidenceEmbed(makeEntry(), 'https://x.test/e.png', { lang: 'vi', statMap }),
    buildEvidenceEmbed(makeEntry(), 'https://x.test/e.png', { lang: 'vi', statMap, includeAddedBy: true }),
    buildEvidenceEmbed(makeEntry({ raid: '', addedAt: null }), 'https://x.test/e.png', { lang: 'vi', statMap }),
    buildEvidenceEmbed(makeEntry({ raid: '', addedAt: null }), 'https://x.test/e.png', { lang: 'vi' }),
  ];

  for (const embed of cases) {
    // Past one row, a leftover field is stretched or mismatched against
    // the row above it. Up to three share a single row evenly, so those
    // are left unpadded.
    const inlineCount = inlineNames(embed).length;
    assert.ok(inlineCount <= 3 || inlineCount % 3 === 0, inlineNames(embed).join(' | '));
  }
});

test('added by joins the inline grid instead of trailing the card', () => {
  const embed = buildEvidenceEmbed(makeEntry(), 'https://x.test/e.png', {
    lang: 'vi',
    statMap: statMapFromRosterCharacters(ROSTER),
    includeAddedBy: true,
  });
  const names = embed.toJSON().fields.map((f) => f.name);

  assert.ok(names.indexOf('👤 Người thêm') < names.findIndex((n) => n.includes('Danh sách roster')));
  assert.equal(inlineNames(embed).filter((n) => n !== ZWSP).length, 6);
});

test('list-view evidence can omit the list already established by its parent view', () => {
  const statMap = statMapFromRosterCharacters([
    { ...ROSTER[0], world: 'Thaemine' },
    ...ROSTER.slice(1),
  ]);
  const embed = buildEvidenceEmbed(makeEntry(), 'https://x.test/e.png', {
    lang: 'vi',
    statMap,
    includeAddedBy: true,
    includeList: false,
  });

  assert.equal(inlineNames(embed).some((name) => name.includes('List')), false);
  assert.deepEqual(
    inlineNames(embed).filter((name) => name !== ZWSP),
    ['🗡️ Raid', '⚔️ CP', '📊 ilvl', '🕐 Đã thêm', '👤 Người thêm', '🌍 Server'],
  );
});

test('the evidence card embeds its screenshot under a linked title', () => {
  const embed = buildEvidenceEmbed(makeEntry(), 'https://cdn.example.test/e.png', { lang: 'vi' }).toJSON();
  assert.equal(embed.image.url, 'https://cdn.example.test/e.png');
  assert.match(embed.title, /Tenshi/u);
  assert.ok(embed.url);
});

test('/la-evidence defers the reply before querying MongoDB for locale', async (t) => {
  const { default: mongoose } = await import('mongoose');
  const { default: UserPreference } = await import('../bot/models/UserPreference.js');
  const { disconnectDB } = await import('../bot/db.js');
  const { clearUserLanguageCache } = await import('../bot/services/i18n/index.js');
  const { createEvidenceHandlers } = await import('../bot/handlers/list/evidence/command.js');

  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  const order = [];
  t.mock.method(mongoose, 'connect', async () => {
    order.push('connectDB');
    return mongoose;
  });
  t.mock.method(UserPreference, 'findOne', () => ({
    lean: async () => {
      order.push('UserPreference.findOne');
      return { language: 'en' };
    },
  }));

  const { handleListEvidenceCommand } = createEvidenceHandlers({ client: {} });
  await handleListEvidenceCommand({
    guild: { id: 'guild-1' },
    user: { id: 'evidence-viewer-1' },
    options: {
      getString: () => '   ',
      getBoolean: () => false,
    },
    deferReply: async () => { order.push('deferReply'); },
    editReply: async () => { order.push('editReply'); },
  });

  assert.equal(order[0], 'deferReply', `expected deferReply first, got: ${order.join(' -> ')}`);
  assert.ok(order.indexOf('connectDB') < order.indexOf('UserPreference.findOne'), `expected connectDB before locale query, got: ${order.join(' -> ')}`);
});

test('/la-evidence public:true hides the reporter even for an officer', async (t) => {
  const { default: mongoose } = await import('mongoose');
  const { default: GuildConfig } = await import('../bot/models/GuildConfig.js');
  const { default: Blacklist } = await import('../bot/models/Blacklist.js');
  const { default: Whitelist } = await import('../bot/models/Whitelist.js');
  const { default: Watchlist } = await import('../bot/models/Watchlist.js');
  const { default: config } = await import('../bot/config.js');
  const { disconnectDB } = await import('../bot/db.js');
  const { clearUserLanguageCache } = await import('../bot/services/i18n/index.js');
  const { createEvidenceHandlers } = await import('../bot/handlers/list/evidence/command.js');

  const officerId = 'evidence-officer-public';
  config.officerApproverIds.push(officerId);
  clearUserLanguageCache();
  t.after(async () => {
    config.officerApproverIds.splice(config.officerApproverIds.indexOf(officerId), 1);
    clearUserLanguageCache();
    await disconnectDB();
  });

  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(Blacklist, 'find', () => ({
    collation: () => ({
      lean: async () => [{
        _id: 'entry-1',
        name: 'Tenshi',
        reason: 'Griefing report',
        addedBy: 'reporter-1',
        addedByDisplayName: 'SecretReporter',
        scope: 'global',
      }],
    }),
  }));
  t.mock.method(Whitelist, 'findOne', () => ({ collation: () => ({ lean: async () => null }) }));
  t.mock.method(Watchlist, 'findOne', () => ({ collation: () => ({ lean: async () => null }) }));

  const sent = [];
  const { handleListEvidenceCommand } = createEvidenceHandlers({ client: {} });
  await handleListEvidenceCommand({
    guild: { id: 'guild-1' },
    user: { id: officerId },
    options: {
      getString: () => 'Tenshi',
      getBoolean: () => true,
    },
    deferReply: async () => {},
    editReply: async (payload) => { sent.push(payload); },
  });

  const json = JSON.stringify(sent.at(-1)?.embeds?.map((e) => (e.toJSON ? e.toJSON() : e)));
  assert.ok(json.includes('Tenshi'), `expected the evidence card, got: ${json}`);
  assert.ok(!json.includes('SecretReporter'), 'a public reply must not name the reporter');
});

test('/la-evidence queries all three lists in parallel while preserving black > white > watch priority', async (t) => {
  const { default: mongoose } = await import('mongoose');
  const { default: UserPreference } = await import('../bot/models/UserPreference.js');
  const { default: Blacklist } = await import('../bot/models/Blacklist.js');
  const { default: Whitelist } = await import('../bot/models/Whitelist.js');
  const { default: Watchlist } = await import('../bot/models/Watchlist.js');
  const { disconnectDB } = await import('../bot/db.js');
  const { clearUserLanguageCache } = await import('../bot/services/i18n/index.js');
  const { createEvidenceHandlers } = await import('../bot/handlers/list/evidence/command.js');

  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = [];
  const hold = (label, value) => ({
    collation: () => ({
      lean: async () => {
        started.push(label);
        await gate;
        return value;
      },
    }),
  });

  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(Blacklist, 'find', () => hold('black', []));
  t.mock.method(Whitelist, 'findOne', () => hold('white', { _id: 'w1', name: 'Tenshi', reason: 'White note' }));
  t.mock.method(Watchlist, 'findOne', () => hold('watch', { _id: 'wa1', name: 'Tenshi', reason: 'Watch note' }));

  const sent = [];
  const { handleListEvidenceCommand } = createEvidenceHandlers({ client: {} });
  const pending = handleListEvidenceCommand({
    guild: { id: 'guild-1' },
    user: { id: 'evidence-parallel-1' },
    options: { getString: () => 'Tenshi', getBoolean: () => false },
    deferReply: async () => {},
    editReply: async (payload) => { sent.push(payload); },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(new Set(started), new Set(['black', 'white', 'watch']));
  release();
  await pending;

  const json = JSON.stringify(sent.at(-1)?.embeds?.map((e) => (e.toJSON ? e.toJSON() : e)));
  assert.ok(json.includes('White note'), `expected whitelist hit over watchlist, got: ${json}`);
});
