import test from 'node:test';
import assert from 'node:assert/strict';
import Blacklist from '../bot/models/Blacklist.js';
import { handleApprovedEditRequest } from '../bot/handlers/list/add/editApproval.js';

test('an approved edit that closes with an alert also redraws the other approvers\' DMs', async (t) => {
  t.mock.method(Blacklist, 'findById', async () => null);
  const peerCards = [];
  let completed = 0;
  await handleApprovedEditRequest({
    interaction: { message: { id: 'clicked' }, editReply: async () => {}, deferred: true },
    payload: { requestId: 'req-edit', type: 'black', name: 'Gonechar', existingEntryId: 'b'.repeat(24), action: 'edit' },
    syncApproverDmMessages: async (_payload, build, options) => {
      assert.equal(options.excludeMessageId, 'clicked');
      peerCards.push(build('vi'));
    },
    broadcastListChange: async () => assert.fail('Nothing changed'),
    notifyRequesterAboutDecision: async () => {},
    completeApproval: async () => { completed += 1; },
    beforeWrite: async () => {},
    lang: 'en',
  });
  assert.equal(completed, 1);
  assert.equal(peerCards.length, 1, 'the other approvers must leave the processing card');
  const buttons = peerCards[0].components.flatMap((row) => row.toJSON().components);
  assert.ok(buttons.every((button) => button.disabled), 'the peer card carries the closed result row');
});
