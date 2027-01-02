import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';
process.env.SENIOR_APPROVER_IDS = '';
process.env.OFFICER_APPROVER_IDS = '';

const { disconnectDB } = await import('../bot/db.js');
const { default: Blacklist } = await import('../bot/models/Blacklist.js');
const { default: Whitelist } = await import('../bot/models/Whitelist.js');
const { default: Watchlist } = await import('../bot/models/Watchlist.js');
const { default: RosterSnapshot } = await import('../bot/models/RosterSnapshot.js');
const { default: TrustedUser } = await import('../bot/models/TrustedUser.js');
const { default: UserPreference } = await import('../bot/models/UserPreference.js');
const { clearUserLanguageCache } = await import('../bot/services/i18n/index.js');
const { createEnrichHandlers } = await import('../bot/handlers/list/enrich/index.js');
const {
  clearEnrichSession,
  createEnrichSession,
  getEnrichSession,
  markCooldown,
} = await import('../bot/handlers/list/enrich/state.js');
const { reserveUserScan } = await import('../bot/utils/scanSession.js');

function makeInteraction(customId, userId = 'officer-1', extra = {}) {
  const replies = [];
  const updates = [];
  const edits = [];
  const click = {
    customId,
    user: { id: userId, tag: `${userId}#0001`, send: async () => {} },
    guild: { id: 'guild-1' },
    channelId: 'channel-1',
    deferred: false,
    replied: false,
    replies,
    updates,
    edits,
    async deferUpdate() { this.deferred = true; },
    async reply(payload) { this.replied = true; replies.push(payload); },
    async update(payload) { this.replied = true; updates.push(payload); },
    async editReply(payload) { edits.push(payload); return { id: 'msg-1' }; },
    ...extra,
  };
  return click;
}

function makeEnrichSession(overrides = {}) {
  return createEnrichSession({
    callerId: 'officer-1',
    type: 'black',
    entryId: 'a'.repeat(24),
    entryName: 'Main',
    meta: { guildName: 'Guild', strongholdName: 'Keep', rosterLevel: 200 },
    guildMembers: [
      { name: 'Alt1', ilvl: 1700 },
      { name: 'Alt2', ilvl: 1700 },
    ],
    targetIsHidden: true,
    cap: 10,
    allDiscoveredAlts: [{ name: 'Alt1', classId: 'bard', itemLevel: 1700 }],
    newAlts: [{ name: 'Alt1', classId: 'bard', itemLevel: 1700 }],
    scannedNames: ['Alt1'],
    scanStats: { scanned: 1, attempted: 1, failed: 0, rateLimitRetries: 0, totalAlts: 1, guildName: 'Guild' },
    ...overrides,
  });
}

