import test from 'node:test';
import assert from 'node:assert/strict';

import {
  autoProposalKind,
  buildDecidedApprovalPayload,
  buildListAddApprovalEmbed,
} from '../bot/handlers/list/approvalCards.js';
import { buildListAddApprovalActionRow } from '../bot/handlers/list/services/approvals.js';
import { buildBroadcastPayload } from '../bot/handlers/list/services/broadcasts.js';
import { t } from '../bot/services/i18n/index.js';
import { COLORS } from '../bot/utils/ui.js';

const GUILD = { name: 'Game Is Life' };
const LANGS = ['vi', 'en', 'jp'];
const BARS = { brand: 900, buffAtk: 900, identity: 500, identityZ2: null };
const gate = (name, brandTenths, buffAtkTenths, identityTenths, overrides = {}) => ({
  gate: name, brandTenths, buffAtkTenths, identityTenths, identityZ2Tenths: null, thresholdsTenths: BARS,
  logsUrl: `https://lostark.bible/logs/${name}`, ...overrides,
});

function blackPayload(overrides = {}) {
  return {
    requestId: 'f10bafc2-5ce1-4cb4-9502-d6d95c69fe08',
    guildId: 'owner-guild-1',
    channelId: '',
    type: 'black',
    name: 'Lowbuffsup',
    reason: 'Low buffs in every gate (public log)',
    raid: 'Kazeros Hard',
    logsUrl: 'https://lostark.bible/logs/G1',
    scope: 'global',
    action: 'add',
    source: 'auto-blacklist-public',
    autoProposalTier: '',
    requestedByUserId: 'auto-blacklist',
    requestedByDisplayName: 'Auto-blacklist (Public log)',
    autoGates: [gate('G2', 842, 796, 488), gate('G1', 850, 803, 612)],
    ...overrides,
  };
}

const fieldByName = (embed, label) => embed.data.fields.find((field) => field.name.includes(label));
const buffLines = (embed, lang) => fieldByName(embed, t('dialogue.approval.artist.fields.buffs', lang)).value.split('\n');

test('the kind of a request follows its source, so a picked list never changes it', () => {
  assert.equal(autoProposalKind(blackPayload()), 'black');
  assert.equal(autoProposalKind(blackPayload({ type: 'watch', source: 'auto-blacklist-local' })), 'black');
  assert.equal(autoProposalKind({ source: 'auto-whitelist-public', autoProposalTier: 'near' }), 'near');
  assert.equal(autoProposalKind({ source: 'auto-whitelist-local', autoProposalTier: 'pass' }), 'pass');
  assert.equal(autoProposalKind({ source: 'manual', type: 'black' }), '');
  assert.equal(autoProposalKind(null), '');
});

test('a blacklist proposal names the low buffs of each gate, G1 first, over its bars', () => {
  const embed = buildListAddApprovalEmbed(GUILD, blackPayload(), { lang: 'vi' });
  const lines = buffLines(embed, 'vi');

  assert.equal(embed.data.title, '⛔ Đề xuất Blacklist · Lowbuffsup');
  assert.equal(embed.data.color, COLORS.danger);
  assert.match(embed.data.description, /Artist/);
  assert.match(lines[1], /`G1`.*\(thấp: Brand, Atk\)$/);
  assert.match(lines[2], /`G2`.*\(thấp: Brand, Atk, Identity\)$/);
  assert.match(lines[3], /📏.*90\.0.*90\.0.*50\.0.*\(mức tối thiểu\)$/);
  assert.match(embed.data.footer.text, /14 ngày/);
  assert.equal(fieldByName(embed, t('dialogue.approval.fields.requestId', 'vi')), undefined);
  assert.match(fieldByName(embed, t('dialogue.approval.fields.requestedBy', 'vi')).value, /log public.*logs\/G1.*logs\/G2/);
});

test('deaths are shown for the gates that have them, and never when a log says nothing', () => {
  const deathsOf = (autoGates) => fieldByName(
    buildListAddApprovalEmbed(GUILD, blackPayload({ autoGates }), { lang: 'vi' }),
    t('dialogue.approval.artist.black.deaths.name', 'vi'),
  );

  const shown = deathsOf([gate('G1', 850, 803, 612, { deaths: 0 }), gate('G2', 842, 796, 488, { deaths: 2 })]);
  assert.match(shown.value, /`G2`: 2 lần/);
  assert.doesNotMatch(shown.value, /G1/);
  assert.equal(deathsOf([gate('G1', 850, 803, 612), gate('G2', 842, 796, 488)]), undefined);
});

