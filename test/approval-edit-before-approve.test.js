import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { disconnectDB } from '../bot/db.js';
import { clearUserLanguageCache, t } from '../bot/services/i18n/index.js';
import {
  buildDecidedApprovalPayload,
  buildListAddApprovalEmbed,
} from '../bot/handlers/list/helpers.js';
import {
  buildListAddApprovalActionRow,
  createApprovalServices,
} from '../bot/handlers/list/services/approvals.js';
import { buildBroadcastPayload } from '../bot/handlers/list/services/broadcasts.js';
import {
  createButtonRoutes,
  createModalRoutes,
  findCustomIdRoute,
} from '../bot/app/interaction-router.js';
import {
  APPROVAL_EDIT_IDS,
  buildApprovalEditModal,
  createListAddEditHandlers,
} from '../bot/handlers/list/add/approvalEdit.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

const OWNER_GUILD = { id: 'owner-guild-1', name: 'Game Is Life' };

function regularPayload(overrides = {}) {
  return {
    requestId: 'req-regular-1',
    guildId: 'owner-guild-1',
    channelId: 'chan-1',
    type: 'black',
    name: 'Daivuong',
    reason: 'Left G2 after first wipe',
    raid: 'Kazeros Hard',
    scope: 'global',
    action: 'add',
    source: '',
    imageUrl: '',
    imageMessageId: '',
    imageChannelId: '',
    requestedByUserId: 'requester-1',
    requestedByDisplayName: 'Linh',
    approverIds: ['approver-1', 'approver-2'],
    dmMessages: [
      { approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-1' },
      { approverId: 'approver-2', channelId: 'dm-2', messageId: 'msg-2' },
    ],
    ...overrides,
  };
}

function autoPayload(overrides = {}) {
  return {
    requestId: 'req-auto-1',
    guildId: 'owner-guild-1',
    channelId: '',
    type: 'white',
    name: 'Protectionavi',
    reason: 'Auto-whitelist (Public log) · Brand/Atk/Identity avg 3 DPS · Belgardin Hard: G1 98.3%/98.9%/83.1%',
    raid: 'Belgardin Hard',
    logsUrl: 'https://lostark.bible/logs/999',
    scope: 'global',
    action: 'add',
    source: 'auto-whitelist-public',
    imageUrl: '',
    imageMessageId: '',
    imageChannelId: '',
    requestedByUserId: '390361918071635968',
    requestedByDisplayName: 'Auto-whitelist (Public log)',
    autoGates: [
      { gate: 'G1', brandTenths: 983, buffAtkTenths: 989, identityTenths: 831, identityZ2Tenths: null },
      { gate: 'G2', brandTenths: 987, buffAtkTenths: 984, identityTenths: 837, identityZ2Tenths: null },
    ],
    approverIds: ['approver-1', 'approver-2'],
    dmMessages: [
      { approverId: 'approver-1', channelId: 'dm-1', messageId: 'msg-1' },
      { approverId: 'approver-2', channelId: 'dm-2', messageId: 'msg-2' },
    ],
    ...overrides,
  };
}

function modalFields({ reason = '', image = null } = {}) {
  const entries = new Map();
  entries.set(APPROVAL_EDIT_IDS.reason, { value: reason });
  if (image !== null) entries.set(APPROVAL_EDIT_IDS.image, { value: image });
  return {
    fields: entries,
    getTextInputValue(id) {
      if (id === APPROVAL_EDIT_IDS.reason) return reason;
      throw new Error(`Unexpected text field ${id}`);
    },
    getUploadedFiles(id) {
      if (id !== APPROVAL_EDIT_IDS.image) throw new Error(`Unexpected upload field ${id}`);
      return { first: () => image };
    },
  };
}

function setupDbMocks(testCtx, initial, lang = 'vi') {
  testCtx.mock.method(mongoose, 'connect', async () => mongoose);
  testCtx.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: lang }) }));
  clearUserLanguageCache();
  testCtx.after(async () => {
    clearUserLanguageCache();
    await disconnectDB();
  });
  return mockPendingApprovalModel(testCtx, PendingApproval, initial);
}

