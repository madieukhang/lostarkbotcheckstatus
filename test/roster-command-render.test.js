import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const {
  buildVisibleRosterLines,
  buildVisibleRosterPresentation,
  loadVisibleRosterMatches,
  formatItemLevelDelta,
  formatVisibleRosterLine,
  rosterCardColor,
} = await import('../bot/handlers/roster/command.js');
const { resolveRosterScanOutcome } = await import('../bot/handlers/roster/completion.js');
const { mergeContinuationScanResult } = await import('../bot/handlers/roster/deepContinue.js');
const { buildHiddenFields } = await import('../bot/handlers/roster/hiddenRoster.js');
const { statMapFromRosterCharacters } = await import('../bot/handlers/list/trackedAltsRender.js');
const { t } = await import('../bot/services/i18n/index.js');
const { CLASS_EMOJI_MAP } = await import('../bot/models/Class.js');

test('/la-roster renders CP as a code badge with the unit after the score', () => {
  const line = formatVisibleRosterLine({
    name: 'Aresvn',
    itemLevel: '1790',
    combatScore: '≈6180.57',
  }, 0, {
    classPrefix: '<:paladin:42>',
    delta: ' *(+10.00)*',
  });

  assert.equal(
    line,
    '**1.** <:paladin:42> Aresvn · `1790` *(+10.00)* · `≈6180.57 CP`'
  );
});

test('/la-roster item-level delta keeps signed two-decimal formatting', () => {
  assert.equal(formatItemLevelDelta('1,790', 1780), ' *(+10.00)*');
  assert.equal(formatItemLevelDelta('1762.5', 1763.33), ' *(-0.83)*');
  assert.equal(formatItemLevelDelta('1700', 1700), '');
  assert.equal(formatItemLevelDelta('1700', 0), '');
});

test('/la-roster item-level delta is left out when the current item level cannot be read', () => {
  assert.equal(formatItemLevelDelta('', 1700), '');
  assert.equal(formatItemLevelDelta('?', 1700), '');
  assert.equal(formatItemLevelDelta(undefined, 1700), '');
  assert.equal(formatItemLevelDelta(null, 1700), '');
});

test('/la-roster visible rows reuse snapshot deltas without mutating input', () => {
  const characters = [{
    name: 'Aresvn',
    className: 'Paladin',
    itemLevel: '1790',
    combatScore: '≈6180.57',
  }];
  const snapshots = new Map([['aresvn', { itemLevel: 1780 }]]);

  const [line] = buildVisibleRosterLines(characters, snapshots, 'en');

  assert.match(line, /Aresvn/);
  assert.match(line, /\*\(\+10\.00\)\*/);
  assert.equal(characters[0].itemLevel, '1790');
});

const HIDDEN_META = {
  guildName: 'AinsGuild',
  world: 'Thaemine',
  strongholdName: 'AinsHome',
  strongholdLevel: 70,
  rosterLevel: 300,
};

test('/la-roster hidden card lays its six facts out on whole rows', () => {
  // These were a paragraph of prose, and the Server line inside it was
  // the last `**Server:** \`X\`` left anywhere in the bot.
  const fields = buildHiddenFields({
    meta: HIDDEN_META,
    guildMembers: new Array(48).fill({}),
    hits: { black: [], white: [] },
    deep: false,
    lang: 'en',
  });

  assert.deepEqual(fields.map((f) => [f.name, f.value]), [
    ['🏛️ Guild', '`AinsGuild`'],
    ['👥 Members', '`48`'],
    ['🌍 Server', '`Thaemine`'],
    ['🏰 Stronghold', '`AinsHome` · `Lv.70`'],
    ['📈 Roster', '`Lv.300`'],
    ['🔬 Deep scan', '`Not run`'],
  ]);
  assert.equal(fields.every((f) => f.inline), true);
  assert.equal(fields.length % 3, 0, 'six facts fill two whole rows');
});

