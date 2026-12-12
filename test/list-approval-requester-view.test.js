import test from 'node:test';
import assert from 'node:assert/strict';
import { buildListAddApprovalEmbed } from '../bot/handlers/list/helpers.js';
import { t } from '../bot/services/i18n/index.js';

const GUILD = { name: 'Du Test (Web)' };
const REQUESTER_ID = '111111111111111111';

const payload = {
  requestId: 'a'.repeat(24),
  type: 'black',
  action: 'add',
  name: 'Daivuong',
  raid: 'Kazeros Hard',
  reason: 'test add',
  scope: 'global',
  requestedByDisplayName: 'Linh',
  requestedByUserId: REQUESTER_ID,
};

const mentionsRequester = (embed) => (embed.data.fields || [])
  .some((field) => String(field.value).includes(`<@${REQUESTER_ID}>`));

// /la-list add shows the requester their own copy of the approval card:
// a waiting footer, a requester title, and no field naming themselves.
test('the requester copy of an approval card differs from the approver copy', () => {
  for (const lang of ['en', 'vi', 'jp']) {
    const approver = buildListAddApprovalEmbed(GUILD, payload, { lang });
    const requester = buildListAddApprovalEmbed(GUILD, payload, { lang, forRequester: true });

    assert.equal(requester.data.footer.text, t('dialogue.approval.requester.footer', lang), `${lang}: requester footer`);
    assert.ok(approver.data.footer.text.includes(t('dialogue.approval.footer', lang)), `${lang}: approver footer`);
    assert.notEqual(requester.data.title, approver.data.title, `${lang}: titles differ`);
    assert.equal(mentionsRequester(approver), true, `${lang}: approver sees who asked`);
    assert.equal(mentionsRequester(requester), false, `${lang}: requester is not shown to themselves`);
  }
});
