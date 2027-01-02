import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { clearMetaCache } from '../bot/utils/cache/metaCache.js';
import { clearNameSuggestionCache } from '../bot/services/roster/search.js';
import { bibleClient } from '../bot/services/roster/bibleClient.js';
import { buildRosterCharacters } from '../bot/services/roster/buildRosterCharacters.js';
import { buildUnusableRosterResult } from '../bot/handlers/list/services/addExecutor.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

test('a transient Bible failure on approve keeps the request and offers a retry', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  const payload = {
    requestId: 'request-id', type: 'black', scope: 'global', guildId: 'guild',
    name: 'Flakyname', reason: 'Report', raid: 'Kazeros Hard', requestedByDisplayName: 'Requester',
  };
  const pending = mockPendingApprovalModel(t, PendingApproval, { ...payload, approverIds: ['approver'] });
  const deletes = [];
  t.mock.method(PendingApproval, 'deleteOne', async (filter) => { deletes.push(filter); return { deletedCount: 1 }; });

  const edits = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async () => ({ ok: false, retryable: true, content: 'lostark.bible did not answer this time.', embeds: [] }),
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => assert.fail('Nothing was added'),
    notifyRequesterAboutDecision: async () => assert.fail('The request is not decided yet'),
  });
  await handler({
    customId: 'listadd_approve:request-id', user: { id: 'approver', tag: 'Approver' },
    message: { id: 'clicked' }, deferUpdate: async () => {},
    editReply: async (value) => edits.push(value),
  });

  assert.equal(deletes.length, 0, 'a retryable failure must keep the request');
  const card = edits.at(-1);
  const buttons = card.components.flatMap((row) => row.toJSON().components);
  assert.deepEqual(buttons.map((b) => b.custom_id), ['listadd_approve:request-id']);
  assert.equal(pending.get().processingToken, undefined, 'the claim is released for the retry');
});

test('approving while Bible serves an unreadable 200 page keeps the pending request and resend schedule', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  clearMetaCache();
  clearNameSuggestionCache();
  t.after(async () => {
    clearUserLanguageCache();
    clearMetaCache();
    clearNameSuggestionCache();
    await disconnectDB();
  });

  t.mock.method(bibleClient, 'fetch', async () => new Response(
    '<html><head><title>Maintenance</title></head><body><h1>Updating</h1></body></html>',
    { status: 200 },
  ));

  const payload = {
    requestId: 'auto-maint-id', type: 'white', scope: 'global', guildId: 'guild',
    name: 'Supportmaint', reason: 'Good buffs', raid: 'Serca Master',
    source: 'auto-whitelist-local', requestedByDisplayName: 'Artist',
  };
  const pending = mockPendingApprovalModel(t, PendingApproval, { ...payload, approverIds: ['approver'] });
  const deletes = [];
  const clearedResends = [];
  t.mock.method(PendingApproval, 'deleteOne', async (filter) => { deletes.push(filter); return { deletedCount: 1 }; });

  const edits = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async ({ name, lang }) => {
      const roster = await buildRosterCharacters(name, { hiddenRosterFallback: true, allowScraperApi: false, retryOnRateLimit: false });
      return buildUnusableRosterResult(name, roster, lang, { fetchSuggestions: async () => [] });
    },
    syncApproverDmMessages: async () => {},
    broadcastListChange: async () => assert.fail('Nothing was added'),
    notifyRequesterAboutDecision: async () => assert.fail('The request is not decided yet'),
    onAutoWhitelistCleared: async (name) => { clearedResends.push(name); },
  });
  await handler({
    customId: 'listadd_approve:auto-maint-id', user: { id: 'approver', tag: 'Approver' },
    client: { guilds: { cache: new Map() } },
    message: { id: 'clicked' }, deferUpdate: async () => {},
    editReply: async (value) => edits.push(value),
  });

  assert.equal(deletes.length, 0, 'an unreadable 200 page must not delete PendingApproval');
  assert.deepEqual(clearedResends, [], 'an unreadable 200 page must keep the auto-proposal resend schedule');
  const card = edits.at(-1);
  const detailsField = card.embeds[0].toJSON().fields?.find((field) => /lostark\.bible did not answer/.test(field.value));
  assert.ok(detailsField, 'retry card must explain that lostark.bible did not answer');
  const buttons = card.components.flatMap((row) => row.toJSON().components);
  assert.deepEqual(buttons.map((b) => b.custom_id), ['listadd_approve:auto-maint-id']);
  assert.equal(pending.get().processingToken, undefined);
});

test('approving an unknown character (404, header:void 0, or header:null) still reports not found and clears the request and resend schedule', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  clearMetaCache();
  clearNameSuggestionCache();
  t.after(async () => {
    clearUserLanguageCache();
    clearMetaCache();
    clearNameSuggestionCache();
    await disconnectDB();
  });

  const cases = [
    ['404', () => new Response('', { status: 404 })],
    ['header:void 0', () => new Response('<html><body><script>data:{header:void 0,roster:[]}</script></body></html>', { status: 200 })],
    ['header:null', () => new Response('<html><body><script>data:{header:null,roster:[]}</script></body></html>', { status: 200 })],
  ];

  for (const [label, makeResponse] of cases) {
    t.mock.method(bibleClient, 'fetch', async () => makeResponse());
    const requestId = `missing-${label.replace(/[^a-z0-9]/gi, '')}`;
    const name = `Missing${label.replace(/[^a-z0-9]/gi, '')}`;
    const payload = {
      requestId, type: 'white', scope: 'global', guildId: 'guild',
      name, reason: 'Good buffs', raid: 'Serca Master',
      source: 'auto-whitelist-local', requestedByDisplayName: 'Artist',
    };
    mockPendingApprovalModel(t, PendingApproval, { ...payload, approverIds: ['approver'] });
    const deletes = [];
    const clearedResends = [];
    t.mock.method(PendingApproval, 'deleteOne', async (filter) => { deletes.push(filter); return { deletedCount: 1 }; });

    const edits = [];
    const handler = createListAddApprovalButtonHandler({
      executeListAddToDatabase: async ({ name: target, lang }) => {
        const roster = await buildRosterCharacters(target, { hiddenRosterFallback: true, allowScraperApi: false, retryOnRateLimit: false });
        return buildUnusableRosterResult(target, roster, lang, { fetchSuggestions: async () => [] });
      },
      syncApproverDmMessages: async () => {},
      broadcastListChange: async () => assert.fail('Nothing was added'),
      notifyRequesterAboutDecision: async () => {},
      onAutoWhitelistCleared: async (target) => { clearedResends.push(target); },
    });
    await handler({
      customId: `listadd_approve:${requestId}`, user: { id: 'approver', tag: 'Approver' },
      client: { guilds: { cache: new Map() } },
      message: { id: 'clicked' }, deferUpdate: async () => {},
      editReply: async (value) => edits.push(value),
    });

    assert.equal(deletes.length, 1, `${label}: unknown character clears PendingApproval`);
    assert.deepEqual(clearedResends, [name], `${label}: unknown character clears resend schedule`);
    assert.match(JSON.stringify(edits.at(-1).embeds[0].toJSON()), /No roster found|no roster/i, label);
  }
});