test('a Bard blacklist card has the Z2 column and no advice about the Z2 gap', () => {
  const autoGates = [gate('G1', 850, 803, 480, { identityZ2Tenths: 300, thresholdsTenths: { ...BARS, identityZ2: 500 } })];
  const embed = buildListAddApprovalEmbed(GUILD, blackPayload({ autoGates }), { lang: 'vi' });
  assert.match(buffLines(embed, 'vi')[1], /30\.0/);
  assert.equal(fieldByName(embed, t('dialogue.approval.artist.z2Warning.name', 'vi')), undefined);
});

test('its buttons are Blacklist, Watchlist, Skip and Edit in every language', () => {
  for (const lang of LANGS) {
    const buttons = buildListAddApprovalActionRow(blackPayload(), lang).toJSON().components;
    assert.deepEqual(buttons.map((button) => button.custom_id.split(':')[0]), [
      'listadd_approve', 'listadd_approvewatch', 'listadd_reject', 'listadd_edit',
    ]);
    assert.deepEqual(buttons.slice(0, 2).map((button) => button.label), ['Blacklist', 'Watchlist']);
  }
});

test('a decided card names the list the approver chose and keeps the table', () => {
  const decide = (outcome, type) => buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } }, payload: blackPayload({ type }), outcome, approver: 'Officer', lang: 'en',
  }).embeds[0];
  const list = (embed) => fieldByName(embed, t('dialogue.approval.fields.list', 'en'));

  assert.match(list(decide('approved', 'black')).value, /blacklist/i);
  assert.match(list(decide('approved', 'watch')).value, /watchlist/i);
  assert.equal(list(decide('rejected', 'black')), undefined);
  assert.equal(buffLines(decide('approved', 'black'), 'en').length, 4);
});

test('an approved proposal is announced as found by Artist, with the low buffs and the deaths', () => {
  const payload = blackPayload({ autoGates: [gate('G1', 850, 803, 612, { deaths: 1 })] });
  const { embeds } = buildBroadcastPayload({
    action: 'added', entry: { name: payload.name, reason: payload.reason, raid: payload.raid, scope: 'global', addedAt: new Date() },
    type: 'black', statMap: new Map(), source: payload.source, autoGates: payload.autoGates, lang: 'vi',
  });
  const text = JSON.stringify(embeds[0].toJSON?.() ?? embeds[0]);
  assert.match(text, /Artist/);
  assert.match(text, /thấp: Brand, Atk/);
  assert.match(text, /1 lần/);
  assert.doesNotMatch(text, /xem lại log/, 'advice for the approver stays out of a decided notice');
});

test('three languages define the blacklist texts, without dashes', () => {
  for (const lang of LANGS) {
    for (const key of ['title', 'gateLow', 'thresholdLabel', 'footer', 'deaths.name', 'deaths.line', 'deaths.tail', 'buttons.skip', 'hero.variants.0', 'hero.variants.1']) {
      const value = t(`dialogue.approval.artist.black.${key}`, lang);
      assert.notEqual(value, `dialogue.approval.artist.black.${key}`, `${lang} ${key}`);
      assert.doesNotMatch(value, /[\u2013\u2014]/, `${lang} ${key}`);
    }
    assert.match(t('dialogue.approval.artist.blackReason.variants.0', lang), /\{source\}/);
  }
});

test('every language has six different openings and seven different reasons, each with its variables and no dash', () => {
  const pools = [
    ['dialogue.approval.artist.black.hero.variants', 6, ['Kazeros Hard', 'Tenmau']],
    ['dialogue.approval.artist.blackReason.variants', 7, ['SOURCE']],
  ];
  for (const lang of ['vi', 'en', 'jp']) {
    for (const [key, count, shown] of pools) {
      const lines = t(key, lang, { raid: 'Kazeros Hard', name: 'Tenmau', source: 'SOURCE' });
      assert.equal(new Set(lines).size, count, `${lang} ${key}`);
      for (const line of lines) {
        for (const value of shown) assert.ok(line.includes(value), `${lang}: ${line}`);
        assert.doesNotMatch(line, /[\u2014\u2013]| - |\{\w+\}/, `${lang}: ${line}`);
      }
    }
  }
});
