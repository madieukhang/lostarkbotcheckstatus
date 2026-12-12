import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { EmbedBuilder } from 'discord.js';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/test';
process.env.SENIOR_APPROVER_IDS = 'senior-1';
process.env.OFFICER_APPROVER_IDS = 'officer-1';

const { disconnectDB } = await import('../bot/db.js');
const { default: Blacklist } = await import('../bot/models/Blacklist.js');
const { default: GuildConfig } = await import('../bot/models/GuildConfig.js');
const { default: PendingApproval } = await import('../bot/models/PendingApproval.js');
const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
const { default: TrustedUser } = await import('../bot/models/TrustedUser.js');
const { default: UserPreference } = await import('../bot/models/UserPreference.js');
const { clearUserLanguageCache } = await import('../bot/services/i18n/index.js');
const { bibleClient } = await import('../bot/services/roster/bibleClient.js');
const { createBulkServices } = await import('../bot/handlers/list/services/bulk.js');
const {
  buildUnusableRosterResult,
  createListAddExecutor,
} = await import('../bot/handlers/list/services/addExecutor.js');
const { createMultiaddConfirmButtonHandler } = await import('../bot/handlers/list/multiadd/confirmButton.js');
const { createMultiaddApprovalButtonHandler } = await import('../bot/handlers/list/multiadd/approvalButton.js');
const { buildTemplateReply } = await import('../bot/handlers/list/multiadd/ui.js');
const { mockPendingApprovalModel } = await import('./helpers/pending-approval-model.js');

const queryOf = (value) => ({ collation() { return this; }, lean: async () => value });

