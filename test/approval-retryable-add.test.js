import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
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
