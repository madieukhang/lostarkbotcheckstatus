import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MessageFlags } from 'discord.js';
import { modalSubmitFields } from './helpers/modal-submit.js';
import { COLORS } from '../bot/utils/ui.js';
import Blacklist from '../bot/models/Blacklist.js';
import Whitelist from '../bot/models/Whitelist.js';
import Watchlist from '../bot/models/Watchlist.js';
import GuildConfig from '../bot/models/GuildConfig.js';
import UserPreference from '../bot/models/UserPreference.js';
import TrustedUser from '../bot/models/TrustedUser.js';
import PendingApproval from '../bot/models/PendingApproval.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache, t as translate } from '../bot/services/i18n/index.js';
import { invalidateGuildConfig } from '../bot/utils/scope.js';
import { buildListAddRequest, createListAddCommandHandler } from '../bot/handlers/list/add/command.js';
import { buildListEditInput, createListEditCommandHandler } from '../bot/handlers/list/edit/command.js';
import { LIST_FORM_IDS } from '../bot/handlers/list/form/fields.js';
import { createListFormHandlers } from '../bot/handlers/list/form/index.js';
import { EVIDENCE_UPLOAD_LIMIT, resetEvidenceQuota, takeEvidenceUploads } from '../bot/utils/evidenceQuota.js';

const PDF = { url: 'https://cdn.example.test/report.pdf', contentType: 'application/pdf' };

// A modal submit carries no slash options; the handlers must not read any.
function formSubmit(replies) {
  return {
    user: { id: 'entry-owner', username: 'Owner', tag: 'Owner' },
    guild: { id: 'form-guild' }, channelId: 'channel',
    deferReply: async () => {},
    editReply: async (payload) => { replies.push(payload); },
  };
}

function stubLookups(t, entries = []) {
  clearUserLanguageCache();
  invalidateGuildConfig('form-guild');
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.after(async () => {
    clearUserLanguageCache();
    invalidateGuildConfig('form-guild');
    await disconnectDB();
  });
  const nullQuery = () => ({ collation() { return this; }, lean: async () => null, then: (resolve) => resolve(null) });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({ defaultBlacklistScope: 'global' }) }));
  t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => entries }));
  t.mock.method(Blacklist, 'findOne', nullQuery);
  t.mock.method(Whitelist, 'findOne', nullQuery);
  t.mock.method(Watchlist, 'findOne', nullQuery);
  t.mock.method(TrustedUser, 'findOne', nullQuery);
}

test('buildListAddRequest normalizes the add fields the way the command reads them', () => {
  assert.deepEqual(buildListAddRequest({
    type: 'black', name: '  mokoko ', reason: '  Left mid-raid ', raidInput: 'serca hard', image: null, inputScope: 'server',
  }), {
    type: 'black', name: 'Mokoko', reason: 'Left mid-raid', raidInput: 'serca hard', raid: 'Serca Hard', image: null, inputScope: 'server',
  });
  assert.equal(buildListAddRequest({ type: 'white', name: 'A', reason: 'r', raidInput: 'Event Gate' }).raid, null);
  assert.equal(buildListAddRequest({ type: 'watch', name: 'A', reason: 'r', raidInput: 'Event Gate' }).raid, 'Event Gate');
});

test('buildListEditInput keeps an empty field as "keep" and drops an unknown scope', () => {
  assert.deepEqual(buildListEditInput({ name: 'mokoko' }), {
    name: 'Mokoko', newReason: '', newType: '', newRaidInput: '', imageAttachment: null, newScope: '', additionalNamesRaw: '',
  });
  assert.deepEqual(buildListEditInput({
    name: 'mokoko', reason: ' New ', type: 'black', raidInput: ' Serca NM ', image: PDF, scope: 'server', additionalNames: 'Alt1',
  }), {
    name: 'Mokoko', newReason: 'New', newType: 'black', newRaidInput: 'Serca NM', imageAttachment: PDF, newScope: 'server', additionalNamesRaw: 'Alt1',
  });
  assert.equal(buildListEditInput({ name: 'a', scope: 'elsewhere' }).newScope, '');
});

test('/la-list add runs a request read elsewhere without touching slash options', async (t) => {
  stubLookups(t);
  const replies = [];
  const handler = createListAddCommandHandler({
    client: {},
    sendListAddApprovalToApprovers: () => assert.fail('A refused add must not ask approvers'),
    executeListAddToDatabase: () => assert.fail('A refused add must not write'),
  });

  await handler(formSubmit(replies), buildListAddRequest({
    type: 'black', name: 'Mokoko', reason: 'Report', raidInput: 'Serca Hard', image: PDF, inputScope: '',
  }));

  assert.equal(replies.length, 1);
  assert.match(replies[0].embeds[0].toJSON().title, /not an image/);
});

