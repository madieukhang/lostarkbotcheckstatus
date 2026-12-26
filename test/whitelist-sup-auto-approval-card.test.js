import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDecidedApprovalPayload,
  buildListAddApprovalEmbed,
  buildSupersededApprovalMessage,
} from '../bot/handlers/list/approvalCards.js';
import { buildBroadcastPayload } from '../bot/handlers/list/services/broadcasts.js';
import { buildListAddApprovalActionRow } from '../bot/handlers/list/services/approvals.js';
import { t } from '../bot/services/i18n/index.js';
import { COLORS } from '../bot/utils/ui.js';

const OWNER_GUILD = { name: 'Game Is Life' };
const LOG_URL = 'https://lostark.bible/logs/123456';

function autoPayload(overrides = {}) {
  return {
    requestId: 'f10bafc2-5ce1-4cb4-9502-d6d95c69fe08',
    guildId: 'owner-guild-1',
    channelId: '',
    type: 'white',
    name: 'Protectionavi',
    reason: 'Auto-whitelist (Public log) · Brand/Atk/Identity avg 3 DPS · Belgardin Hard: G1 97.5%/97.5%/83.5%',
    raid: 'Belgardin Hard',
    logsUrl: LOG_URL,
    scope: 'global',
    action: 'add',
    source: 'auto-whitelist-public',
    requestedByUserId: '390361918071635968',
    requestedByDisplayName: 'Auto-whitelist (Public log)',
    autoGates: [
      { gate: 'G2', brandTenths: 984, buffAtkTenths: 991, identityTenths: 868, identityZ2Tenths: null },
      { gate: 'G1', brandTenths: 975, buffAtkTenths: 975, identityTenths: 835, identityZ2Tenths: null },
    ],
    ...overrides,
  };
}

const fieldByName = (embed, label) => embed.data.fields.find((field) => field.name.includes(label));
const artistHeroes = (lang) => {
  const pool = [0, 1, 2, 3, 4, 5].map((index) => t(`dialogue.approval.artist.hero.variants.${index}`, lang));
  return pool.filter((line) => !line.startsWith('dialogue.'));
};

test('an auto-whitelist proposal opens with an Artist line that stays the same on every render', () => {
  const first = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' });
  const second = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' });

  assert.equal(first.data.description, second.data.description);
  assert.match(first.data.description, /Artist/);
  assert.match(first.data.description, /Protectionavi/);
  assert.doesNotMatch(first.data.description, /Một thành viên/);
  assert.ok(artistHeroes('vi').length >= 3, 'the Artist hero has several lines to pick from');
});

test('different proposals can draw different Artist lines', () => {
  const heroes = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((seed) => buildListAddApprovalEmbed(
    OWNER_GUILD,
    autoPayload({ requestId: `${seed}0000000-0000-4000-8000-000000000000` }),
    { lang: 'vi' },
  ).data.description));
  assert.ok(heroes.size > 1);
});

test('the reason of a proposal is a buff table with one row per gate, G1 first', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' });
  const lines = fieldByName(embed, t('dialogue.approval.artist.fields.buffs', 'vi')).value.split('\n');

  assert.equal(lines.length, 3);
  for (const icon of ['🎯', '⚔️', '✨']) assert.ok(lines[0].includes(icon), `header shows ${icon}`);
  assert.ok(lines[1].startsWith('`G1`'));
  assert.ok(lines[2].startsWith('`G2`'));
  assert.deepEqual(lines[1].match(/`[\d. ]+%`/g), ['`97.5%`', '`97.5%`', '`83.5%`']);
  assert.deepEqual(lines[2].match(/`[\d. ]+%`/g), ['`98.4%`', '`99.1%`', '`86.8%`']);
});