test('D1: double-clicking Confirm executes the batch once and expires the racing click', async (t) => {
  clearUserLanguageCache();
  t.after(() => clearUserLanguageCache());

  let releaseLang;
  const langGate = new Promise((resolve) => { releaseLang = resolve; });
  t.mock.method(UserPreference, 'findOne', () => ({
    lean: async () => {
      await langGate;
      return { language: 'en' };
    },
  }));

  const pending = new Map([['req-race', {
    requesterId: 'officer-1',
    requesterTag: 'Officer#0001',
    requesterDisplayName: 'Officer',
    guildId: 'guild-1',
    channelId: 'channel-1',
    rows: [{ name: 'Alpha', type: 'black', reason: 'Report', raid: 'Serca Hard' }],
  }]]);
  let executions = 0;
  const handler = createMultiaddConfirmButtonHandler({
    client: {},
    multiaddPending: pending,
    clearMultiaddPending: (id) => pending.delete(id),
    sendBulkApprovalToApprovers: async () => assert.fail('officer executes directly'),
    broadcastBulkAdd: async () => {},
    executeBulkMultiadd: async () => {
      executions += 1;
      return { added: [{ name: 'Alpha', type: 'black' }], skipped: [], retryable: [], failed: [] };
    },
    buildBulkSummaryEmbed: () => new EmbedBuilder().setTitle('Summary'),
  });

  const makeClick = () => {
    const updates = [];
    const edits = [];
    return {
      updates,
      edits,
      customId: 'multiadd_confirm:req-race',
      user: { id: 'officer-1', tag: 'Officer#0001', send: async () => {} },
      guild: { id: 'guild-1' },
      update: async (payload) => updates.push(payload),
      editReply: async (payload) => edits.push(payload),
      reply: async () => {},
    };
  };

  const first = makeClick();
  const second = makeClick();
  const both = Promise.all([handler(first), handler(second)]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  releaseLang();
  await both;

  assert.equal(executions, 1, 'concurrent Confirm clicks must only execute once');
  const expiredCount = [first, second].filter((c) => c.updates[0]?.embeds?.[0]?.toJSON().title.startsWith('⌛')).length;
  assert.equal(expiredCount, 1, 'the losing click must receive the expired notice');
});

test('D2a: Bible outage is marked retryable in addExecutor and bucketed in bulk.js', async (t) => {
  const outage = await buildUnusableRosterResult('Char', { hasValidRoster: false, failReason: 'HTTP 429' }, 'en');
  assert.equal(outage.retryable, true);

  const missing = await buildUnusableRosterResult(
    'MissingChar',
    { hasValidRoster: false, failReason: null },
    'en',
    { fetchSuggestions: async () => [] },
  );
  assert.notEqual(missing.retryable, true);

  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  t.after(disconnectDB);

  const { executeBulkMultiadd, buildBulkSummaryEmbed } = createBulkServices({
    client: {},
    executeListAddToDatabase: async (payload) => {
      if (payload.name === 'Retryme') {
        return { ok: false, retryable: true, content: 'lostark.bible is temporarily unavailable' };
      }
      if (payload.name === 'RaceDup') {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
      return { ok: true, entry: { name: payload.name } };
    },
  });

  const rows = [
    { name: 'AddedOne', type: 'black', reason: 'r', raid: 'Serca Hard', scope: 'global', rowNum: 2 },
    { name: 'Retryme', type: 'black', reason: 'r', raid: 'Serca Hard', scope: 'global', rowNum: 3 },
    { name: 'RaceDup', type: 'black', reason: 'r', raid: 'Serca Hard', scope: 'global', rowNum: 4 },
  ];
  const results = await executeBulkMultiadd(rows, { requesterId: 'officer-1', guildId: 'guild-1' });

  assert.equal(results.added.length, 1);
  assert.equal(results.retryable.length, 1);
  assert.equal(results.retryable[0].name, 'Retryme');
  assert.equal(results.retryable[0].row.name, 'Retryme');
  assert.equal(results.skipped.length, 1);
  assert.equal(results.skipped[0].name, 'RaceDup');
  assert.equal(results.skipped[0].reason, 'duplicate (already in list)');
  assert.equal(results.failed.length, 0);

  const embed = buildBulkSummaryEmbed(results, { requesterDisplayName: 'Officer' }, 'en');
  const fieldNames = embed.toJSON().fields.map((f) => f.name);
  assert.ok(fieldNames.some((n) => n.includes('🔄')), `expected retryable field in ${JSON.stringify(fieldNames)}`);
});

test('D2b: Senior bulk approval keeps retryable rows on PendingApproval and completes on retry', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  const initialRows = [
    { name: 'RowOne', type: 'black', reason: 'R1', raid: 'Serca Hard', scope: 'global' },
    { name: 'RowTwo', type: 'black', reason: 'R2', raid: 'Serca Hard', scope: 'global' },
  ];
  const { get: getPending } = mockPendingApprovalModel(t, PendingApproval, {
    requestId: 'bulk-retry',
    action: 'bulk',
    guildId: 'guild-1',
    channelId: 'channel-1',
    requestedByUserId: 'member-1',
    requestedByDisplayName: 'Member',
    approverIds: ['senior-1'],
    bulkRows: initialRows,
  });

  const broadcasts = [];
  const notifications = [];
  let pass = 0;
  const handler = createMultiaddApprovalButtonHandler({
    client: {
      guilds: {
        fetch: async () => ({
          id: 'guild-1',
          channels: {
            fetch: async () => ({
              isTextBased: () => true,
              send: async (msg) => notifications.push(msg),
            }),
          },
        }),
      },
    },
    executeBulkMultiadd: async (rows) => {
      pass += 1;
      if (pass === 1) {
        return {
          added: [{ name: rows[0].name, type: rows[0].type }],
          skipped: [],
          retryable: [{ row: rows[1], name: rows[1].name, reason: 'Bible unavailable' }],
          failed: [],
        };
      }
      return {
        added: rows.map((row) => ({ name: row.name, type: row.type })),
        skipped: [],
        retryable: [],
        failed: [],
      };
    },
    broadcastBulkAdd: async (added) => broadcasts.push(added.map((r) => r.name)),
    buildBulkSummaryEmbed: () => new EmbedBuilder().setTitle('Summary'),
    syncApproverDmMessages: async () => {},
  });

  const edits = [];
  const click = () => ({
    customId: 'multiaddapprove_approve:bulk-retry',
    user: { id: 'senior-1', tag: 'Senior#0001' },
    message: { id: 'dm-1' },
    deferUpdate: async () => {},
    editReply: async (payload) => edits.push(payload),
    followUp: async () => {},
  });

  await handler(click());

  const remaining = getPending();
  assert.ok(remaining, 'PendingApproval must stay alive while retryable rows remain');
  assert.equal(remaining.bulkRows.length, 1);
  assert.equal(remaining.bulkRows[0].name, 'RowTwo');
  assert.equal(remaining.processingAction, undefined, 'decision lease must be cleared for Retry or Reject');
  assert.deepEqual(broadcasts, [['RowOne']]);
  assert.equal(notifications.length, 0, 'do not send final completion notice while retryable rows remain');

  const retryRow = edits.at(-1).components[0].toJSON().components;
  assert.equal(retryRow[0].custom_id, 'multiaddapprove_approve:bulk-retry');
  assert.equal(retryRow[1].custom_id, 'multiaddapprove_reject:bulk-retry');

  await handler(click());

  assert.equal(getPending(), null, 'PendingApproval must be deleted once retry succeeds');
  assert.deepEqual(broadcasts, [['RowOne'], ['RowTwo']]);
  assert.equal(notifications.length, 1);
  assert.deepEqual(edits.at(-1).components, []);
});

test('D2c & D4: direct confirm falls back to requester DM when token expires and queues retryable rows', async (t) => {
  clearUserLanguageCache();
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.after(() => clearUserLanguageCache());

  const retryRow = { name: 'SlowChar', type: 'black', reason: 'Report', raid: 'Serca Hard', scope: 'global' };
  const pending = new Map([['req-direct', {
    requesterId: 'officer-1',
    requesterTag: 'Officer#0001',
    requesterDisplayName: 'Officer',
    guildId: 'guild-1',
    channelId: 'channel-1',
    rows: [retryRow],
  }]]);

  const dms = [];
  const handler = createMultiaddConfirmButtonHandler({
    client: {},
    multiaddPending: pending,
    clearMultiaddPending: (id) => pending.delete(id),
    sendBulkApprovalToApprovers: async () => assert.fail('officer executes directly'),
    broadcastBulkAdd: async () => {},
    executeBulkMultiadd: async () => ({
      added: [],
      skipped: [],
      retryable: [{ row: retryRow, name: retryRow.name, reason: 'Bible unavailable' }],
      failed: [],
    }),
    buildBulkSummaryEmbed: () => new EmbedBuilder().setTitle('Summary'),
  });

  await handler({
    customId: 'multiadd_confirm:req-direct',
    user: { id: 'officer-1', tag: 'Officer#0001', send: async (msg) => dms.push(msg) },
    guild: { id: 'guild-1' },
    update: async () => {},
    editReply: async () => { throw new Error('Unknown Webhook'); },
    reply: async () => {},
  });

  assert.equal(dms.length, 1, 'expired interaction token must fall back to requester DM');
  assert.equal(pending.size, 1, 'remaining retryable rows must be queued in multiaddPending');
  const [retryId] = pending.keys();
  const buttons = dms[0].components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, `multiadd_confirm:${retryId}`);
  assert.equal(buttons[1].custom_id, `multiadd_cancel:${retryId}`);
  pending.forEach((entry) => { if (entry?.expiryTimer) clearTimeout(entry.expiryTimer); });
});