const fieldByName = (embed, label) => embed.data.fields.find((field) => field.name.includes(label));

test('approval DM action row includes Edit button alongside Approve, Reject, and optional View evidence', async () => {
  const sent = [];
  const services = createApprovalServices({
    client: {
      users: {
        fetch: async (id) => ({
          id,
          send: async (message) => {
            sent.push(message);
            return { channelId: 'dm-1', id: 'msg-1' };
          },
        }),
      },
    },
    getUserLanguageFn: async () => 'vi',
    getApproverRecipientIdsFn: () => ['approver-1'],
    RosterSnapshotModel: { findOne: () => ({ collation() { return this; }, lean: async () => null }) },
    buildRosterCharactersFn: async () => ({ hasValidRoster: false }),
  });

  await services.sendListAddApprovalToApprovers(OWNER_GUILD, autoPayload());
  const buttons = sent[0].components[0].toJSON().components;
  assert.deepEqual(
    buttons.map((btn) => btn.custom_id),
    ['listadd_approve:req-auto-1', 'listadd_reject:req-auto-1', 'listadd_edit:req-auto-1'],
  );
  assert.equal(buttons[2].label, t('common.actions.edit', 'vi'));

  const withEvidence = buildListAddApprovalActionRow(
    regularPayload({ imageMessageId: 'arc-msg', imageChannelId: 'arc-ch' }),
    'en',
  ).toJSON().components;
  assert.deepEqual(
    withEvidence.map((btn) => btn.custom_id),
    [
      'listadd_approve:req-regular-1',
      'listadd_reject:req-regular-1',
      'listadd_viewevidence:req-regular-1',
      'listadd_edit:req-regular-1',
    ],
  );
});

test('interaction router maps listadd_edit button and listadd_edit_modal submit prefixes', () => {
  const calls = [];
  const listHandlers = {
    handleListAddEditButton: (i) => calls.push(['button', i.customId]),
    handleListAddEditModal: (i) => calls.push(['modal', i.customId]),
  };
  const buttonRoute = findCustomIdRoute(createButtonRoutes(listHandlers), 'listadd_edit:req-1');
  const modalRoute = findCustomIdRoute(createModalRoutes(listHandlers), 'listadd_edit_modal:req-1');

  assert.ok(buttonRoute, 'button route must match listadd_edit:');
  assert.ok(modalRoute, 'modal route must match listadd_edit_modal:');
  buttonRoute.handle({ customId: 'listadd_edit:req-1' });
  modalRoute.handle({ customId: 'listadd_edit_modal:req-1' });
  assert.deepEqual(calls, [['button', 'listadd_edit:req-1'], ['modal', 'listadd_edit_modal:req-1']]);
});

test('clicking Edit opens a 2-slot modal without deferring first; both regular and unedited auto requests prefill the current reason', async (tCtx) => {
  setupDbMocks(tCtx, regularPayload(), 'en');
  const { handleListAddEditButton } = createListAddEditHandlers({
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    syncApproverDmMessages: async () => {},
  });

  const shown = [];
  let deferred = false;
  await handleListAddEditButton({
    customId: 'listadd_edit:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    deferUpdate: async () => { deferred = true; },
    deferReply: async () => { deferred = true; },
    showModal: async (modal) => { shown.push(modal.toJSON()); },
    reply: async () => assert.fail('authorized click should open modal, not reply'),
  });

  assert.equal(deferred, false, 'showModal must not defer first');
  assert.equal(shown.length, 1);
  assert.equal(shown[0].custom_id, 'listadd_edit_modal:req-regular-1');
  assert.equal(shown[0].components.length, 2);
  assert.equal(shown[0].components[0].component.value, 'Left G2 after first wipe');
  assert.equal(shown[0].components[0].component.required, false);
  assert.equal(shown[0].components[1].component.custom_id, APPROVAL_EDIT_IDS.image);

  const autoModal = buildApprovalEditModal(autoPayload(), 'vi').toJSON();
  assert.equal(autoModal.components[0].component.value, autoPayload().reason, 'unedited auto-whitelist starts from the default reason');

  const editedAutoModal = buildApprovalEditModal(
    autoPayload({ reason: 'Buff chuẩn, shield đều', reasonEdited: true }),
    'vi',
  ).toJSON();
  assert.equal(editedAutoModal.components[0].component.value, 'Buff chuẩn, shield đều');
});