test('a Bard proposal adds the Z2 column to the table', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload({
    autoGates: [
      { gate: 'G1', brandTenths: 967, buffAtkTenths: 952, identityTenths: 661, identityZ2Tenths: 640 },
      { gate: 'G2', brandTenths: 979, buffAtkTenths: 962, identityTenths: 642, identityZ2Tenths: 1000 },
    ],
  }), { lang: 'vi' });
  const lines = fieldByName(embed, t('dialogue.approval.artist.fields.buffs', 'vi')).value.split('\n');

  assert.ok(lines[0].includes('🎵'));
  assert.equal(lines[1].match(/`[\d. ]+%`/g).length, 4);
  // The Z2 column pads 64.0 to the width of 100.0, so both rows stay aligned.
  assert.ok(lines[1].endsWith('` 64.0%`'));
  assert.ok(lines[2].endsWith('`100.0%`'));
});

test('a Bard proposal warns about a gate whose Z2 sits more than 10 points under Z1', () => {
  const warningName = t('dialogue.approval.artist.z2Warning.name', 'en');
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload({
    autoGates: [
      { gate: 'G1', brandTenths: 967, buffAtkTenths: 952, identityTenths: 800, identityZ2Tenths: 685 },
      { gate: 'G2', brandTenths: 979, buffAtkTenths: 962, identityTenths: 661, identityZ2Tenths: 640 },
    ],
  }), { lang: 'en' });
  const warning = fieldByName(embed, warningName);
  assert.ok(warning, 'the warning field is present');
  assert.match(warning.value, /G1/);
  assert.match(warning.value, /11\.5/);
  assert.doesNotMatch(warning.value, /G2/, 'a 2.1-point gap is normal');
});

test('the Z2 warning needs a gap above 10 points and a Bard row', () => {
  const warningName = t('dialogue.approval.artist.z2Warning.name', 'en');
  const exactlyTen = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload({
    autoGates: [{ gate: 'G1', brandTenths: 967, buffAtkTenths: 952, identityTenths: 750, identityZ2Tenths: 650 }],
  }), { lang: 'en' });
  assert.equal(fieldByName(exactlyTen, warningName), undefined, 'a gap of exactly 10.0 points is not flagged');
  const notBard = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'en' });
  assert.equal(fieldByName(notBard, warningName), undefined);
});

// The approver picks the list for a near-miss; every other request is
// approved or rejected as filed.
test('a near-miss proposal offers Whitelist, Watchlist and Skip, then Edit', () => {
  const row = buildListAddApprovalActionRow(autoPayload({ autoProposalTier: 'near' }), 'en').toJSON();
  assert.deepEqual(
    row.components.map((button) => button.custom_id),
    ['approve', 'approvewatch', 'reject', 'edit'].map((action) => `listadd_${action}:f10bafc2-5ce1-4cb4-9502-d6d95c69fe08`),
  );
  assert.deepEqual(
    row.components.slice(0, 3).map((button) => button.label),
    ['whitelist', 'watchlist', 'skip'].map((key) => t(`dialogue.approval.artist.near.buttons.${key}`, 'en')),
  );
});

test('a full-pass proposal keeps Approve and Reject', () => {
  const row = buildListAddApprovalActionRow(autoPayload({ autoProposalTier: 'pass' }), 'en').toJSON();
  assert.deepEqual(
    row.components.map((button) => button.custom_id.split(':')[0]),
    ['listadd_approve', 'listadd_reject', 'listadd_edit'],
  );
  assert.equal(row.components[0].label, t('common.actions.approve', 'en'));
});

test('Artist is the requester, with the log it came from, and the card has no List or Request ID', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' });
  const requester = fieldByName(embed, t('dialogue.approval.fields.requestedBy', 'vi'));

  assert.match(requester.value, /Artist/);
  assert.ok(requester.value.includes(LOG_URL));
  assert.doesNotMatch(requester.value, /<@/);
  assert.equal(fieldByName(embed, t('dialogue.approval.fields.list', 'vi')), undefined);
  assert.equal(fieldByName(embed, t('dialogue.approval.fields.requestId', 'vi')), undefined);
  // A rejected name rests for the 14-day rejection cooldown before Artist proposes it again.
  assert.equal(embed.data.footer.text, `🛡️ ${t('dialogue.approval.artist.footer', 'vi', { days: 14 })}`);
});

test('a Local Reader proposal names Local Reader as its source', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, autoPayload({ source: 'auto-whitelist-local', logsUrl: '' }), { lang: 'vi' });
  const requester = fieldByName(embed, t('dialogue.approval.fields.requestedBy', 'vi'));

  assert.equal(requester.value, t('dialogue.approval.artist.requester.local', 'vi'));
});