test('/la-roster hidden card omits the server slot when metadata has no world', () => {
  const fields = buildHiddenFields({
    meta: { ...HIDDEN_META, world: undefined },
    guildMembers: [],
    hits: { black: [], white: [] },
    deep: true,
    lang: 'en',
  });

  assert.equal(fields.some((f) => f.name.includes('Server')), false);
  // Five left, so the grid pads rather than stretching a lone field.
  assert.equal(fields.filter((f) => f.inline).length % 3, 0);
  assert.equal(fields.find((f) => f.name.includes('Deep scan')).value, '`Ran`');
});

test('/la-roster hidden hits carry class, ilvl and a badged raid', () => {
  const fields = buildHiddenFields({
    meta: HIDDEN_META,
    guildMembers: new Array(48).fill({}),
    hits: {
      black: [{ name: 'Lungzhu', reason: 'zdps', raid: 'Kazeros Nor' }],
      white: [],
    },
    deep: false,
    lang: 'en',
    statMap: statMapFromRosterCharacters([
      { name: 'Lungzhu', className: 'Bard', itemLevel: 1737.5 },
    ]),
  });
  const hit = fields.find((f) => !f.inline);

  // Whoever reads this is deciding on a raid invite, so the row carries
  // what that needs: class, linked name, ilvl and a badged raid.
  assert.match(hit.name, /Blacklisted guild members \(1\)/u);
  assert.match(hit.value, /\*\*1\.\*\* Bard \*\*\[Lungzhu\]\(\S+\)\*\* · `1737\.50` · `Kazeros Nor`/u);
  assert.match(hit.value, /\nzdps$/u);
});

test('/la-roster card color keeps blacklist-first outcome priority', () => {
  assert.equal(rosterCardColor({ blacklist: {}, watchlist: {}, whitelist: {}, trusted: {} }), 0xed4245);
  assert.equal(rosterCardColor({ watchlist: {}, whitelist: {}, trusted: {} }), 0xfee75c);
  assert.equal(rosterCardColor({ blacklist: null, whitelist: {}, trusted: {} }), 0x57f287);
  assert.equal(rosterCardColor({ blacklist: null, whitelist: null, trusted: {} }), 0x57d6a1);
  assert.equal(rosterCardColor({ blacklist: null, whitelist: null, trusted: null }), 0x5865f2);
});

test('/la-roster checks watchlist roster aliases alongside the existing list lookups', async () => {
  const watchlist = { name: 'Burgerxúcxích', reason: 'vua ngủ gật', allCharacters: ['Hailúa'] };
  const modelQueries = [];
  const readModel = (value) => ({
    findOne(query) {
      modelQueries.push(query);
      return {
        collation(options) {
          assert.deepEqual(options, { locale: 'en', strength: 2 });
          return this;
        },
        lean: async () => value,
      };
    },
  });
  const matches = await loadVisibleRosterMatches([
    { name: 'Hailúa', itemLevel: '1,730' },
    { name: 'Lowalt', itemLevel: '1699' },
  ], 'guild-1', {
    checkBlacklist: async (names, options) => {
      assert.deepEqual(names, ['Hailúa']);
      assert.deepEqual(options, { guildId: 'guild-1' });
      return null;
    },
    checkWhitelist: async (names) => { assert.deepEqual(names, ['Hailúa']); return null; },
    WatchlistModel: readModel(watchlist),
    TrustedUserModel: readModel(null),
  });
  assert.equal(matches.watchlist, watchlist);
  assert.deepEqual(modelQueries, Array(2).fill({
    $or: [{ name: { $in: ['Hailúa'] } }, { allCharacters: { $in: ['Hailúa'] } }],
  }));
});