test('/la-list edit runs an input read elsewhere without touching slash options', async (t) => {
  stubLookups(t, [{
    _id: 'a'.repeat(24), name: 'Mokoko', reason: 'Report', scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
  }]);
  const replies = [];
  const handler = createListEditCommandHandler({
    client: {},
    broadcastListChange: () => assert.fail('A refused edit must not broadcast'),
    sendListAddApprovalToApprovers: () => assert.fail('A refused edit must not ask approvers'),
    rehostImageFn: () => assert.fail('A refused edit must not rehost its image'),
  });

  await handler(formSubmit(replies), buildListEditInput({ name: 'Mokoko', image: PDF }));

  assert.equal(replies.length, 1);
  assert.match(replies[0].embeds[0].toJSON().title, /not an image/);
});

const ID = LIST_FORM_IDS;
const ENTRY = {
  _id: 'a'.repeat(24), name: 'Mokoko', reason: 'Report', scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
};
const invalidTypeTitle = translate('dialogue.listAdd.command.invalidType', 'en').title;

test('an add form with no known list gets a notice and files nothing', async (t) => {
  stubLookups(t);
  // The add path catches its own errors, so record the calls instead of failing inside them.
  const reached = [];
  const { handleListAddFormSubmit } = createListFormHandlers({
    handleListAddCommand: createListAddCommandHandler({
      client: {},
      sendListAddApprovalToApprovers: async () => { reached.push('approvers'); },
      executeListAddToDatabase: async () => { reached.push('write'); },
    }),
    handleListEditCommand: () => assert.fail('not an add'),
  });
  const texts = { [ID.name]: 'Mokoko', [ID.reason]: 'Report' };

  for (const selects of [{ [ID.type]: ['foo:server'] }, {}]) {
    const replies = [];
    await handleListAddFormSubmit({ ...formSubmit(replies), fields: modalSubmitFields({ texts, selects }) });
    assert.ok(replies.at(-1).embeds[0].toJSON().title.includes(invalidTypeTitle), JSON.stringify(selects));
  }
  assert.deepEqual(reached, []);
});

test('an add form without a raid gets a notice and files nothing, whatever the list', async (t) => {
  stubLookups(t);
  const reached = [];
  const { handleListAddFormSubmit } = createListFormHandlers({
    handleListAddCommand: createListAddCommandHandler({
      client: {},
      sendListAddApprovalToApprovers: async () => { reached.push('approvers'); },
      executeListAddToDatabase: async () => { reached.push('write'); },
    }),
    handleListEditCommand: () => assert.fail('not an add'),
  });
  const texts = { [ID.name]: 'Mokoko', [ID.reason]: 'Report' };
  const raidRequiredTitle = translate('dialogue.listAdd.command.raidRequired', 'en').title;

  for (const selects of [{ [ID.type]: ['black'] }, { [ID.type]: ['white'], [ID.raid]: [] }, { [ID.type]: ['watch'] }]) {
    const replies = [];
    await handleListAddFormSubmit({ ...formSubmit(replies), fields: modalSubmitFields({ texts, selects }) });
    assert.ok(replies.at(-1).embeds[0].toJSON().title.includes(raidRequiredTitle), JSON.stringify(selects));
  }
  assert.deepEqual(reached, []);
});

test('an edit form moving an entry to an unknown list gets a notice and changes nothing', async (t) => {
  stubLookups(t, [ENTRY]);
  const reached = [];
  const { handleListEditFormSubmit } = createListFormHandlers({
    handleListAddCommand: () => assert.fail('not an add'),
    handleListEditCommand: createListEditCommandHandler({
      client: {},
      broadcastListChange: async () => { reached.push('broadcast'); },
      sendListAddApprovalToApprovers: async () => { reached.push('approvers'); },
    }),
  });
  const replies = [];

  await handleListEditFormSubmit({
    ...formSubmit(replies),
    fields: modalSubmitFields({ texts: { [ID.name]: 'Mokoko' }, selects: { [ID.type]: ['foo'] } }),
  });

  assert.ok(replies.at(-1).embeds[0].toJSON().title.includes(invalidTypeTitle));
  assert.deepEqual(reached, []);
});

