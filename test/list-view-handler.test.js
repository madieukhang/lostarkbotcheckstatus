import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import Blacklist from '../bot/models/Blacklist.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import { buildScopedListQuery } from '../bot/utils/scope.js';
import { t as translate } from '../bot/services/i18n/index.js';
import { COLORS } from '../bot/utils/ui.js';
import { getListContext } from '../bot/handlers/list/helpers.js';

import {
  buildBlacklistViewQuery,
  createViewHandlers,
  loadListPage,
} from '../bot/handlers/list/view/index.js';

function makePageLoader(getRows, onLoad) {
  return async ({ page = 0, limit = 8 } = {}) => {
    if (onLoad) await onLoad({ page, limit });
    const rows = typeof getRows === 'function' ? await getRows() : getRows;
    const totalCount = rows.length;
    const clampedPage = totalCount === 0
      ? 0
      : Math.min(Math.max(0, page), Math.max(0, Math.ceil(totalCount / limit) - 1));
    const start = clampedPage * limit;
    return {
      entries: rows.slice(start, start + limit),
      totalCount,
      page: clampedPage,
    };
  };
}

for (const type of ['black', 'trusted']) {
  test(`/la-list view ${type} overlaps locale with data after connecting`, async (t) => {
    let resolveLanguage;
    let resolveConnection;
    const language = new Promise((resolve) => { resolveLanguage = resolve; });
    const connection = new Promise((resolve) => { resolveConnection = resolve; });
    const reads = [];
    const replies = [];
    const entries = [{ name: 'Visible', reason: 'Current report', _listType: 'black', _icon: '⛔', _color: 0xed4245 }];
    if (type === 'trusted') {
      t.mock.method(TrustedUser, 'find', () => ({ sort: () => ({ lean: async () => {
        reads.push('trusted');
        return entries;
      } }) }));
    }
    const pending = createViewHandlers({
      connectDatabase: () => connection,
      getLanguage: () => language,
      loadPage: makePageLoader(entries, () => { reads.push('black'); }),
      loadStatMap: async () => { reads.push('stats'); return new Map(); },
    }).handleListViewCommand({
      guild: { id: 'locale-overlap-guild' }, user: { id: 'locale-overlap-viewer' },
      options: { getString: (key) => key === 'type' ? type : null },
      deferReply: async () => {},
      editReply: async (payload) => {
        replies.push(payload);
        return { createMessageComponentCollector: () => ({ on() {} }) };
      },
    });
    try {
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(reads, [], 'list queries must wait for the connection');
      resolveConnection();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual([...reads], [type, 'stats'], 'data must not wait for the locale query');
      assert.equal(replies.length, 0, 'the complete card still waits for the chosen language');
    } finally {
      resolveConnection();
      resolveLanguage('vi');
      await pending;
    }
    assert.equal(replies.length, 1);
    assert.match(JSON.stringify(replies[0].embeds[0].toJSON()), /Visible/);
  });
}

test('/la-list view keeps the caller locale when list loading fails before language resolves', async (t) => {
  t.mock.method(console, 'error', () => {});
  let resolveLanguage;
  const language = new Promise((resolve) => { resolveLanguage = resolve; });
  let reply;
  const pending = createViewHandlers({
    connectDatabase: async () => {}, getLanguage: () => language,
    loadPage: async () => { throw new Error('list unavailable'); },
    loadStatMap: async () => new Map(),
  }).handleListViewCommand({
    guild: { id: 'error-guild' }, user: { id: 'error-locale-viewer' },
    options: { getString: (key) => key === 'type' ? 'black' : null },
    deferReply: async () => {}, editReply: async (payload) => { reply = payload; },
  });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reply, undefined);
  } finally {
    resolveLanguage('jp');
    await pending;
  }
  assert.ok(reply.embeds[0].toJSON().title.includes(translate('dialogue.listView.failed', 'jp').title));
  assert.match(JSON.stringify(reply.embeds[0].toJSON()), /list unavailable/);
});