test('clicking Edit denies unauthorized users and busy or expired requests without opening a modal', async (tCtx) => {
  const store = setupDbMocks(tCtx, regularPayload(), 'en');
  const { handleListAddEditButton } = createListAddEditHandlers({
    client: { guilds: { cache: new Map() } },
    syncApproverDmMessages: async () => {},
  });

  const replies = [];
  const click = async (userId, requestId = 'req-regular-1') => handleListAddEditButton({
    customId: `listadd_edit:${requestId}`,
    user: { id: userId, tag: 'u#1' },
    showModal: async () => assert.fail('must not show modal on rejected click'),
    reply: async (payload) => { replies.push(payload); },
  });

  await click('stranger-1');
  assert.match(replies.at(-1).embeds[0].toJSON().title, /not assigned/i);

  store.get().processingAction = 'listadd_approve';
  store.get().processingUntil = new Date(Date.now() + 60_000);
  await click('approver-1');
  assert.match(replies.at(-1).embeds[0].toJSON().title, /in progress/i);

  await click('approver-1', 'missing-req');
  assert.match(replies.at(-1).embeds[0].toJSON().title, /expired/i);
});

test('submitting Edit on an auto-whitelist card with custom reason and image archives image, updates DB, and syncs all approver DMs', async (tCtx) => {
  const store = setupDbMocks(tCtx, autoPayload(), 'vi');
  const rehostedCalls = [];
  const synced = [];
  const edited = [];
  const { handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    syncApproverDmMessages: async (payload, buildMessage, options) => {
      synced.push({ payload, options, en: buildMessage('en'), vi: buildMessage('vi') });
    },
    findRosterSnapshot: async () => ({ name: 'Protectionavi', classId: 'bard', itemLevel: 1770.83, combatScore: '6097.54', world: 'Thaemine' }),
    rehostImageFn: async (url, _client, meta) => {
      rehostedCalls.push({ url, meta });
      return { messageId: 'arc-msg-99', channelId: 'arc-ch-99', freshUrl: 'https://cdn.example/archived-99.png' };
    },
    takeEvidenceUploadsFn: () => true,
  });

  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-auto-1',
    user: { id: 'approver-1', tag: 'mod#1', username: 'ModOne' },
    message: { id: 'msg-1' },
    fields: modalFields({
      reason: 'Sup đánh chắc tay, giữ shield đẹp cả 2 gate',
      image: { url: 'https://cdn.discord.example/upload.png', contentType: 'image/png' },
    }),
    deferUpdate: async () => {},
    editReply: async (payload) => { edited.push(payload); },
    followUp: async () => assert.fail('successful edit must not send error followUp'),
  });

  assert.equal(rehostedCalls.length, 1);
  assert.equal(rehostedCalls[0].meta.pending, true);
  assert.equal(rehostedCalls[0].meta.entryName, 'Protectionavi');

  const saved = store.get();
  assert.equal(saved.reason, 'Sup đánh chắc tay, giữ shield đẹp cả 2 gate');
  assert.equal(saved.reasonEdited, true);
  assert.equal(saved.editedByUserId, 'approver-1');
  assert.equal(saved.editedByDisplayName, 'ModOne');
  assert.equal(saved.imageMessageId, 'arc-msg-99');
  assert.equal(saved.imageChannelId, 'arc-ch-99');
  assert.equal(saved.imageUrl, 'https://cdn.example/archived-99.png');

  assert.equal(edited.length, 1);
  const redrawnEmbed = edited[0].embeds[0];
  assert.ok(redrawnEmbed.data.description.includes('-# ✏️ Đã sửa bởi ModOne'), 'redrawn card flags who edited it');
  assert.ok(fieldByName(redrawnEmbed, t('dialogue.approval.artist.fields.buffs', 'vi')), 'buff table kept');
  assert.equal(
    fieldByName(redrawnEmbed, t('dialogue.approval.artist.fields.note', 'vi'))?.value,
    'Sup đánh chắc tay, giữ shield đẹp cả 2 gate',
  );
  assert.equal(fieldByName(redrawnEmbed, t('dialogue.approval.fields.reason', 'vi')), undefined);
  assert.equal(redrawnEmbed.data.image?.url, 'https://cdn.example/archived-99.png');
  const redrawnIds = edited[0].components[0].toJSON().components.map((btn) => btn.custom_id);
  assert.deepEqual(redrawnIds, [
    'listadd_approve:req-auto-1',
    'listadd_reject:req-auto-1',
    'listadd_viewevidence:req-auto-1',
    'listadd_edit:req-auto-1',
  ]);

  assert.equal(synced.length, 1);
  assert.deepEqual(synced[0].options, { excludeMessageId: 'msg-1' });
  assert.ok(synced[0].en.embeds[0].data.description.includes('-# ✏️ Edited by ModOne'));
  assert.ok(fieldByName(synced[0].en.embeds[0], t('dialogue.approval.artist.fields.note', 'en')));
});

