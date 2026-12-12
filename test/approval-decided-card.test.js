import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { disconnectDB } from '../bot/db.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

const PAYLOAD = {
  requestId: 'decided', action: 'add', name: 'Burgerxucxich', type: 'black', scope: 'global',
  raid: 'Kazeros Hard', reason: 'Left Kazeros Hard G2 after the first wipe.',
  guildId: 'origin-guild', requestedByUserId: 'requester', requestedByDisplayName: 'Rainfox',
  imageUrl: 'https://cdn.example/evidence.png', imageMessageId: 'archived-msg', imageChannelId: 'archive-channel',
  approverIds: ['approver'],
};

async function decide(t, action, executeListAddToDatabase = async () => ({ ok: true })) {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });
  mockPendingApprovalModel(t, PendingApproval, PAYLOAD);

  const edits = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase,
    syncApproverDmMessages: async () => {},
    notifyRequesterAboutDecision: async () => {},
  });
  await handler({
    customId: `listadd_${action}:decided`, user: { id: 'approver', tag: 'aurel' }, message: { id: 'dm' },
    client: { guilds: { cache: new Map([['origin-guild', { name: 'Thaemine Nightwatch' }]]) } },
    deferUpdate: async () => {}, editReply: async (payload) => { edits.push(payload); },
    reply: async () => {}, followUp: async () => {},
  });
  const final = edits.at(-1);
  return { final, embed: final.embeds[0].toJSON() };
}

const fieldNames = (embed) => embed.fields.map((field) => field.name);

for (const [action, outcome, line] of [
  ['approve', 'Approved', /Approved and saved by \*\*aurel\*\*/],
  ['reject', 'Rejected', /Rejected by \*\*aurel\*\*/],
]) {
  test(`an approver DM keeps the request after it is ${outcome.toLowerCase()}`, async (t) => {
    const { final, embed } = await decide(t, action);

    assert.match(embed.title, new RegExp(`Add approval · Burgerxucxich · ${outcome}$`));
    assert.match(embed.description, /A member of \*\*Thaemine Nightwatch\*\* asked to add/);
    const names = fieldNames(embed);
    for (const kept of ['📝 Reason', '👤 Requested by', '🆔 Request ID']) {
      assert.ok(names.includes(kept), `missing ${kept}`);
    }
    const decision = embed.fields.at(-1);
    assert.equal(decision.name, '🛡️ Decision');
    assert.match(decision.value, line);
    assert.match(decision.value, /<t:\d+:f> \(<t:\d+:R>\)/);
    assert.equal(embed.timestamp, undefined);
    // The inline image came from the pending request, which deciding
    // deletes; the evidence opens from the archive instead.
    assert.equal(embed.image, undefined);
    assert.ok(!names.some((name) => /Evidence/i.test(name)));
    assert.equal(final.components.length, 1);
    const [result, evidence] = final.components[0].toJSON().components;
    assert.equal(result.disabled, true);
    assert.equal(evidence.custom_id, 'listbroadcast_evidence:archive-channel:archived-msg');
  });
}

test('an approval the executor turned down says why on the kept card', async (t) => {
  const { embed } = await decide(t, 'approve', async () => ({ ok: false, content: 'Burgerxucxich is on the Trusted list.' }));

  assert.match(embed.title, /· Not added$/);
  assert.match(embed.fields.at(-1).value, /but I could not add it: Burgerxucxich is on the Trusted list\./);
});

test('rejecting an approval skips the intermediate Processing DM edit and passes snapshot to requester notification', async (t) => {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });
  mockPendingApprovalModel(t, PendingApproval, PAYLOAD);

  const edits = [];
  const notifyArgs = [];
  const fakeSnapshot = { name: PAYLOAD.name, classId: 'bard', itemLevel: 1700 };
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: () => assert.fail('reject must not execute add'),
    syncApproverDmMessages: async () => {},
    findRosterSnapshot: async () => fakeSnapshot,
    notifyRequesterAboutDecision: async (...args) => { notifyArgs.push(args); },
  });
  await handler({
    customId: 'listadd_reject:decided', user: { id: 'approver', tag: 'aurel' }, message: { id: 'dm' },
    client: { guilds: { cache: new Map([['origin-guild', { name: 'Thaemine Nightwatch' }]]) } },
    deferUpdate: async () => {}, editReply: async (payload) => { edits.push(payload); },
    reply: async () => {}, followUp: async () => {},
  });

  assert.equal(edits.length, 1, 'reject should send only the final decided card without a Processing round');
  assert.equal(notifyArgs.length, 1);
  assert.deepEqual(notifyArgs[0][3], { snapshot: fakeSnapshot });
});

test('syncApproverDmMessages edits directly via channel.messages.edit when supported without fetching first', async () => {
  const { createApprovalServices } = await import('../bot/handlers/list/services/approvals.js');
  const directEdits = [];
  const services = createApprovalServices({
    client: {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: {
            fetch: async () => assert.fail('must not fetch DM message when messages.edit is supported'),
            edit: async (messageId, payload) => { directEdits.push({ messageId, payload }); },
          },
        }),
      },
    },
    getUserLanguageFn: async () => 'en',
  });

  await services.syncApproverDmMessages(
    { approverDmMessages: [{ approverId: 'a2', channelId: 'dm-ch', messageId: 'dm-msg-2' }] },
    (lang) => ({ content: `synced:${lang}` }),
  );

  assert.deepEqual(directEdits, [{ messageId: 'dm-msg-2', payload: { content: 'synced:en' } }]);
});