for (const revoked of [true, false]) {
  test(`list-view evidence rechecks scope after refresh (revoked=${revoked})`, async t => {
    const original = { _id: 'a'.repeat(24), name: 'Original', reason: 'Initial report', imageUrl: 'https://example.test/image.png', _listType: 'black', _icon: '⛔', _color: 0xed4245 };
    const other = { ...original, _id: 'b'.repeat(24), name: 'Different', reason: 'Wrong row' };
    let rows = [original];
    let collect;
    let imageReads = 0;
    let acknowledged = false;
    let detailReply;
    const handler = createViewHandlers({
      client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en',
      loadStatMap: async () => new Map(), loadPage: makePageLoader(() => rows),
      resolveImageUrl: async entry => { imageReads += 1; return entry.imageUrl; },
    }).handleListViewCommand;
    await handler({
      user: { id: 'viewer' }, guild: { id: 'guild' }, options: { getString: key => key === 'type' ? 'black' : null },
      deferReply: async () => {}, editReply: async () => ({
        createMessageComponentCollector: () => ({ on: (event, callback) => { if (event === 'collect') collect = callback; } }),
      }),
    });
    rows = [other, original];
    await collect({ customId: 'listview_refresh', user: { id: 'viewer' }, deferUpdate: async () => {} });
    t.mock.method(Blacklist, 'findOne', query => {
      assert.equal(acknowledged, true, 'Discord must be acknowledged before evidence I/O');
      assert.deepEqual(query, buildScopedListQuery('black', { _id: original._id }, 'guild'));
      return { lean: async () => revoked ? null : { ...original, reason: 'Current report' } };
    });
    await collect({
      customId: 'listview_evidence', user: { id: 'viewer' }, values: [`black:${original._id}`],
      deferReply: async () => { acknowledged = true; }, editReply: async payload => { detailReply = payload; },
    });
    assert.equal(imageReads, revoked ? 0 : 1);
    const detail = JSON.stringify(detailReply.embeds[0].toJSON());
    assert.doesNotMatch(detail, /Wrong row|Initial report/);
    if (!revoked) assert.match(detail, /Current report/);
  });
}

test('list-view detail carries the History button from two notes', async t => {
  const at = new Date('2026-07-02T00:00:00Z');
  const entry = {
    _id: 'c'.repeat(24), name: 'Noted', reason: 'second', _listType: 'black', _icon: '⛔', _color: 0xed4245,
    notes: [{ at, reason: 'first', raid: '', byUserId: 'a', byName: 'A' }, { at, reason: 'second', raid: '', byUserId: 'b', byName: 'B' }],
  };
  let collect;
  let detailReply;
  await createViewHandlers({
    client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en',
    loadStatMap: async () => new Map(), loadPage: makePageLoader([entry]),
    resolveImageUrl: async () => '',
  }).handleListViewCommand({
    user: { id: 'viewer' }, guild: { id: 'guild' }, options: { getString: key => key === 'type' ? 'black' : null },
    deferReply: async () => {}, editReply: async () => ({
      createMessageComponentCollector: () => ({ on: (event, callback) => { if (event === 'collect') collect = callback; } }),
    }),
  });
  t.mock.method(Blacklist, 'findOne', () => ({ lean: async () => entry }));
  await collect({
    customId: 'listview_evidence', user: { id: 'viewer' }, values: [`black:${entry._id}`],
    deferReply: async () => {}, editReply: async payload => { detailReply = payload; },
  });
  assert.equal(detailReply.components[0].toJSON().components[0].custom_id, `listnote_history:black:${entry._id}:1`);
});

test('list-view Refresh renders an empty notice instead of failing when the last entry was removed', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  let rows = [{ _id: 'a'.repeat(24), name: 'LastRow', reason: 'Report', _listType: 'black', _icon: '⛔', _color: 0xed4245 }];
  let collect;
  const edits = [];
  await createViewHandlers({
    client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en',
    loadStatMap: async () => new Map(), loadPage: makePageLoader(() => rows),
  }).handleListViewCommand({
    user: { id: 'viewer' }, guild: { id: 'guild' }, options: { getString: (key) => (key === 'type' ? 'black' : null) },
    deferReply: async () => {},
    editReply: async (payload) => {
      edits.push(payload);
      return {
        createMessageComponentCollector: () => ({ on: (event, cb) => { if (event === 'collect') collect = cb; } }),
      };
    },
  });

  rows = [];
  await collect({ customId: 'listview_refresh', user: { id: 'viewer' }, deferUpdate: async () => {} });
  // Flush the latest-only render queue microtask.
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(warnings, [], 'refreshing into an empty list must not fail embed validation');
  assert.equal(edits.length, 2);
  const refreshedEmbed = edits[1].embeds[0].toJSON();
  assert.ok(refreshedEmbed.description && refreshedEmbed.description.length > 0);
  assert.ok(refreshedEmbed.title.includes(translate('listView.empty.typedTitle', 'en', { label: 'blacklist' })));
});