test('a proposal saved before the table existed still shows its reason text', () => {
  const payload = autoPayload({ autoGates: undefined });
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, payload, { lang: 'vi' });

  assert.equal(fieldByName(embed, t('dialogue.approval.fields.reason', 'vi')).value, payload.reason);
});

test('a member request keeps the member hero, requester and Request ID', () => {
  const payload = autoPayload({ source: '', autoGates: undefined, requestedByDisplayName: 'Linh', requestedByUserId: '111111111111111111' });
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, payload, { lang: 'vi' });

  assert.match(embed.data.description, /Một thành viên/);
  assert.ok(fieldByName(embed, t('dialogue.approval.fields.requestId', 'vi')));
  assert.equal(embed.data.footer.text, `🛡️ ${t('dialogue.approval.footer', 'vi')}`);
});

test('a decided proposal keeps the table and drops the requester-channel footer', () => {
  const { embeds } = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } },
    payload: autoPayload(),
    outcome: 'rejected',
    approver: 'officer#0001',
    lang: 'vi',
  });
  const [embed] = embeds;

  assert.ok(fieldByName(embed, t('dialogue.approval.artist.fields.buffs', 'vi')));
  assert.equal(embed.data.footer.text, t('dialogue.approval.artist.decidedFooter', 'vi'));
  assert.equal(embed.toJSON().timestamp, undefined);
});

test('all three locales define six dash-free Artist hero variants and Notify Artist headlines', () => {
  for (const lang of ['en', 'vi', 'jp']) {
    const heroes = artistHeroes(lang);
    assert.equal(heroes.length, 6, `${lang} should have 6 Artist hero variants`);
    for (const line of heroes) {
      assert.doesNotMatch(line, /[—–]| - /, `${lang} hero must not use dashes`);
    }
    const notifyLine = t('dialogue.broadcast.headlines.addedByArtist', lang, {
      name: 'Protectionavi',
      list: 'Whitelist',
      scope: '',
    });
    assert.match(notifyLine, /Artist/);
    assert.match(notifyLine, /Protectionavi/);
    assert.doesNotMatch(notifyLine, /[—–]| - /);
    const autoTitle = t('dialogue.broadcast.titles.addedByArtist', lang, {
      list: 'Whitelist',
      name: 'Protectionavi',
    });
    assert.ok(autoTitle.includes('Whitelist') && autoTitle.includes('Protectionavi'), autoTitle);
    assert.notEqual(
      autoTitle,
      t('dialogue.broadcast.titles.added', lang, { list: 'Whitelist', name: 'Protectionavi' }),
    );
    assert.doesNotMatch(autoTitle, /[—–]| - /);
    const reasonVariants = t('dialogue.approval.artist.defaultReason.variants', lang, {
      source: t('dialogue.approval.artist.reasonSource.public', lang),
    });
    assert.equal(reasonVariants.length, 7, `${lang} should have 7 defaultReason variants`);
    for (const line of reasonVariants) {
      assert.doesNotMatch(line, /[—–]| - /, `${lang} defaultReason must not use dashes`);
    }
    const nearReasonVariants = t('dialogue.approval.artist.nearMissReason.variants', lang, {
      details: 'G2 Atk 94.9%/95% (-0.1)',
      source: t('dialogue.approval.artist.reasonSource.public', lang),
    });
    assert.equal(nearReasonVariants.length, 7, `${lang} should have 7 nearMissReason variants`);
    for (const line of nearReasonVariants) {
      assert.doesNotMatch(line, /[—–]| - /, `${lang} nearMissReason must not use dashes`);
      assert.ok(line.includes('G2 Atk 94.9%/95% (-0.1)'), `${lang} nearMissReason must include details`);
    }
  }
});

