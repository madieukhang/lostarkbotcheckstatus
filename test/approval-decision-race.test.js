import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PendingApproval from '../bot/models/PendingApproval.js';
import UserPreference from '../bot/models/UserPreference.js';
import { createListAddApprovalButtonHandler } from '../bot/handlers/list/add/approvalButton.js';
import { createListAddOverwriteButtonHandler } from '../bot/handlers/list/add/overwriteButton.js';
import { clearUserLanguageCache } from '../bot/services/i18n/index.js';
import { disconnectDB } from '../bot/db.js';
import { mockPendingApprovalModel } from './helpers/pending-approval-model.js';

function stubPending(t, overrides = {}) {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  clearUserLanguageCache();
  t.after(async () => { clearUserLanguageCache(); await disconnectDB(); });
  return mockPendingApprovalModel(t, PendingApproval, {
    requestId: 'race', name: 'Char', type: 'black', approverIds: ['a', 'b'], ...overrides,
  }).get;
}

for (const secondAction of ['reject', 'approve']) {
  test(`concurrent approve/${secondAction} produces one decision and at most one write`, async t => {
    const getPending = stubPending(t);
    const outcomes = [];
    let acknowledgements = 0;
    let release;
    const acknowledged = new Promise(resolve => { release = resolve; });
    const handler = createListAddApprovalButtonHandler({
      executeListAddToDatabase: async () => { outcomes.push('write'); return { ok: true }; },
      syncApproverDmMessages: async () => {},
      notifyRequesterAboutDecision: async (_payload, _result, rejected) => { outcomes.push(rejected ? 'rejected' : 'approved'); },
    });
    const click = (id, action) => ({
      customId: `listadd_${action}:race`, user: { id, tag: id }, message: { id },
      client: { guilds: { cache: new Map() } },
      deferUpdate: async () => { if (++acknowledgements === 2) release(); await acknowledged; },
      editReply: async () => {}, reply: async () => {}, followUp: async () => {},
    });
    await Promise.all([handler(click('a', 'approve')), handler(click('b', secondAction))]);
    assert.equal(outcomes.filter(value => value === 'approved' || value === 'rejected').length, 1);
    assert.ok(outcomes.filter(value => value === 'write').length <= 1);
    assert.ok(!(outcomes.includes('rejected') && outcomes.includes('write')));
    assert.equal(getPending(), null);
  });
}

for (const [customId, factory, action] of [
  ['listadd_approve:race', createListAddApprovalButtonHandler, 'add'],
  ['listadd_keep:race', createListAddOverwriteButtonHandler, 'add'],
]) {
  test(`${customId} preserves the request if Discord acknowledgement fails`, async t => {
    const getPending = stubPending(t, { action });
    await assert.rejects(factory({})({
      customId, user: { id: 'a' },
      deferUpdate: async () => { throw new Error('Unknown interaction'); },
    }), /Unknown interaction/);
    const pending = getPending();
    assert.ok(pending);
    assert.equal(pending.processingAction, undefined, 'a failed acknowledgement must not claim the request');
    assert.equal(pending.processingToken, undefined);
  });
}

test('failure to show processing restores an unexecuted approval request', async t => {
  const getPending = stubPending(t);
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: () => assert.fail('Rendering failed before execution'),
  });
  await assert.rejects(handler({
    customId: 'listadd_approve:race', user: { id: 'a' }, message: { id: 'dm' },
    deferUpdate: async () => {}, editReply: async () => { throw new Error('Render failed'); },
  }), /Render failed/);
  assert.ok(getPending());
});

test('a transient single-approval failure retains a working retry button and completes on retry', async t => {
  const getPending = stubPending(t);
  let fail = true;
  let executions = 0;
  const edits = [];
  const decisions = [];
  const handler = createListAddApprovalButtonHandler({
    executeListAddToDatabase: async (_payload, { beforeWrite }) => {
      await beforeWrite();
      executions += 1;
      if (fail) throw new Error('Transient storage failure');
      return { ok: true };
    },
    syncApproverDmMessages: async () => {},
    notifyRequesterAboutDecision: async (_payload, result) => decisions.push(result),
  });
  const click = {
    customId: 'listadd_approve:race', user: { id: 'a' }, message: { id: 'dm' },
    client: { guilds: { cache: new Map() } },
    deferUpdate: async () => {}, editReply: async value => edits.push(value), followUp: async () => {},
  };
  await handler(click);
  assert.ok(getPending());
  assert.equal(getPending().processingToken, undefined);
  const retry = edits.at(-1).components[0].toJSON().components[0];
  assert.equal(retry.custom_id, click.customId);
  assert.notEqual(retry.disabled, true);
  await handler({ ...click, customId: 'listadd_reject:race' });
  assert.equal(executions, 1, 'a started approval cannot be reversed after an uncertain write');
  assert.deepEqual(decisions, []);
  fail = false;
  await handler(click);
  assert.equal(getPending(), null);
  assert.equal(executions, 2);
  assert.deepEqual(decisions, [{ ok: true }]);
});