function stubDb(t, { entryName = 'Main', findImpl = null } = {}) {
  const written = [];
  const entry = {
    _id: 'a'.repeat(24),
    name: entryName,
    scope: 'global',
    allCharacters: [entryName],
  };
  clearUserLanguageCache();
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(RosterSnapshot, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(TrustedUser, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(Blacklist, 'findById', () => ({ lean: async () => ({ ...entry }) }));
  t.mock.method(Blacklist, 'find', findImpl || (() => ({
    collation() { return this; },
    lean: async () => [{ ...entry }],
  })));
  t.mock.method(Whitelist, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(Watchlist, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
  t.mock.method(Blacklist, 'updateOne', async (_filter, update) => {
    written.push(update);
    return { modifiedCount: 1 };
  });
  t.after(async () => {
    clearUserLanguageCache();
    await disconnectDB();
  });
  return { written };
}

test('enrich: Cancel then Confirm with a slower language read for Cancel writes nothing', async (t) => {
  const { written } = stubDb(t, { entryName: 'Cancelrace' });
  const session = makeEnrichSession({ entryName: 'Cancelrace' });
  t.after(() => clearEnrichSession(session.sessionId));

  let langCalls = 0;
  t.mock.method(UserPreference, 'findOne', () => ({
    lean: async () => {
      langCalls += 1;
      if (langCalls === 1) await delay(40);
      return { language: 'en' };
    },
  }));

  const handlers = createEnrichHandlers({ services: {} });
  const cancelClick = makeInteraction(`list-enrich:cancel:${session.sessionId}`);
  const confirmClick = makeInteraction(`list-enrich:confirm:${session.sessionId}`);

  await Promise.all([
    handlers.handleListEnrichCancelButton(cancelClick),
    handlers.handleListEnrichConfirmButton(confirmClick),
  ]);

  assert.equal(written.length, 0, 'Confirm must not write after Cancel was pressed first');
  assert.equal(confirmClick.deferred, true);
  assert.equal(confirmClick.edits.length, 0);
  assert.equal(confirmClick.replies.length, 0);
  assert.equal(cancelClick.updates.length, 1);
  assert.equal(getEnrichSession(session.sessionId), null);
});

test('enrich: Continue then Confirm and Cancel change nothing while scanning, and Confirm works afterwards', async (t) => {
  let releaseTarget;
  const targetEntered = new Promise((resolve) => {
    releaseTarget = resolve;
  });
  let finishTarget;
  const targetGate = new Promise((resolve) => {
    finishTarget = resolve;
  });
  t.after(() => finishTarget());
  const entry = { _id: 'a'.repeat(24), name: 'Scanrace', scope: 'global', allCharacters: ['Scanrace'] };
  const { written } = stubDb(t, {
    entryName: 'Scanrace',
    findImpl: () => ({
      collation() { return this; },
      lean: async () => {
        releaseTarget();
        await targetGate;
        return [{ ...entry }];
      },
    }),
  });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Scanrace' });
  t.after(() => clearEnrichSession(session.sessionId));

  const handlers = createEnrichHandlers({
    services: {},
    executeEnrichScanFn: async () => ({
      result: {
        alts: [{ name: 'Alt2', classId: 'artist', itemLevel: 1710 }],
        scannedNames: ['Alt2'],
        checkedCandidates: 1,
        attemptedCandidates: 1,
        failedCandidates: 0,
        rateLimitRetries: 0,
        stopReason: 'completed',
      },
      error: null,
    }),
  });

  const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`);
  const confirmDuringScan = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  const cancelDuringScan = makeInteraction(`list-enrich:cancel:${session.sessionId}`);

  const continuePromise = handlers.handleListEnrichContinueButton(continueClick);
  await targetEntered;

  await handlers.handleListEnrichConfirmButton(confirmDuringScan);
  await handlers.handleListEnrichCancelButton(cancelDuringScan);

  assert.equal(written.length, 0, 'Confirm during Continue must write nothing');
  assert.equal(confirmDuringScan.deferred, true);
  assert.equal(confirmDuringScan.replies.length, 0);
  assert.equal(confirmDuringScan.edits.length, 0);
  assert.equal(cancelDuringScan.deferred, true);
  assert.equal(cancelDuringScan.updates.length, 0, 'Cancel during Continue must not paint expired over the scan');

  finishTarget();
  await continuePromise;

  const confirmAfterScan = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  await handlers.handleListEnrichConfirmButton(confirmAfterScan);

  assert.equal(written.length, 1);
  assert.deepEqual(written[0].$addToSet.allCharacters.$each, ['Alt1', 'Alt2']);
});

test('enrich: Continue refused by cooldown leaves Confirm usable', async (t) => {
  const { written } = stubDb(t, { entryName: 'Coolrace' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Coolrace' });
  t.after(() => clearEnrichSession(session.sessionId));
  markCooldown('Coolrace');

  const handlers = createEnrichHandlers({ services: {} });
  const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`);
  await handlers.handleListEnrichContinueButton(continueClick);

  assert.equal(continueClick.replies.length, 1);
  assert.ok(getEnrichSession(session.sessionId), 'session returned to the store after cooldown refusal');

  const confirmClick = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  await handlers.handleListEnrichConfirmButton(confirmClick);
  assert.equal(written.length, 1);
});

test('enrich: Continue refused by scan limit leaves Confirm usable', async (t) => {
  const { written } = stubDb(t, { entryName: 'Limitrace' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Limitrace' });
  t.after(() => clearEnrichSession(session.sessionId));

  const reservation = reserveUserScan('officer-1', { label: 'other scan', startedAt: Date.now() }, { allowMultiple: false });
  t.after(() => reservation.release());

  const handlers = createEnrichHandlers({ services: {} });
  const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`);
  await handlers.handleListEnrichContinueButton(continueClick);

  assert.equal(continueClick.replies.length, 1);
  assert.ok(getEnrichSession(session.sessionId), 'session returned to the store after scan-limit refusal');

  const confirmClick = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  await handlers.handleListEnrichConfirmButton(confirmClick);
  assert.equal(written.length, 1);
});

test('enrich: non-owner clicking Cancel or Confirm does not take the owner session', async (t) => {
  const { written } = stubDb(t, { entryName: 'Ownerrace' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Ownerrace' });
  t.after(() => clearEnrichSession(session.sessionId));

  const handlers = createEnrichHandlers({ services: {} });
  const strangerCancel = makeInteraction(`list-enrich:cancel:${session.sessionId}`, 'stranger-2');
  const strangerConfirm = makeInteraction(`list-enrich:confirm:${session.sessionId}`, 'stranger-2');
  await handlers.handleListEnrichCancelButton(strangerCancel);
  await handlers.handleListEnrichConfirmButton(strangerConfirm);

  assert.equal(strangerCancel.replies.length, 1);
  assert.equal(strangerCancel.updates.length, 0);
  assert.equal(strangerConfirm.replies.length, 1);
  assert.equal(written.length, 0);

  const ownerConfirm = makeInteraction(`list-enrich:confirm:${session.sessionId}`, 'officer-1');
  await handlers.handleListEnrichConfirmButton(ownerConfirm);
  assert.equal(written.length, 1);
});

test('enrich: Continue whose initial progress edit fails leaves Confirm usable', async (t) => {
  const { written } = stubDb(t, { entryName: 'Failstart' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Failstart' });
  t.after(() => clearEnrichSession(session.sessionId));

  const handlers = createEnrichHandlers({ services: {} });
  const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`, 'officer-1', {
    editReply: async () => { throw new Error('Unknown Webhook'); },
  });
  await assert.rejects(handlers.handleListEnrichContinueButton(continueClick), /Unknown Webhook/);

  assert.ok(getEnrichSession(session.sessionId), 'session restored when Continue fails before scanning');
  const confirmClick = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  await handlers.handleListEnrichConfirmButton(confirmClick);
  assert.equal(written.length, 1);
});

test('enrich: Cancel whose update fails restores the session so Confirm stays usable', async (t) => {
  const { written } = stubDb(t, { entryName: 'Cancelfail' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Cancelfail' });
  t.after(() => clearEnrichSession(session.sessionId));

  const handlers = createEnrichHandlers({ services: {} });
  const failingCancel = makeInteraction(`list-enrich:cancel:${session.sessionId}`, 'officer-1', {
    update: async () => { throw new Error('Unknown interaction'); },
  });
  await assert.rejects(handlers.handleListEnrichCancelButton(failingCancel), /Unknown interaction/);

  assert.ok(getEnrichSession(session.sessionId), 'session restored when Cancel fails before replacing the card');
  const confirmClick = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
  await handlers.handleListEnrichConfirmButton(confirmClick);
  assert.equal(written.length, 1);
});

test('enrich: Continue that ends in a scan error clears the claim instead of leaving a dangling session', async (t) => {
  stubDb(t, { entryName: 'Scanerr' });
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));

  const session = makeEnrichSession({ entryName: 'Scanerr' });
  t.after(() => clearEnrichSession(session.sessionId));

  const handlers = createEnrichHandlers({
    services: {},
    executeEnrichScanFn: async () => ({ result: null, error: new Error('worker offline') }),
  });
  const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`);
  await handlers.handleListEnrichContinueButton(continueClick);

  assert.equal(getEnrichSession(session.sessionId), null);
  const lateCancel = makeInteraction(`list-enrich:cancel:${session.sessionId}`);
  await handlers.handleListEnrichCancelButton(lateCancel);
  assert.equal(lateCancel.updates.length, 1, 'late Cancel sees expired rather than stuck busy');
});

for (const thirdAction of ['confirm', 'cancel']) {
  test(`enrich: finished Continue finally never releases a newer Confirm claim (third=${thirdAction})`, async (t) => {
    const entryName = thirdAction === 'confirm' ? 'AbaConfirm' : 'AbaCancel';
    const written = [];
    const broadcasts = [];
    const entry = { _id: 'a'.repeat(24), name: entryName, scope: 'global', allCharacters: [entryName] };
    clearUserLanguageCache();
    t.mock.method(mongoose, 'connect', async () => mongoose);
    t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
    t.mock.method(RosterSnapshot, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
    t.mock.method(TrustedUser, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
    t.mock.method(Blacklist, 'findById', () => ({ lean: async () => ({ ...entry }) }));
    t.mock.method(Blacklist, 'find', () => ({ collation() { return this; }, lean: async () => [{ ...entry }] }));
    t.mock.method(Whitelist, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));
    t.mock.method(Watchlist, 'findOne', () => ({ collation() { return this; }, lean: async () => null }));

    let writeEnteredResolve;
    const writeEntered = new Promise((resolve) => { writeEnteredResolve = resolve; });
    let finishWrite;
    const writeGate = new Promise((resolve) => { finishWrite = resolve; });
    t.after(() => finishWrite());

    t.mock.method(Blacklist, 'updateOne', async (_filter, update) => {
      written.push(update);
      writeEnteredResolve();
      await writeGate;
      return { modifiedCount: 1 };
    });
    t.after(async () => {
      clearUserLanguageCache();
      await disconnectDB();
    });

    const session = makeEnrichSession({ entryName });
    t.after(() => clearEnrichSession(session.sessionId));

    let finalEditEnteredResolve;
    const finalEditEntered = new Promise((resolve) => { finalEditEnteredResolve = resolve; });
    let finishFinalEdit;
    const finalEditGate = new Promise((resolve) => { finishFinalEdit = resolve; });
    t.after(() => finishFinalEdit());

    const handlers = createEnrichHandlers({
      services: { broadcastListChange: async () => { broadcasts.push(true); } },
      executeEnrichScanFn: async () => ({
        result: {
          alts: [{ name: 'Alt2', classId: 'artist', itemLevel: 1710 }],
          scannedNames: ['Alt2'],
          checkedCandidates: 1,
          attemptedCandidates: 1,
          failedCandidates: 0,
          rateLimitRetries: 0,
          stopReason: 'completed',
        },
        error: null,
      }),
    });

    let editCalls = 0;
    const continueClick = makeInteraction(`list-enrich:continue:${session.sessionId}`, 'officer-1', {
      editReply: async () => {
        editCalls += 1;
        // 1st edit is initial progress; 2nd edit is the final result card after refreshEnrichSession.
        if (editCalls === 2) {
          finalEditEnteredResolve();
          await finalEditGate;
        }
        return { id: 'msg-1' };
      },
    });

    const continuePromise = handlers.handleListEnrichContinueButton(continueClick);
    await finalEditEntered;

    // Member clicks Confirm before Continue's final editReply returns.
    const firstConfirm = makeInteraction(`list-enrich:confirm:${session.sessionId}`);
    const firstConfirmPromise = handlers.handleListEnrichConfirmButton(firstConfirm);
    await writeEntered;

    // Now Continue's final editReply returns and its finally block runs while Confirm is still writing.
    finishFinalEdit();
    await continuePromise;

    const thirdClick = makeInteraction(`list-enrich:${thirdAction}:${session.sessionId}`);
    const thirdPromise = thirdAction === 'confirm'
      ? handlers.handleListEnrichConfirmButton(thirdClick)
      : handlers.handleListEnrichCancelButton(thirdClick);
    await delay(10);

    finishWrite();
    await Promise.all([firstConfirmPromise, thirdPromise]);

    assert.equal(written.length, 1, 'only the first Confirm may write');
    assert.equal(broadcasts.length, 1, 'only the first Confirm may broadcast');
    assert.equal(thirdClick.deferred, true, 'third press must only acknowledge while Confirm holds the claim');
    assert.equal(thirdClick.updates.length, 0, 'Cancel must not overwrite the card while Confirm is writing');
    assert.equal(thirdClick.edits.length, 0);
  });
}