test('an add form with a PDF gets the same notice as /la-list add', async (t) => {
  stubLookups(t);
  const replies = [];
  const { handleListAddFormSubmit } = createListFormHandlers({
    handleListAddCommand: createListAddCommandHandler({
      client: {},
      sendListAddApprovalToApprovers: () => assert.fail('A refused add must not ask approvers'),
      executeListAddToDatabase: () => assert.fail('A refused add must not write'),
    }),
    handleListEditCommand: () => assert.fail('not an edit'),
  });

  await handleListAddFormSubmit({
    ...formSubmit(replies),
    fields: modalSubmitFields({
      texts: { [ID.name]: 'Mokoko', [ID.reason]: 'Report' },
      selects: { [ID.type]: ['black'], [ID.raid]: ['Serca Hard'] },
      files: { [ID.image]: [PDF] },
    }),
  });

  assert.match(replies[0].embeds[0].toJSON().title, /not an image/);
});

test('an edit form with only the name gets the no-changes notice', async (t) => {
  stubLookups(t, [ENTRY]);
  const replies = [];
  const { handleListEditFormSubmit } = createListFormHandlers({
    handleListAddCommand: () => assert.fail('not an add'),
    handleListEditCommand: createListEditCommandHandler({
      client: {},
      broadcastListChange: () => assert.fail('A refused edit must not broadcast'),
      sendListAddApprovalToApprovers: () => assert.fail('A refused edit must not ask approvers'),
    }),
  });

  await handleListEditFormSubmit({ ...formSubmit(replies), fields: modalSubmitFields({ texts: { [ID.name]: 'Mokoko' } }) });

  assert.ok(replies[0].embeds[0].toJSON().title.includes(translate('dialogue.listEdit.command.noChanges', 'en').title));
});

test('a quick add answers privately and leaves the request message unrecorded', async (t) => {
  stubLookups(t);
  t.mock.method(PendingApproval, 'create', async (doc) => doc);
  // captureRequestReplyId catches its own errors, so record the calls instead of failing inside them.
  const recorded = [];
  t.mock.method(PendingApproval, 'updateOne', async () => { recorded.push('updateOne'); });
  const deferred = [];
  const replies = [];
  const { handleQuickAddFormSubmit } = createListFormHandlers({
    handleListAddCommand: createListAddCommandHandler({
      client: {},
      sendListAddApprovalToApprovers: async () => ({ success: true, deliveredApproverIds: ['senior'], deliveredDmMessages: [] }),
      executeListAddToDatabase: () => assert.fail('a member add waits for an approver'),
    }),
    handleListEditCommand: () => assert.fail('not an edit'),
  });

  await handleQuickAddFormSubmit({
    ...formSubmit(replies),
    deferReply: async (options) => { deferred.push(options); },
    fetchReply: async () => { recorded.push('fetchReply'); return { id: 'reply-1' }; },
    fields: modalSubmitFields({
      texts: { [ID.name]: 'Mokoko', [ID.reason]: 'Report' },
      selects: { [ID.type]: ['black'], [ID.raid]: ['Serca Hard'] },
    }),
  });

  assert.deepEqual(deferred, [{ flags: MessageFlags.Ephemeral }]);
  assert.deepEqual(recorded, [], 'a private reply cannot be fetched back from its channel later');
  // The private answer is the /la-list add requester card.
  const embed = replies.at(-1).embeds[0].toJSON();
  assert.equal(embed.title, '📨 Blacklist · Sent for approval · Mokoko');
  // Blurple marks the waiting state; the blacklist red belongs to the decision.
  assert.equal(embed.color, COLORS.info);
  // The Scope field carries the scope, so the hero line ends at the list name.
  assert.match(embed.description, /^I sent \*\*\[Mokoko\]\(.+\)\*\* to the approvers for the \*\*Blacklist\*\*\. /);
  const names = embed.fields.map((field) => field.name);
  for (const expected of ['📒 List', '🗡️ Raid', '🌐 Scope', '📝 Reason']) assert.ok(names.includes(expected), `missing ${expected}`);
  assert.ok(!names.some((name) => /Requested by/.test(name)));
  assert.equal(embed.footer.text, '⏳ Waiting on an approver');
});

const PNG = { url: 'https://cdn.example.test/proof.png', contentType: 'image/png' };

