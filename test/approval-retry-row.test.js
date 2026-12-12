import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';

const { buildApprovalRetryRow } = await import('../bot/handlers/list/helpers.js');
const { t } = await import('../bot/services/i18n/index.js');

// The approval and overwrite button handlers parse `${action}:${requestId}`
// back out of this custom id when an approver retries after a restart.
test('approval retry row keeps the action and request id in one enabled button', () => {
  for (const lang of ['en', 'vi', 'jp']) {
    const row = buildApprovalRetryRow('listadd_overwrite', 'req-42', lang).toJSON();
    assert.equal(row.components.length, 1);
    const [button] = row.components;
    assert.equal(button.custom_id, 'listadd_overwrite:req-42');
    assert.equal(button.label, t('dialogue.approval.flow.retry', lang));
    assert.notEqual(button.label, 'dialogue.approval.flow.retry');
    assert.equal(button.style, ButtonStyle.Secondary);
    assert.notEqual(button.disabled, true);
  }
});
