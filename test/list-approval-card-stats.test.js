import test from 'node:test';
import assert from 'node:assert/strict';
import { buildListAddApprovalEmbed } from '../bot/handlers/list/helpers.js';
import { t } from '../bot/services/i18n/index.js';

const GUILD = { name: 'Du Test (Web)' };
const SNAPSHOT = { name: 'Daivuong', itemLevel: 1780, combatScore: '4407.37', world: 'Thaemine' };

function memberPayload(overrides = {}) {
  return {
    requestId: 'a'.repeat(24),
    type: 'black',
    action: 'add',
    name: 'Daivuong',
    raid: 'Kazeros Hard',
    reason: 'test add web',
    scope: 'global',
    requestedByDisplayName: 'Linh',
    requestedByUserId: '111111111111111111',
    ...overrides,
  };
}

const fieldNames = (embed) => embed.data.fields.map((field) => field.name);
const fieldByName = (embed, label) => embed.data.fields.find((field) => field.name.includes(label));
const scopeTags = (lang) => ['global', 'local'].map((key) => `[${t(`dialogue.approval.scopeTag.${key}`, lang)}]`);

test('the hero line no longer repeats the scope the Scope field shows', () => {
  for (const lang of ['vi', 'en', 'jp']) {
    for (const scope of ['global', 'server']) {
      const views = [
        buildListAddApprovalEmbed(GUILD, memberPayload({ scope }), { lang }),
        buildListAddApprovalEmbed(GUILD, memberPayload({ scope }), { lang, forRequester: true }),
        buildListAddApprovalEmbed(GUILD, memberPayload({ scope, type: 'white', source: 'auto-whitelist-public' }), { lang }),
      ];
      for (const embed of views) {
        for (const tag of scopeTags(lang)) {
          assert.ok(!embed.data.description.includes(tag), `${lang} ${scope}: hero still shows ${tag}`);
        }
        assert.ok(fieldByName(embed, t('dialogue.approval.fields.scope', lang)), `${lang} ${scope}: Scope field kept`);
      }
    }
  }
});

test('a roster snapshot adds Item level, CP and Server right after the List, Raid and Scope row', () => {
  const embed = buildListAddApprovalEmbed(GUILD, memberPayload(), { lang: 'vi', snapshot: SNAPSHOT });
  const names = fieldNames(embed);
  const scopeIndex = names.findIndex((name) => name.includes(t('dialogue.approval.fields.scope', 'vi')));
  const statFields = embed.data.fields.slice(scopeIndex + 1, scopeIndex + 4);

  assert.deepEqual(statFields.map((field) => field.value), ['`1780.00`', '`4407.37 CP`', '`Thaemine`']);
  assert.ok(statFields.every((field) => field.inline));
  assert.ok(statFields[0].name.includes(t('dialogue.broadcast.fields.itemLevel', 'vi')));
  assert.ok(statFields[1].name.includes(t('dialogue.broadcast.fields.combatPower', 'vi')));
  assert.ok(statFields[2].name.includes(t('dialogue.approval.fields.server', 'vi')));
  assert.ok(embed.data.fields[scopeIndex + 4].name.includes(t('dialogue.approval.fields.reason', 'vi')));
});

test('without a snapshot the card keeps its old fields', () => {
  const embed = buildListAddApprovalEmbed(GUILD, memberPayload(), { lang: 'vi' });
  for (const key of ['dialogue.broadcast.fields.itemLevel', 'dialogue.broadcast.fields.combatPower', 'dialogue.approval.fields.server']) {
    assert.equal(fieldByName(embed, t(key, 'vi')), undefined);
  }
});

test('a partial snapshot shows only the values it has and still fills whole inline rows', () => {
  const embed = buildListAddApprovalEmbed(GUILD, memberPayload(), { lang: 'vi', snapshot: { name: 'Daivuong', world: 'Thaemine' } });
  const inline = embed.data.fields.filter((field) => field.inline);

  assert.ok(fieldByName(embed, t('dialogue.approval.fields.server', 'vi')));
  assert.equal(fieldByName(embed, t('dialogue.broadcast.fields.itemLevel', 'vi')), undefined);
  assert.equal(inline.length % 3, 0, `${inline.length} inline fields leave a ragged row`);
});