test('/la-list add past the daily evidence image allowance archives nothing', async (t) => {
  stubLookups(t);
  resetEvidenceQuota();
  t.after(resetEvidenceQuota);
  assert.equal(takeEvidenceUploads('entry-owner', EVIDENCE_UPLOAD_LIMIT), true);
  const replies = [];
  const handler = createListAddCommandHandler({
    client: { channels: { fetch: () => assert.fail('An add over the allowance must not reach the evidence channel') } },
    sendListAddApprovalToApprovers: () => assert.fail('An add over the allowance must not ask approvers'),
    executeListAddToDatabase: () => assert.fail('An add over the allowance must not write'),
  });

  await handler(formSubmit(replies), buildListAddRequest({
    type: 'black', name: 'Mokoko', reason: 'Report', raidInput: 'Serca Hard', image: PNG, inputScope: '',
  }));

  assert.equal(replies.length, 1);
  assert.equal(replies[0].embeds[0].toJSON().title.endsWith(translate('dialogue.common.imageQuota', 'en').title), true);
});

test('/la-list edit past the daily evidence image allowance archives nothing', async (t) => {
  stubLookups(t, [{
    _id: 'a'.repeat(24), name: 'Mokoko', reason: 'Report', scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
  }]);
  resetEvidenceQuota();
  t.after(resetEvidenceQuota);
  assert.equal(takeEvidenceUploads('entry-owner', EVIDENCE_UPLOAD_LIMIT), true);
  const replies = [];
  const handler = createListEditCommandHandler({
    client: {},
    broadcastListChange: () => assert.fail('An edit over the allowance must not broadcast'),
    sendListAddApprovalToApprovers: () => assert.fail('An edit over the allowance must not ask approvers'),
    rehostImageFn: () => assert.fail('An edit over the allowance must not rehost its image'),
  });

  await handler(formSubmit(replies), buildListEditInput({ name: 'Mokoko', image: PNG }));

  assert.equal(replies.length, 1);
  assert.equal(replies[0].embeds[0].toJSON().title.endsWith(translate('dialogue.common.imageQuota', 'en').title), true);
});

test('/la-list add and edit refuse a reason over 1000 characters before any write', async (t) => {
  stubLookups(t, [{
    _id: 'a'.repeat(24), name: 'Mokoko', reason: 'Report', scope: 'global', addedByUserId: 'entry-owner', allCharacters: [],
  }]);
  const tooLong = translate('dialogue.listAdd.command.reasonTooLong', 'en', { max: 1000 }).title;
  const addReplies = [];
  await createListAddCommandHandler({
    client: {},
    sendListAddApprovalToApprovers: () => assert.fail('A refused add must not ask approvers'),
    executeListAddToDatabase: () => assert.fail('A refused add must not write'),
  })(formSubmit(addReplies), buildListAddRequest({
    type: 'black', name: 'Mokoko', reason: 'r'.repeat(1001), raidInput: 'Serca Hard', image: null, inputScope: '',
  }));
  assert.ok(addReplies[0].embeds[0].toJSON().title.endsWith(tooLong));

  const editReplies = [];
  await createListEditCommandHandler({
    client: {},
    broadcastListChange: () => assert.fail('A refused edit must not broadcast'),
    sendListAddApprovalToApprovers: () => assert.fail('A refused edit must not ask approvers'),
    rehostImageFn: () => assert.fail('A refused edit must not rehost'),
  })(formSubmit(editReplies), buildListEditInput({ name: 'Mokoko', reason: 'r'.repeat(1001) }));
  assert.ok(editReplies[0].embeds[0].toJSON().title.endsWith(tooLong));
});

test('/la-list add reuses the queued reply message ID from editReply without calling fetchReply', async (t) => {
  stubLookups(t);
  t.mock.method(PendingApproval, 'create', async (doc) => doc);
  const updates = [];
  t.mock.method(PendingApproval, 'updateOne', async (filter, update) => { updates.push({ filter, update }); });
  const handler = createListAddCommandHandler({
    client: {},
    sendListAddApprovalToApprovers: async () => ({ success: true, deliveredApproverIds: ['senior'], deliveredDmMessages: [] }),
    executeListAddToDatabase: () => assert.fail('member add waits for approval'),
  });

  await handler({
    user: { id: 'member-1', username: 'Member', tag: 'Member#0001' },
    guild: { id: 'form-guild', name: 'Guild' },
    channelId: 'channel',
    deferReply: async () => {},
    editReply: async () => ({ id: 'direct-reply-99' }),
    fetchReply: async () => assert.fail('fetchReply should not be called when editReply already returns the Message'),
  }, buildListAddRequest({
    type: 'black', name: 'Mokoko', reason: 'Report', raidInput: 'Serca Hard', image: null, inputScope: 'global',
  }));

  assert.equal(updates.length, 1);
  assert.equal(updates[0].update.$set.requestMessageId, 'direct-reply-99');
});