test('an approved Artist Notify broadcast uses the auto-add title, buff table, default reason, and add time', () => {
  const payload = autoPayload({ reason: 'Buff mượt quá trời, Artist lén ghi tên vào sổ ngoan rồi nha~ (log public)' });
  const entry = {
    name: payload.name,
    reason: payload.reason,
    raid: payload.raid,
    scope: payload.scope,
    allCharacters: [payload.name],
    addedAt: new Date('2026-12-08T00:00:00.000Z'),
  };
  const { embeds: [artistEmbed] } = buildBroadcastPayload({
    action: 'added',
    entry,
    type: 'white',
    statMap: new Map(),
    source: payload.source,
    autoGates: payload.autoGates,
    lang: 'vi',
  });

  assert.equal(artistEmbed.data.title, '✅ Whitelist · Auto-add · Protectionavi');
  assert.match(artistEmbed.data.description, /Artist/);
  assert.ok(fieldByName(artistEmbed, t('dialogue.approval.artist.fields.buffs', 'vi')));
  assert.equal(fieldByName(artistEmbed, t('dialogue.broadcast.fields.reason', 'vi'))?.value, payload.reason);
  assert.equal(fieldByName(artistEmbed, t('dialogue.approval.artist.fields.note', 'vi')), undefined);
  assert.equal(
    fieldByName(artistEmbed, t('dialogue.broadcast.fields.added', 'vi'))?.value,
    '<t:1796688000:R>',
  );

  const { embeds: [memberEmbed] } = buildBroadcastPayload({
    action: 'added',
    entry: { ...entry, reason: 'Good support' },
    type: 'white',
    statMap: new Map(),
    lang: 'vi',
  });
  assert.equal(memberEmbed.data.title, '✅ Whitelist · Đã thêm · Protectionavi');
  assert.doesNotMatch(memberEmbed.data.description, /Artist/);
  assert.equal(fieldByName(memberEmbed, t('dialogue.broadcast.fields.reason', 'vi')).value, 'Good support');
});

// ─── Near-miss card ───

const PRIMARY_TENTHS = Object.freeze({ brand: 950, buffAtk: 950, identity: 600, identityZ2: null });

// G1 misses Atk by 0.1 and Identity by 0.5 (weighted 0.21); G2 passes.
function nearPayload(overrides = {}) {
  return autoPayload({
    raid: 'Serca Nightmare',
    autoProposalTier: 'near',
    autoGates: [
      { gate: 'G2', brandTenths: 962, buffAtkTenths: 953, identityTenths: 660, identityZ2Tenths: null, tier: 'pass', branch: 'primary', thresholdsTenths: { ...PRIMARY_TENTHS }, shortfallHundredths: 0 },
      { gate: 'G1', brandTenths: 970, buffAtkTenths: 949, identityTenths: 595, identityZ2Tenths: null, tier: 'near', branch: 'primary', thresholdsTenths: { ...PRIMARY_TENTHS }, shortfallHundredths: 21 },
    ],
    ...overrides,
  });
}
const buffLines = (embed, lang = 'vi') => fieldByName(embed, t('dialogue.approval.artist.fields.buffs', lang)).value.split('\n');
const percents = (line) => line.match(/`[\d. ]+%`/g);

test('a near-miss proposal renders as a near card: its title, a near hero, no List field, the 7-day footer and yellow', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, nearPayload(), { lang: 'vi' });
  const heroStarts = [0, 1].map((index) => t(`dialogue.approval.artist.near.hero.variants.${index}`, 'vi').split('{')[0]);

  assert.equal(embed.data.title, t('dialogue.approval.artist.near.title', 'vi', { name: 'Protectionavi' }));
  assert.ok(heroStarts.some((start) => embed.data.description.startsWith(start)), embed.data.description);
  assert.match(embed.data.description, /Serca Nightmare/);
  for (const lang of ['en', 'vi', 'jp']) {
    for (const index of [0, 1]) {
      const line = t(`dialogue.approval.artist.near.hero.variants.${index}`, lang, { raid: 'Horizon Lv3', name: 'Bard' });
      assert.doesNotMatch(line, /Whitelist|Watchlist/, `${lang}[${index}] should not repeat button list choices: ${line}`);
    }
  }
  assert.equal(fieldByName(embed, t('dialogue.approval.fields.list', 'vi')), undefined);
  assert.ok(embed.data.footer.text.endsWith(t('dialogue.approval.artist.near.footer', 'vi', { days: 7 })), embed.data.footer.text);
  assert.equal(embed.data.color, COLORS.warning);
});