test('/la-roster folds a watchlist hit into a status line and a report button in every locale', () => {
  const watchId = 'c'.repeat(24);
  for (const lang of ['vi', 'en', 'jp']) {
    const { embed, embeds, evidenceRows } = buildVisibleRosterPresentation({
      name: 'Hailúa', lang, world: 'Thaemine', previousSnapshots: new Map(),
      characters: [
        { name: 'Hailúa', className: 'Souleater', itemLevel: '1730', combatScore: '≈4165.08', world: 'Thaemine' },
        { name: 'Burgerxúcxích', className: 'Breaker', itemLevel: '1730', combatScore: '≈4112.08', world: 'Thaemine' },
      ],
      matches: { watchlist: { _id: watchId, name: 'Burgerxúcxích', reason: 'vua ngủ gật', allCharacters: ['Hailúa', 'Burgerxúcxích'] } },
    });
    const card = embed.toJSON();
    assert.deepEqual(embeds, [embed], 'the roster is the only card');
    assert.equal(card.color, 0xfee75c);
    assert.ok(card.description.startsWith(`⚠️ **${t('listView.labels.watch', lang)}:** **Burgerxúcxích** · *vua ngủ gật*\n\n`), card.description);

    const [button, ...others] = evidenceRows.flatMap(row => row.toJSON().components);
    assert.equal(others.length, 0);
    assert.equal(button.custom_id, `roster_evidence:watch:${watchId}`);
    assert.equal(button.emoji.name, '⚠️');
    assert.equal(button.label, `${t('common.actions.viewEvidence', lang)} · ${t('listView.labels.watch', lang)}`);
  }
});

test('/la-roster orders list hits by severity and keeps trusted status', () => {
  const ids = { black: 'a'.repeat(24), watch: 'b'.repeat(24), white: 'd'.repeat(24) };
  const presentation = buildVisibleRosterPresentation({
    name: 'Listed', lang: 'en', previousSnapshots: new Map(),
    characters: [{ name: 'Listed', className: 'Bard', itemLevel: '1730', combatScore: '3000' }],
    matches: {
      whitelist: { _id: ids.white, name: 'Listed', reason: 'white report' },
      watchlist: { _id: ids.watch, name: 'Listed', reason: 'watch report' },
      blacklist: { _id: ids.black, name: 'Listed', reason: 'black report' },
      trusted: { name: 'Listed', reason: 'trusted report' },
    },
  });
  const description = presentation.embed.toJSON().description;
  assert.equal(presentation.embeds.length, 1);
  assert.equal(presentation.embed.toJSON().color, 0xed4245);
  const positions = ['black report', 'watch report', 'white report', 'trusted report']
    .map(text => description.indexOf(text));
  assert.ok(positions.every(position => position >= 0), description);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.deepEqual(
    presentation.evidenceRows.flatMap(row => row.toJSON().components).map(button => button.custom_id),
    ['black', 'watch', 'white'].map(type => `roster_evidence:${type}:${ids[type]}`),
  );
});

test('/la-roster status lines show the listed or trusted character class icon from the roster', (testContext) => {
  const previous = { Breaker: CLASS_EMOJI_MAP.Breaker, Souleater: CLASS_EMOJI_MAP.Souleater };
  CLASS_EMOJI_MAP.Breaker = '<:breaker:1>';
  CLASS_EMOJI_MAP.Souleater = '<:souleater:2>';
  testContext.after(() => Object.assign(CLASS_EMOJI_MAP, previous));

  const description = buildVisibleRosterPresentation({
    name: 'Hailúa', lang: 'en', previousSnapshots: new Map(),
    characters: [
      { name: 'Hailúa', className: 'Souleater', itemLevel: '1730', combatScore: '4165' },
      { name: 'Burgerxúcxích', className: 'Breaker', itemLevel: '1730', combatScore: '4112' },
    ],
    matches: {
      // The stored name may differ in case from the Bible roster.
      blacklist: { _id: 'a'.repeat(24), name: 'burgerxúcxích', reason: 'zdps' },
      // A listed name that left the roster has no class to show.
      watchlist: { _id: 'b'.repeat(24), name: 'Deletedalt', reason: 'old' },
      trusted: { name: 'Hailúa', reason: 'officer alt' },
    },
  }).embed.toJSON().description;

  assert.ok(description.startsWith(
    `⛔ **${t('listView.labels.black', 'en')}:** <:breaker:1> **burgerxúcxích** · *zdps*\n`
    + `⚠️ **${t('listView.labels.watch', 'en')}:** **Deletedalt** · *old*\n`
    + `🛡️ ${t('dialogue.roster.trusted', 'en', { name: '<:souleater:2> Hailúa' })} · *officer alt*\n\n`,
  ), description);
});