test('list-view collector survives a button Discord has already expired', async t => {
  t.mock.method(console, 'warn', () => {});
  let collect;
  const handler = createViewHandlers({
    client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en',
    loadStatMap: async () => new Map(),
    loadPage: makePageLoader([{ _id: 'a'.repeat(24), name: 'Original', reason: 'Initial report', _listType: 'black', _icon: '⛔', _color: 0xed4245 }]),
  }).handleListViewCommand;
  await handler({
    user: { id: 'viewer' }, guild: { id: 'guild' }, options: { getString: key => key === 'type' ? 'black' : null },
    deferReply: async () => {}, editReply: async () => ({
      createMessageComponentCollector: () => ({ on: (event, callback) => { if (event === 'collect') collect = callback; } }),
    }),
  });

  // A rejection here reaches process-lifecycle, which exits the bot.
  await assert.doesNotReject(collect({
    customId: 'listview_next', user: { id: 'viewer' },
    deferUpdate: async () => { throw Object.assign(new Error('Unknown interaction'), { code: 10062 }); },
  }));
});

test('blacklist view scope query uses the first matching policy rule', () => {
  assert.deepEqual(
    buildBlacklistViewQuery({ isOwnerGuild: true, scopeFilter: 'all', viewGuildId: 'g1' }),
    {}
  );
  assert.deepEqual(
    buildBlacklistViewQuery({ isOwnerGuild: false, scopeFilter: 'global', viewGuildId: 'g1' }),
    { $or: [{ scope: 'global' }, { scope: { $exists: false } }] }
  );
  assert.deepEqual(
    buildBlacklistViewQuery({ isOwnerGuild: true, scopeFilter: 'server', viewGuildId: 'g1' }),
    { scope: 'server' }
  );
  assert.deepEqual(
    buildBlacklistViewQuery({ isOwnerGuild: false, scopeFilter: 'server', viewGuildId: 'g1' }),
    { scope: 'server', guildId: 'g1' }
  );
});

test('list-view reset is owner-only and leaves the result card intact', async () => {
  let collect;
  let parentPayload;
  let reads = 0;
  const handler = createViewHandlers({
    client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en', loadStatMap: async () => new Map(),
    loadPage: makePageLoader(
      [{ _id: 'a'.repeat(24), name: 'Onlychar', reason: 'Report', imageUrl: 'https://example.test/evidence.png', _listType: 'black', _icon: '⛔', _color: 0xed4245 }],
      () => { reads += 1; },
    ),
  }).handleListViewCommand;
  await handler({
    user: { id: 'owner' }, guild: { id: 'guild' }, options: { getString: key => key === 'type' ? 'black' : null },
    deferReply: async () => {},
    editReply: async payload => {
      parentPayload = payload;
      return { createMessageComponentCollector: () => ({ on: (event, callback) => { if (event === 'collect') collect = callback; } }) };
    },
  });
  let reset;
  await collect({
    customId: 'listview_evidence', user: { id: 'owner' }, values: ['none'],
    message: { components: parentPayload.components }, update: async payload => { reset = payload; },
  });
  assert.deepEqual(Object.keys(reset), ['components']);
  assert.equal(reads, 1);
  assert.deepEqual(reset.components[0], parentPayload.components[0].toJSON());
  let denied = false;
  await collect({
    customId: 'listview_evidence', user: { id: 'outsider' }, values: ['none'],
    reply: async () => { denied = true; }, update: () => assert.fail('Other users must not reset the session'),
  });
  assert.equal(denied, true);
});