test('the near card adds a 📏 threshold row under the gates, and a 🔀 row for a gate measured on the alt branch', () => {
  const lines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, nearPayload(), { lang: 'vi' }));
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith('`G1`'));
  assert.ok(lines[2].startsWith('`G2`'));
  assert.ok(lines[3].startsWith('📏'));
  assert.ok(lines[3].endsWith(t('dialogue.approval.artist.near.thresholdLabels.primary', 'vi')), lines[3]);
  assert.deepEqual(percents(lines[3]), ['`95.0%`', '`95.0%`', '`60.0%`']);

  const alt = nearPayload();
  alt.autoGates[1] = { ...alt.autoGates[1], branch: 'alt', thresholdsTenths: { brand: 900, buffAtk: 900, identity: 800, identityZ2: null } };
  const altLines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, alt, { lang: 'vi' }));
  assert.equal(altLines.length, 5);
  assert.ok(altLines[3].startsWith('📏'));
  assert.ok(altLines[3].endsWith('(yêu cầu chính)'), altLines[3]);
  assert.ok(altLines[4].startsWith('🔀'));
  assert.ok(altLines[4].endsWith('(nhánh phụ)'), altLines[4]);
  assert.deepEqual(percents(altLines[4]), ['`90.0%`', '`90.0%`', '`80.0%`']);

  const enAlt = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, alt, { lang: 'en' }), 'en');
  assert.ok(enAlt[3].endsWith('(primary threshold)'), enAlt[3]);
  assert.ok(enAlt[4].endsWith('(alt branch)'), enAlt[4]);

  const jpAlt = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, alt, { lang: 'jp' }), 'jp');
  assert.ok(jpAlt[3].endsWith('（基本基準）'), jpAlt[3]);
  assert.ok(jpAlt[4].endsWith('（サブ条件）'), jpAlt[4]);

  const passLines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' }));
  assert.equal(passLines.length, 3, 'a full-pass card keeps its table without a threshold row');
});

test('the near card puts the weighted shortfall in parentheses on the short gate row and omits the separate shortfall field', () => {
  const embed = buildListAddApprovalEmbed(OWNER_GUILD, nearPayload(), { lang: 'vi' });
  const lines = buffLines(embed);
  assert.ok(
    lines[1].endsWith(t('dialogue.approval.artist.near.gateShort', 'vi', { total: '0.21' })),
    `expected G1 line to end with parenthesized shortfall, got: ${lines[1]}`,
  );
  assert.ok(lines[2].endsWith('`66.0%`'), `expected passing G2 line to stay clean, got: ${lines[2]}`);
  assert.equal(embed.data.fields.find((f) => f.name.startsWith('📉')), undefined);

  const enLines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, nearPayload(), { lang: 'en' }), 'en');
  assert.ok(enLines[1].endsWith('(weighted short 0.21)'), enLines[1]);

  const jpLines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, nearPayload(), { lang: 'jp' }), 'jp');
  assert.ok(jpLines[1].endsWith('（加重不足 0.21）'), jpLines[1]);

  const passLines = buffLines(buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(), { lang: 'vi' }));
  assert.ok(!passLines[1].includes('(') && !passLines[2].includes('('));
});

test('once approved, a near card names the list the approver chose; skipped near cards and full-pass cards omit List', () => {
  const { embeds } = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } },
    payload: nearPayload({ type: 'watch' }),
    outcome: 'approved',
    approver: 'officer#0001',
    lang: 'vi',
  });
  const memberWatchCard = buildListAddApprovalEmbed(
    OWNER_GUILD,
    autoPayload({ source: '', autoGates: undefined, type: 'watch' }),
    { lang: 'vi' },
  );
  const listLabel = t('dialogue.approval.fields.list', 'vi');
  assert.equal(fieldByName(embeds[0], listLabel).value, fieldByName(memberWatchCard, listLabel).value);

  const { embeds: skippedEmbeds } = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } },
    payload: nearPayload(),
    outcome: 'rejected',
    approver: 'officer#0001',
    lang: 'vi',
  });
  assert.equal(fieldByName(skippedEmbeds[0], listLabel), undefined);

  const { embeds: passDecidedEmbeds } = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } },
    payload: autoPayload(),
    outcome: 'approved',
    approver: 'officer#0001',
    lang: 'vi',
  });
  assert.equal(fieldByName(passDecidedEmbeds[0], listLabel), undefined);
});