test('attaching only an image on an auto-whitelist card keeps reasonEdited false and the default reason', async (tCtx) => {
  const store = setupDbMocks(tCtx, autoPayload(), 'vi');
  const edited = [];
  const { handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    syncApproverDmMessages: async () => {},
    findRosterSnapshot: async () => null,
    rehostImageFn: async () => ({ messageId: 'arc-msg-2', channelId: 'arc-ch-2', freshUrl: 'https://cdn.example/archived-2.png' }),
    takeEvidenceUploadsFn: () => true,
  });

  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-auto-1',
    user: { id: 'approver-1', tag: 'mod#1', username: 'ModOne' },
    message: { id: 'msg-1' },
    fields: modalFields({
      reason: '',
      image: { url: 'https://cdn.discord.example/buffs.png', contentType: 'image/png' },
    }),
    deferUpdate: async () => {},
    editReply: async (payload) => { edited.push(payload); },
    followUp: async () => assert.fail('image-only edit should succeed'),
  });

  assert.equal(Boolean(store.get().reasonEdited), false);
  assert.equal(store.get().editedByUserId, 'approver-1');
  assert.equal(store.get().editedByDisplayName, 'ModOne');
  assert.equal(store.get().imageMessageId, 'arc-msg-2');
  assert.ok(edited[0].embeds[0].data.description.includes('-# ✏️ Đã sửa bởi ModOne'));
  assert.ok(fieldByName(edited[0].embeds[0], t('dialogue.approval.artist.fields.buffs', 'vi')));
  assert.equal(fieldByName(edited[0].embeds[0], t('dialogue.approval.artist.fields.note', 'vi')), undefined);
  assert.equal(fieldByName(edited[0].embeds[0], t('dialogue.approval.fields.reason', 'vi'))?.value, autoPayload().reason);
  const names = edited[0].embeds[0].data.fields.map((field) => field.name);
  assert.equal(
    names.indexOf(`📝 ${t('dialogue.approval.fields.reason', 'vi')}`),
    names.indexOf(`📊 ${t('dialogue.approval.artist.fields.buffs', 'vi')}`) + 1,
    'the default reason sits right below the buff table',
  );
});