test('D3: addExecutor detects an existing entry stored under another alt of the live roster', async (t) => {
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

test('D5: template card lists raid under Required columns and not under Optional columns', async () => {
  const reply = await buildTemplateReply('en');
  const fields = reply.embeds[0].toJSON().fields;
  const requiredField = fields[0].value;
  const optionalField = fields[1].value;

  assert.ok(requiredField.includes('`raid`'), `required field should list raid: ${requiredField}`);
  assert.ok(!optionalField.includes('`raid`'), `optional field should not list raid: ${optionalField}`);
});

test('D6: member bulk confirm does not delete PendingApproval if saving DM metadata fails after DMs were delivered', async (t) => {
  clearUserLanguageCache();
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  let deleted = false;
  t.mock.method(PendingApproval, 'create', async (doc) => doc);
  t.mock.method(PendingApproval, 'updateOne', async () => { throw new Error('transient db write error'); });
  t.mock.method(PendingApproval, 'deleteOne', async () => { deleted = true; return { deletedCount: 1 }; });

  const pending = new Map([['req-dm-safe', {
    requesterId: 'member-9',
    requesterTag: 'Member#0009',
    requesterDisplayName: 'Member',
    guildId: 'guild-1',
    channelId: 'channel-1',
    rows: [{ name: 'Alpha', type: 'black', reason: 'Report', raid: 'Serca Hard', scope: 'global' }],
  }]]);

  const edits = [];
  const handler = createMultiaddConfirmButtonHandler({
    client: { guilds: { fetch: async () => ({ id: 'guild-1', name: 'Guild' }) } },
    multiaddPending: pending,
    clearMultiaddPending: (id) => pending.delete(id),
    sendBulkApprovalToApprovers: async () => ({
      success: true,
      deliveredApproverIds: ['senior-1'],
      deliveredDmMessages: [{ approverId: 'senior-1', channelId: 'dm', messageId: 'm1' }],
    }),
    broadcastBulkAdd: async () => {},
    executeBulkMultiadd: async () => assert.fail('member submits for approval'),
    buildBulkSummaryEmbed: () => new EmbedBuilder(),
  });

  await handler({
    customId: 'multiadd_confirm:req-dm-safe',
    user: { id: 'member-9', tag: 'Member#0009' },
    guild: { id: 'guild-1', name: 'Guild' },
    update: async () => {},
    editReply: async (payload) => edits.push(payload),
    reply: async () => {},
  });

  assert.equal(deleted, false, 'PendingApproval must stay alive once Senior DMs are delivered');
  assert.ok(edits.at(-1)?.embeds?.[0]?.toJSON().title.includes('Waiting for Senior approval'));
});

test('bulk approval DM falls back to interaction.message.edit when the 15m webhook token expires', async (t) => {
  clearUserLanguageCache();
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(console, 'warn', () => {});
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  mockPendingApprovalModel(t, PendingApproval, {
    requestId: 'bulk-expired-token',
    action: 'bulk',
    guildId: 'guild-1',
    channelId: 'channel-1',
    requestedByUserId: 'member-1',
    requestedByDisplayName: 'Member',
    approverIds: ['senior-1'],
    bulkRows: [{ name: 'RowOne', type: 'black', reason: 'Report', raid: 'Serca Hard', scope: 'global' }],
  });

  const directMessageEdits = [];
  const syncOptions = [];
  const handler = createMultiaddApprovalButtonHandler({
    client: {
      guilds: {
        fetch: async () => ({
          id: 'guild-1',
          channels: { fetch: async () => ({ isTextBased: () => true, send: async () => {} }) },
        }),
      },
    },
    executeBulkMultiadd: async (rows) => ({
      added: rows.map((row) => ({ name: row.name, type: row.type })),
      skipped: [],
      retryable: [],
      failed: [],
    }),
    broadcastBulkAdd: async () => {},
    buildBulkSummaryEmbed: () => new EmbedBuilder().setTitle('Final Summary'),
    syncApproverDmMessages: async (_payload, _build, options) => { syncOptions.push(options); },
  });

  let editReplyCalls = 0;
  await handler({
    customId: 'multiaddapprove_approve:bulk-expired-token',
    user: { id: 'senior-1', tag: 'Senior#0001' },
    message: {
      id: 'dm-expired-1',
      edit: async (payload) => directMessageEdits.push(payload),
    },
    deferUpdate: async () => {},
    editReply: async () => {
      editReplyCalls += 1;
      if (editReplyCalls >= 2) throw new Error('Invalid Webhook Token');
    },
    followUp: async () => {},
  });

  assert.equal(directMessageEdits.length, 1);
  assert.equal(directMessageEdits[0].embeds[0].toJSON().title, 'Final Summary');
  assert.deepEqual(directMessageEdits[0].components, []);
  assert.equal(syncOptions[0]?.excludeMessageId, 'dm-expired-1');
});