test('/la-list view acknowledges before rejecting DM usage with an ephemeral alert', async () => {
  const calls = [];
  const interaction = {
    guild: null,
    user: { id: 'viewer-1' },
    options: {
      getString: () => {
        throw new Error('options should not be read before guild check');
      },
    },
    deferReply: async (payload) => calls.push({ method: 'deferReply', payload }),
    editReply: async (payload) => calls.push({ method: 'editReply', payload }),
  };

  const { handleListViewCommand } = createViewHandlers({ client: {} });
  await handleListViewCommand(interaction);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'deferReply');
  assert.equal(calls[0].payload.flags, MessageFlags.Ephemeral);
  assert.equal(calls[1].method, 'editReply');
  assert.equal(calls[1].payload.embeds.length, 1);
});

test('/la-list view loads all list collections concurrently and keeps global recency order', async () => {
  const rowsByType = {
    black: [{ name: 'Black', addedAt: new Date('2026-01-01T00:00:00Z') }],
    white: [{ name: 'White', addedAt: new Date('2026-03-01T00:00:00Z') }],
    watch: [{ name: 'Watch', addedAt: new Date('2026-02-01T00:00:00Z') }],
  };
  let activeQueries = 0;
  let maxActiveQueries = 0;

  const resolveListContext = (listType) => ({
    label: `${listType}-label`,
    color: `${listType}-color`,
    icon: `${listType}-icon`,
    model: {
      async countDocuments() {
        return rowsByType[listType].length;
      },
      find() {
        return {
          sort() {
            return {
              limit(n) {
                return {
                  async lean() {
                    activeQueries += 1;
                    maxActiveQueries = Math.max(maxActiveQueries, activeQueries);
                    await new Promise((resolve) => setImmediate(resolve));
                    activeQueries -= 1;
                    return rowsByType[listType].slice(0, n);
                  },
                };
              },
            };
          },
        };
      },
    },
  });

  const { entries, totalCount, page } = await loadListPage({
    isOwnerGuild: true,
    scopeFilter: '',
    type: 'all',
    viewGuildId: 'guild-1',
  }, { resolveListContext });

  assert.equal(maxActiveQueries, 3);
  assert.equal(totalCount, 3);
  assert.equal(page, 0);
  assert.deepEqual(entries.map((entry) => entry.name), ['White', 'Watch', 'Black']);
  assert.deepEqual(entries.map((entry) => entry._listType), ['white', 'watch', 'black']);
  assert.equal(entries[0]._label, 'white-label');
});

test('/la-list view caches visited DB pages for pagination and reloads only on refresh', async () => {
  let loadCalls = 0;
  let statLoadCalls = 0;
  let fetchReplyCalls = 0;
  let collectHandler = null;
  const messageEdits = [];
  const buildRows = (count) => Array.from({ length: count }, (_, index) => ({
    name: `Blocked${index + 1}`,
    reason: 'test',
    addedAt: new Date(2026, 0, count - index),
    _listType: 'black',
    _label: 'Blacklist',
    _color: 0xed4245,
    _icon: '⛔',
  }));
  let currentRows = buildRows(11);
  const replyMessage = {
    createMessageComponentCollector() {
      return {
        on(event, handler) {
          if (event === 'collect') collectHandler = handler;
          return this;
        },
      };
    },
  };
  const interaction = {
    guild: { id: 'guild-live-view' },
    user: { id: 'viewer-live' },
    options: {
      getString: (name) => (name === 'type' ? 'black' : null),
    },
    deferReply: async () => {},
    editReply: async (payload) => {
      messageEdits.push(payload);
      return replyMessage;
    },
    fetchReply: async () => {
      fetchReplyCalls += 1;
      return replyMessage;
    },
  };
  const { handleListViewCommand } = createViewHandlers({
    client: { guilds: { fetch: async () => ({ name: 'Guild' }) } },
    connectDatabase: async () => {},
    loadPage: makePageLoader(() => currentRows, () => {
      loadCalls += 1;
    }),
    loadStatMap: async () => {
      statLoadCalls += 1;
      return new Map();
    },
    getLanguage: async () => 'en',
  });

  await handleListViewCommand(interaction);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchReplyCalls, 0);
  assert.equal(loadCalls, 1);
  assert.equal(statLoadCalls, 1);
  assert.match(messageEdits[0].embeds[0].toJSON().description, /Blocked8/u);
  assert.doesNotMatch(messageEdits[0].embeds[0].toJSON().description, /Blocked9/u);

  const click = async (customId) => collectHandler({
    customId,
    user: { id: 'viewer-live' },
    deferUpdate: async () => {},
  });

  await click('listview_next');
  assert.equal(loadCalls, 2, 'an unvisited page loads its DB slice on demand');
  assert.equal(statLoadCalls, 2, 'an unvisited page loads scoped snapshots for its visible rows');
  assert.match(messageEdits.at(-1).embeds[0].toJSON().description, /Blocked9/u);

  currentRows = buildRows(12);
  await click('listview_prev');
  assert.equal(loadCalls, 2, 'returning to a visited page reuses the cached page slice');
  assert.equal(statLoadCalls, 2, 'returning to a cached page reuses its cached stat map');
  assert.match(messageEdits.at(-1).embeds[0].toJSON().title, /11 entries/);

  currentRows = buildRows(13);
  await click('listview_refresh');
  assert.equal(loadCalls, 3, 'the refresh button should explicitly reload the current page');
  assert.equal(statLoadCalls, 3, 'the refresh button should reload the stat map too');
  assert.match(messageEdits.at(-1).embeds[0].toJSON().title, /13 entries/);
});

