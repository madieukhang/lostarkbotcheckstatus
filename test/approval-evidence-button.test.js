import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import EvidenceImage from '../bot/models/EvidenceImage.js';
import Blacklist from '../bot/models/Blacklist.js';
import Whitelist from '../bot/models/Whitelist.js';
import Watchlist from '../bot/models/Watchlist.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { createListAddViewEvidenceButtonHandler } from '../bot/handlers/list/add/evidenceButton.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

test('approval "View evidence" falls back to the stored copy when the archive message is gone', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(console, 'warn', () => {});
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });

  mockPendingApprovalModel(t, PendingApproval, {
    requestId: 'req-ev', type: 'black', name: 'Tenshi', reason: 'Report', action: 'add',
    imageUrl: '', imageMessageId: 'm-gone', imageChannelId: 'evidence', approverIds: ['approver'],
  });
  t.mock.method(EvidenceImage, 'findOne', () => {
    const query = { select: () => query, lean: async () => ({ _id: 'sha-1', archiveMessageId: 'm-new', archiveChannelId: 'evidence', archiveMessageIds: ['m-gone', 'm-new'] }) };
    return query;
  });
  for (const model of [Blacklist, Whitelist, Watchlist]) {
    t.mock.method(model, 'updateMany', async () => ({ modifiedCount: 0 }));
  }
  const channel = {
    isTextBased: () => true,
    messages: {
      fetch: async ({ message }) => {
        if (message === 'm-new') return { attachments: { first: () => ({ url: 'https://cdn.test/m-new.png' }) } };
        throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      },
    },
  };
  const replies = [];
  const handler = createListAddViewEvidenceButtonHandler({ client: { channels: { fetch: async () => channel } } });
  await handler({
    customId: 'listadd_viewevidence:req-ev',
    user: { id: 'approver' },
    deferReply: async () => {},
    editReply: async (payload) => { replies.push(payload); },
  });
  const embed = replies.at(-1).embeds[0].toJSON();
  assert.equal(embed.image?.url, 'https://cdn.test/m-new.png', JSON.stringify(embed).slice(0, 300));
});