test('submitting Edit rejects non-image uploads and no-op submits without rehosting or mutating DB', async (tCtx) => {
  const store = setupDbMocks(tCtx, regularPayload(), 'en');
  let rehostCalled = false;
  const followUps = [];
  const { handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map() } },
    syncApproverDmMessages: async () => assert.fail('invalid edit must not sync'),
    rehostImageFn: async () => {
      rehostCalled = true;
      return null;
    },
    takeEvidenceUploadsFn: () => true,
  });

  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    message: { id: 'msg-1' },
    fields: modalFields({
      reason: 'Left G2 after first wipe',
      image: { url: 'https://cdn.discord.example/notes.pdf', contentType: 'application/pdf' },
    }),
    deferUpdate: async () => {},
    editReply: async () => assert.fail('invalid edit must not redraw'),
    followUp: async (payload) => { followUps.push(payload); },
  });

  assert.equal(rehostCalled, false);
  assert.match(followUps.at(-1).embeds[0].toJSON().description, /application\/pdf/);

  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    message: { id: 'msg-1' },
    fields: modalFields({ reason: 'Left G2 after first wipe', image: null }),
    deferUpdate: async () => {},
    editReply: async () => assert.fail('no-op edit must not redraw'),
    followUp: async (payload) => { followUps.push(payload); },
  });

  assert.equal(store.get().reason, 'Left G2 after first wipe');
  assert.equal(Boolean(store.get().reasonEdited), false);
  assert.equal(followUps.length, 2);
});

test('submitting Edit refuses to mutate when another approver claims the decision while the modal is open', async (tCtx) => {
  const store = setupDbMocks(tCtx, regularPayload(), 'en');
  const followUps = [];
  const { handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map() } },
    syncApproverDmMessages: async () => assert.fail('raced edit must not sync'),
    rehostImageFn: async () => {
      // Simulate another approver clicking Approve while the image is archiving.
      store.get().processingAction = 'listadd_approve';
      store.get().processingUntil = new Date(Date.now() + 60_000);
      return { messageId: 'arc-race', channelId: 'arc-ch', freshUrl: 'https://cdn.example/race.png' };
    },
    takeEvidenceUploadsFn: () => true,
  });

  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    message: { id: 'msg-1' },
    fields: modalFields({
      reason: 'Updated after race',
      image: { url: 'https://cdn.discord.example/race.png', contentType: 'image/png' },
    }),
    deferUpdate: async () => {},
    editReply: async () => assert.fail('raced edit must not redraw'),
    followUp: async (payload) => { followUps.push(payload); },
  });

  assert.equal(store.get().reason, 'Left G2 after first wipe');
  assert.equal(store.get().imageMessageId, '');
  assert.match(followUps.at(-1).embeds[0].toJSON().title, /in progress/i);
});

test('an auto-whitelist proposal with reasonEdited true shows both buff table and additional note on decided card and Notify broadcast', () => {
  const editedAuto = autoPayload({
    reason: 'Giữ buff chuẩn cả 2 gate, party clear sạch',
    reasonEdited: true,
    editedByUserId: 'approver-1',
    editedByDisplayName: 'ModOne',
    imageMessageId: 'arc-msg-7',
    imageChannelId: 'arc-ch-7',
  });

  const decided = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map([[OWNER_GUILD.id, OWNER_GUILD]]) } },
    payload: editedAuto,
    outcome: 'approved',
    approver: 'mod#1',
    lang: 'vi',
  });
  const decidedEmbed = decided.embeds[0];
  assert.ok(decidedEmbed.data.description.includes('-# ✏️ Đã sửa bởi ModOne'));
  assert.ok(fieldByName(decidedEmbed, t('dialogue.approval.artist.fields.buffs', 'vi')));
  assert.equal(
    fieldByName(decidedEmbed, t('dialogue.approval.artist.fields.note', 'vi'))?.value,
    'Giữ buff chuẩn cả 2 gate, party clear sạch',
  );
  assert.equal(fieldByName(decidedEmbed, t('dialogue.approval.fields.reason', 'vi')), undefined);
  assert.equal(
    decided.components[0].toJSON().components[1]?.custom_id,
    'listbroadcast_evidence:arc-ch-7:arc-msg-7',
  );

  const entry = {
    name: editedAuto.name,
    reason: editedAuto.reason,
    raid: editedAuto.raid,
    scope: editedAuto.scope,
    imageMessageId: editedAuto.imageMessageId,
    imageChannelId: editedAuto.imageChannelId,
    allCharacters: [editedAuto.name],
    addedAt: new Date('2026-12-10T00:00:00.000Z'),
  };
  const { embeds: [broadcastEmbed], components } = buildBroadcastPayload({
    action: 'added',
    entry,
    type: 'white',
    statMap: new Map(),
    source: editedAuto.source,
    autoGates: editedAuto.autoGates,
    reasonEdited: true,
    lang: 'vi',
  });
  assert.ok(fieldByName(broadcastEmbed, t('dialogue.approval.artist.fields.buffs', 'vi')));
  assert.equal(
    fieldByName(broadcastEmbed, t('dialogue.approval.artist.fields.note', 'vi'))?.value,
    'Giữ buff chuẩn cả 2 gate, party clear sạch',
  );
  assert.equal(fieldByName(broadcastEmbed, t('dialogue.broadcast.fields.reason', 'vi')), undefined);
  assert.equal(
    components[0].toJSON().components[0]?.custom_id,
    'listbroadcast_evidence:arc-ch-7:arc-msg-7',
  );
});