test('/la-list view loads page entries then scoped snapshots for visible names only, rendering once', async () => {
  let collectHandler = null;
  let entriesStarted = false;
  let requestedStatNames = null;
  let releaseLoads;
  const messageEdits = [];
  const loadGate = new Promise((resolve) => {
    releaseLoads = resolve;
  });
  const replyMessage = {
    createMessageComponentCollector() {
      return {
        on(event, handler) {
          if (event === 'collect') collectHandler = handler;
          return this;
        },
      };
    },
  };
  const interaction = {
    guild: { id: 'guild-first-render' },
    user: { id: 'viewer-first-render' },
    options: {
      getString: (name) => (name === 'type' ? 'black' : null),
    },
    deferReply: async () => {},
    editReply: async (payload) => {
      messageEdits.push(payload);
      return replyMessage;
    },
  };
  const { handleListViewCommand } = createViewHandlers({
    client: { guilds: { cache: new Map() } },
    connectDatabase: async () => {},
    getLanguage: async () => 'en',
    loadStatMap: async ({ names } = {}) => {
      requestedStatNames = names;
      return new Map([['fastfirst', { name: 'Fastfirst', classId: 'bard' }]]);
    },
    loadPage: async () => {
      entriesStarted = true;
      await loadGate;
      return {
        entries: [{
          name: 'Fastfirst',
          allCharacters: ['Fastfirst', 'Fastalt'],
          reason: 'test',
          addedAt: new Date('2026-01-01T00:00:00Z'),
          _listType: 'black',
          _label: 'Blacklist',
          _color: 0xed4245,
          _icon: '⛔',
        }],
        totalCount: 1,
        page: 0,
      };
    },
  });

  const commandPromise = handleListViewCommand(interaction);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(entriesStarted, true);
  assert.equal(requestedStatNames, null, 'scoped snapshots wait for the visible page names');
  assert.equal(messageEdits.length, 0, 'an incomplete page should never be displayed');

  releaseLoads();
  await commandPromise;

  assert.deepEqual(requestedStatNames, ['Fastfirst', 'Fastalt']);
  assert.equal(messageEdits.length, 1, 'the complete page should render once');
  assert.match(messageEdits[0].embeds[0].toJSON().description, /Bard \*\*\[Fastfirst\]/u);
  assert.equal(typeof collectHandler, 'function');
});

// Opens a view over fixed rows and returns the collector's click handler and
// the replies edited into the view message.
async function openListView({ type = 'black', entries, ...deps }) {
  let collect;
  const replies = [];
  await createViewHandlers({
    client: {}, connectDatabase: async () => {}, getLanguage: async () => 'en',
    loadStatMap: async () => new Map(), loadPage: makePageLoader(entries),
    ...deps,
  }).handleListViewCommand({
    user: { id: 'viewer' }, guild: { id: 'guild' },
    options: { getString: key => (key === 'type' ? type : null) },
    deferReply: async () => {},
    editReply: async payload => {
      replies.push(payload);
      return { createMessageComponentCollector: () => ({ on: (event, callback) => { if (event === 'collect') collect = callback; } }) };
    },
  });
  return { click: payload => collect({ user: { id: 'viewer' }, ...payload }), replies };
}