test('public auto-whitelist and near-miss cards append the VN calendar date after the gate links', () => {
  const dec14Utc = new Date('2026-12-14T10:00:00Z'); // 17:00 VN on 14/12
  const dec15VnUtc = new Date('2026-12-14T18:30:00Z'); // 01:30 VN on 15/12
  const sameDay = nearPayload({
    autoGates: [
      { ...nearPayload().autoGates[0], logsUrl: 'https://lostark.bible/logs/g2', clearedAt: dec14Utc },
      { ...nearPayload().autoGates[1], logsUrl: 'https://lostark.bible/logs/g1', clearedAt: dec14Utc },
    ],
  });

  const requesterOf = (embed, lang) => fieldByName(embed, t('dialogue.approval.fields.requestedBy', lang)).value;
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, sameDay, { lang: 'vi' }), 'vi'),
    'Artist · gửi qua từ log public: [G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2) (ngày 14/12)',
  );
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, sameDay, { lang: 'en' }), 'en'),
    'Artist · sent from public logs: [G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2) (Dec 14)',
  );
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, sameDay, { lang: 'jp' }), 'jp'),
    'Artist · 公開ログから送信（[G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2)）（12月14日）',
  );

  // Two gates cleared across midnight VN show both dates in gate order.
  const splitDays = autoPayload({
    autoGates: [
      { ...autoPayload().autoGates[0], logsUrl: 'https://lostark.bible/logs/g2', clearedAt: dec15VnUtc },
      { ...autoPayload().autoGates[1], logsUrl: 'https://lostark.bible/logs/g1', clearedAt: dec14Utc },
    ],
  });
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, splitDays, { lang: 'vi' }), 'vi'),
    'Artist · gửi qua từ log public: [G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2) (ngày 14/12, 15/12)',
  );
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, splitDays, { lang: 'en' }), 'en'),
    'Artist · sent from public logs: [G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2) (Dec 14, Dec 15)',
  );
  assert.equal(
    requesterOf(buildListAddApprovalEmbed(OWNER_GUILD, splitDays, { lang: 'jp' }), 'jp'),
    'Artist · 公開ログから送信（[G1](https://lostark.bible/logs/g1) · [G2](https://lostark.bible/logs/g2)）（12月14日、12月15日）',
  );
});

test('a card sent again says which one it is; the first card and a card without a count say nothing', () => {
  const lineOf = (overrides, lang) => buildListAddApprovalEmbed(OWNER_GUILD, autoPayload(overrides), { lang })
    .data.description.split('\n').find((line) => line.startsWith('-# 🔁'));

  assert.equal(lineOf({}, 'vi'), undefined);
  assert.equal(lineOf({ autoSendCount: 1 }, 'vi'), undefined);
  assert.equal(lineOf({ autoSendCount: 2 }, 'vi'), '-# 🔁 Lần gửi thứ 2, các thẻ trước chưa ai trả lời');
  assert.equal(lineOf({ autoSendCount: 4 }, 'en'), '-# 🔁 Card 4, nobody answered the earlier ones');
  assert.equal(lineOf({ autoSendCount: 3 }, 'jp'), '-# 🔁 3回目の送信、これまでのカードは未回答');
});

test('a replaced card keeps its embed and trades its buttons for one disabled note, in the approver language', () => {
  const labels = { vi: 'Đã có thẻ mới hơn', en: 'Newer card sent', jp: '新しいカードを送信済み' };
  for (const [lang, label] of Object.entries(labels)) {
    const message = buildSupersededApprovalMessage(lang);
    assert.deepEqual(Object.keys(message), ['components'], 'the embed is left as it was');
    const buttons = message.components.flatMap((row) => row.toJSON().components);
    assert.deepEqual(buttons.map((button) => [button.label, button.disabled]), [[label, true]]);
  }
});