test('a raw web-shaped PendingApproval without reasonEdited still opens and renders cleanly', () => {
  const webPending = {
    requestId: 'web-req-1',
    guildId: 'owner-guild-1',
    channelId: 'chan-1',
    type: 'black',
    name: 'WebPlayer',
    reason: 'Submitted from lostarkweb',
    raid: 'Kazeros Hard',
    scope: 'global',
    action: 'add',
    requestedByUserId: 'requester-9',
    requestedByDisplayName: 'WebUser',
  };
  const modal = buildApprovalEditModal(webPending, 'en').toJSON();
  assert.equal(modal.components[0].component.value, 'Submitted from lostarkweb');
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, webPending, { lang: 'en' });
  assert.equal(fieldByName(embed, t('dialogue.approval.fields.reason', 'en'))?.value, 'Submitted from lostarkweb');
});

test('Edit stays closed while the request waits on the duplicate keep or add-to-history choice', async (tCtx) => {
  const store = setupDbMocks(tCtx, regularPayload({ duplicateEntryId: 'existing-entry-1' }), 'en');
  const replies = [];
  const followUps = [];
  const { handleListAddEditButton, handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map() } },
    syncApproverDmMessages: async () => assert.fail('the duplicate card must not be redrawn as a pending card'),
  });

  await handleListAddEditButton({
    customId: 'listadd_edit:req-regular-1',
    user: { id: 'approver-1', tag: 'u#1' },
    showModal: async () => assert.fail('must not open the modal during the duplicate choice'),
    reply: async (payload) => { replies.push(payload); },
  });
  assert.match(replies.at(-1).embeds[0].toJSON().title, /in progress/i);

  // A modal opened before the duplicate card appeared is refused on submit.
  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    message: { id: 'msg-1' },
    fields: modalFields({ reason: 'Late edit' }),
    deferUpdate: async () => {},
    editReply: async () => assert.fail('must not redraw over the duplicate card'),
    followUp: async (payload) => { followUps.push(payload); },
  });
  assert.equal(store.get().reason, 'Left G2 after first wipe');
  assert.match(followUps.at(-1).embeds[0].toJSON().title, /in progress/i);
});

test('a saved approver edit does not redraw a card another approver decided meanwhile', async (tCtx) => {
  const store = setupDbMocks(tCtx, regularPayload(), 'en');
  const { handleListAddEditModal } = createListAddEditHandlers({
    client: { guilds: { cache: new Map() } },
    syncApproverDmMessages: async () => assert.fail('a decided card must not go back to pending buttons'),
    findRosterSnapshot: async () => {
      store.get().processingAction = 'listadd_approve';
      return null;
    },
  });
  await handleListAddEditModal({
    customId: 'listadd_edit_modal:req-regular-1',
    user: { id: 'approver-1', tag: 'mod#1' },
    message: { id: 'msg-1' },
    fields: modalFields({ reason: 'Updated reason' }),
    deferUpdate: async () => {},
    editReply: async () => assert.fail('a decided card must not go back to pending buttons'),
    followUp: async () => {},
  });
  assert.equal(store.get().reason, 'Updated reason');
});