const blacklistRow = (name, extra = {}) => ({
  _id: 'c'.repeat(24), name, reason: 'Report', _listType: 'black', _label: 'Blacklist', _icon: '⛔', _color: 0xed4245, ...extra,
});

// Opens the evidence card of one row and returns the card's embed.
async function openEvidence(t, loadEvidenceEntry) {
  t.mock.method(console, 'warn', () => {});
  const { click } = await openListView({ entries: [blacklistRow('Shown')], loadEvidenceEntry, resolveImageUrl: async () => '' });
  let detail;
  await click({
    customId: 'listview_evidence', values: [`black:${'c'.repeat(24)}`],
    deferReply: async () => {}, editReply: async payload => { detail = payload; },
  });
  return detail.embeds[0].toJSON();
}

test('list-view page buttons stop at the first and last page and acknowledge each click', async () => {
  const entries = Array.from({ length: 11 }, (_, index) => blacklistRow(`Row${index + 1}x`, { addedAt: new Date(2026, 0, 11 - index) }));
  const { click, replies } = await openListView({ entries });
  let acknowledged = 0;
  const press = customId => click({ customId, deferUpdate: async () => { acknowledged += 1; } });
  // A page past either end renders an empty description, which the embed
  // builder rejects; the render queue only logs that, so count the renders.
  const pageLabel = () => replies.at(-1).components[0].toJSON().components[1].label;

  await press('listview_prev');
  assert.equal(replies.length, 2);
  assert.equal(pageLabel(), '1 / 2');
  assert.match(replies.at(-1).embeds[0].toJSON().description, /Row1x/u);
  await press('listview_next');
  await press('listview_next');
  assert.equal(replies.length, 4);
  assert.equal(pageLabel(), '2 / 2');
  assert.match(replies.at(-1).embeds[0].toJSON().description, /Row9x/u);
  assert.equal(acknowledged, 3);
});

test('list-view evidence of an entry removed since the view opened gets the expired notice', async t => {
  const card = await openEvidence(t, async () => null);
  assert.ok(card.title.includes(translate('dialogue.check.entryRemoved', 'en').title));
  assert.equal(card.color, COLORS.muted);
});

test('list-view evidence card leaves out the list line the view already shows', async t => {
  const card = await openEvidence(t, async () => blacklistRow('Shown'));
  assert.ok(card.title.includes('Shown'));
  const listField = translate('listView.evidence.list', 'en');
  assert.equal((card.fields || []).some(field => field.name === listField), false);
});

test('list-view evidence lookup failure answers with a failure notice', async t => {
  const card = await openEvidence(t, async () => { throw new Error('db down'); });
  assert.ok(card.title.includes(translate('dialogue.listView.failed', 'en').title));
  assert.equal(card.color, COLORS.danger);
});

for (const type of ['all', 'black']) {
  test(`an empty ${type} list view names the list it opened`, async () => {
    const { replies } = await openListView({ type, entries: [] });
    const notice = replies[0].embeds[0].toJSON();
    const label = type === 'all' ? null : getListContext(type).label;
    const copy = type === 'all'
      ? { title: translate('listView.empty.allTitle', 'en'), description: translate('listView.empty.allDescription', 'en') }
      : { title: translate('listView.empty.typedTitle', 'en', { label }), description: translate('listView.empty.typedDescription', 'en', { label }) };
    assert.ok(notice.title.includes(copy.title), notice.title);
    assert.equal(notice.description, copy.description);
  });
}

test('/la-list view type:all scope:all reads all three lists', async () => {
  const counted = [];
  const fetched = [];
  const resolveListContext = (listType) => ({
    label: listType, color: 0, icon: '',
    model: {
      async countDocuments() { counted.push(listType); return 1; },
      find() {
        return {
          sort() {
            return {
              limit() {
                return {
                  async lean() { fetched.push(listType); return [{ name: listType }]; },
                };
              },
            };
          },
        };
      },
    },
  });
  const result = await loadListPage({ isOwnerGuild: false, scopeFilter: 'all', type: 'all', viewGuildId: 'g1' }, { resolveListContext });
  assert.equal(result.totalCount, 3);
  assert.deepEqual(counted.sort(), ['black', 'watch', 'white']);
  assert.deepEqual(fetched.sort(), ['black', 'watch', 'white']);
});