test('/la-roster without list hits has no report buttons', () => {
  const presentation = buildVisibleRosterPresentation({
    name: 'Clean', lang: 'en', previousSnapshots: new Map(),
    characters: [{ name: 'Clean', className: 'Bard', itemLevel: '1730', combatScore: '3000' }],
    matches: {},
  });
  assert.deepEqual(presentation.evidenceRows, []);
});

test('roster scan completion outcome is shared across terminal entry points', () => {
  assert.equal(resolveRosterScanOutcome(null), null);
  assert.equal(resolveRosterScanOutcome({ alts: [] }), 'no-alts');
  assert.equal(resolveRosterScanOutcome({ alts: [{ name: 'Alt' }] }), 'completed');
  assert.equal(resolveRosterScanOutcome({ cancelled: true, alts: [] }), 'stopped-no-alts');
  assert.equal(
    resolveRosterScanOutcome({ pausedForFailureStorm: true, alts: [{ name: 'Alt' }] }),
    'stopped-with-alts'
  );
  assert.equal(resolveRosterScanOutcome({ alts: [] }, { hasRemaining: true }), null);
});

test('continued roster passes merge alts and accumulate scan counters once', () => {
  const session = {
    allDiscoveredAlts: [{ name: 'Existing', itemLevel: 1700 }],
    scannedNames: ['Existing'],
    scanStats: { scanned: 1, attempted: 2, failed: 1, rateLimitRetries: 1 },
  };
  const cumulative = mergeContinuationScanResult(session, {
    alts: [
      { name: 'existing', itemLevel: 1710 },
      { name: 'NewAlt', itemLevel: 1720 },
    ],
    scannedNames: ['NewAlt'],
    checkedCandidates: 1,
    attemptedCandidates: 2,
    failedCandidates: 1,
    rateLimitRetries: 2,
  });

  assert.deepEqual(cumulative.alts.map((alt) => alt.name), ['existing', 'NewAlt']);
  assert.equal(cumulative.alts[0].itemLevel, 1710);
  assert.deepEqual(cumulative.scannedNames, ['Existing', 'NewAlt']);
  assert.equal(cumulative.checkedCandidates, 2);
  assert.equal(cumulative.attemptedCandidates, 4);
  assert.equal(cumulative.failedCandidates, 2);
  assert.equal(cumulative.rateLimitRetries, 3);
});

test('a guild hit whose stored name is in decomposed Unicode still shows its item level', async () => {
  const { statMapFromRosterCharacters } = await import('../bot/handlers/list/trackedAltsRender.js');
  const fields = buildHiddenFields({
    meta: {}, guildMembers: [], hits: { black: [{ name: 'Ame\u0301lie', reason: 'Report' }], white: [] },
    deep: false, lang: 'en',
    statMap: statMapFromRosterCharacters([{ name: 'Amélie', itemLevel: '1700' }]),
  });
  const hitField = fields.find((field) => !field.inline);
  assert.match(hitField.value, /1700\.00/);
});

test('/la-roster omits the Combat Power badge when there is no positive number', () => {
  for (const combatScore of ['', '   ', '?', '0', '0.00', 'N/A', null, undefined]) {
    const line = formatVisibleRosterLine({
      name: 'Traceralt',
      itemLevel: '1800',
      combatScore,
    }, 0, {
      classPrefix: 'Tracer',
    });
    assert.equal(line, '**1.** Tracer Traceralt · `1800`', `combatScore=${JSON.stringify(combatScore)}`);
  }
  assert.equal(
    formatVisibleRosterLine({
      name: 'Traceralt',
      itemLevel: '1800',
      combatScore: '≈6180.57 CP',
    }, 0, { classPrefix: 'Tracer' }),
    '**1.** Tracer Traceralt · `1800` · `≈6180.57 CP`',
  );
});
