import test from 'node:test';
import assert from 'node:assert/strict';

import { SUPPORTED_LANGUAGES } from '../bot/locales/index.js';
import { buildDefaultBlacklistThresholds, buildDefaultSupportThresholds } from '../bot/models/WhitelistSupAutoConfig.js';
import { createButtonRoutes, createModalRoutes, findCustomIdRoute } from '../bot/app/interaction-router.js';
import {
  WHITELIST_SUP_AUTO_IDS,
  buildThresholdModal,
  buildWhitelistSupAutoPanel,
  createWhitelistSupAutoHandlers,
} from '../bot/handlers/setup/whitelistSupAuto.js';
import { COLORS } from '../bot/utils/ui.js';

const OFFICER = 'officer-1';
const AUDIT = { userId: OFFICER, userTag: 'Officer#0' };
const stamp = { updatedByUserId: '', updatedByTag: '', updatedAt: null };
const blackConfig = (overrides = {}) => ({ enabled: false, thresholds: buildDefaultBlacklistThresholds(), ...stamp, ...overrides });
const whiteConfig = (overrides = {}) => ({
  enabled: true, nearMissMarginTenths: 10, thresholds: buildDefaultSupportThresholds(),
  altBranch: { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 }, ...stamp, ...overrides,
});

const embedOf = (payload) => payload.embeds[0].toJSON();
const idsOf = (payload) => payload.components.map((row) => row.toJSON().components.map(({ custom_id }) => custom_id));

function harness({ canEdit = () => true } = {}) {
  const writes = [];
  const save = (name, result) => async (...args) => { writes.push([name, ...args]); return result; };
  const handlers = createWhitelistSupAutoHandlers({
    canEdit, getLang: async () => 'en', ownerGuildId: 'owner',
    getConfig: async () => whiteConfig(),
    getBlackConfig: async () => blackConfig(),
    setEnabled: save('white.enabled', whiteConfig()),
    setThresholds: save('white.thresholds', whiteConfig()),
    setAltEnabled: save('white.alt', whiteConfig()),
    resetThresholds: save('white.reset', whiteConfig()),
    setBlackEnabled: save('black.enabled', blackConfig({ enabled: true })),
    setBlackThresholds: save('black.thresholds', blackConfig()),
    resetBlackThresholds: save('black.reset', blackConfig()),
  });
  const run = async (handler, customId, inputs = {}) => {
    const calls = [];
    const record = (name) => async (payload) => { calls.push([name, payload]); };
    await handlers[handler]({
      customId, guildId: 'owner', user: { id: OFFICER, tag: 'Officer#0' }, fields: { getTextInputValue: (id) => inputs[id] ?? '' },
      editReply: record('editReply'), deferUpdate: record('deferUpdate'), reply: record('reply'), showModal: record('showModal'),
    });
    return calls;
  };
  return { writes, run };
}

test('the blacklist page has the class buttons, one switch, reset and refresh, each naming its list', () => {
  const panel = buildWhitelistSupAutoPanel(blackConfig(), 'vi', { list: 'black' });
  assert.deepEqual(idsOf(panel), [
    ['wlsupauto:open:white', 'wlsupauto:open:black'],
    ['wlsupauto:black:edit:Bard', 'wlsupauto:black:edit:Paladin', 'wlsupauto:black:edit:Artist', 'wlsupauto:black:edit:Valkyrie'],
    ['wlsupauto:black:toggle:on', 'wlsupauto:black:reset', 'wlsupauto:black:refresh'],
  ]);
  const embed = embedOf(panel);
  assert.equal(embed.title, '⛔ Tự đề xuất Blacklist Support');
  assert.equal(embed.color, COLORS.muted);
  assert.doesNotMatch(embed.description, /🔀/);
  assert.equal(embed.fields[0].value.split('\n').length, 5, 'a header and four classes, no alt row');
  assert.match(embed.fields[0].value, /`90%` · `90%` · `50%` · `50%`/);
  assert.equal(embedOf(buildWhitelistSupAutoPanel(blackConfig({ enabled: true }), 'vi', { list: 'black' })).color, COLORS.danger);
});

test('the open page is the highlighted one', () => {
  const styles = (list, config) => buildWhitelistSupAutoPanel(config, 'en', { list }).components[0].toJSON().components.map(({ style }) => style);
  assert.deepEqual(styles('white', whiteConfig()), [1, 2]);
  assert.deepEqual(styles('black', blackConfig()), [2, 1]);
});

test('the page buttons open the other list and write nothing', async () => {
  const { run, writes } = harness();
  const [ack, [, toBlack]] = await run('handleButton', 'wlsupauto:open:black');
  assert.equal(ack[0], 'deferUpdate');
  assert.match(embedOf(toBlack).title, /⛔/);
  const [, [, toWhite]] = await run('handleButton', 'wlsupauto:open:white');
  assert.match(embedOf(toWhite).title, /✅/);
  assert.deepEqual(writes, []);
});

test('a control saves to the list its id names and stays on that page', async () => {
  const { run, writes } = harness();
  for (const [id, title] of [['wlsupauto:black:toggle:on', /⛔/], ['wlsupauto:black:reset-confirm', /⛔/], ['wlsupauto:toggle:off', /✅/], ['wlsupauto:reset-confirm', /✅/]]) {
    const [, [, payload]] = await run('handleButton', id);
    assert.match(embedOf(payload).title, title, id);
  }
  assert.deepEqual(writes, [
    ['black.enabled', true, AUDIT], ['black.reset', AUDIT], ['white.enabled', false, AUDIT], ['white.reset', AUDIT],
  ]);
});

test('the reset question on the blacklist page names its own defaults and keeps to its page', async () => {
  const { run } = harness();
  const [, [, payload]] = await run('handleButton', 'wlsupauto:black:reset');
  assert.deepEqual(idsOf(payload), [['wlsupauto:black:reset-confirm', 'wlsupauto:black:reset-cancel']]);
  const question = embedOf(payload).fields.at(-1).value;
  assert.match(question, /Identity `50%`/);
  assert.doesNotMatch(question, /`80%`|\{/);
});

test('the form of a blacklist class carries its list in the id, its own title and values, and saves there', async () => {
  const { run, writes } = harness();
  const [[name, modal]] = await run('handleButton', 'wlsupauto:black:edit:Bard');
  assert.equal(name, 'showModal');
  const json = modal.toJSON();
  assert.equal(json.custom_id, 'wlsupauto-modal:black:Bard');
  assert.notEqual(json.title, buildThresholdModal('Bard', whiteConfig().thresholds.Bard, 'en').toJSON().title);
  assert.deepEqual(json.components.map(({ component }) => component.value), ['90', '90', '50', '50']);

  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  await run('handleModal', 'wlsupauto-modal:black:Artist', { [inputs.brand]: '80', [inputs.buffAtk]: '81', [inputs.identity]: '40' });
  assert.deepEqual(writes, [['black.thresholds', 'Artist', { brand: 80, buffAtk: 81, identity: 40 }, AUDIT]]);
});

test('ids the blacklist page does not have are ignored', async () => {
  const { run, writes } = harness();
  for (const id of ['wlsupauto:black:alt:on', 'wlsupauto:black:edit:alt', 'wlsupauto:open:watch', 'wlsupauto:grey:toggle:on', 'wlsupauto:black:']) {
    assert.deepEqual(await run('handleButton', id), [], id);
  }
  assert.deepEqual(await run('handleModal', 'wlsupauto-modal:black:alt'), []);
  assert.deepEqual(writes, []);
});

test('the blacklist controls check the officer again and reach the panel handlers', async () => {
  const { run, writes } = harness({ canEdit: () => false });
  const calls = await run('handleButton', 'wlsupauto:black:toggle:on');
  assert.deepEqual(calls.map(([name]) => name), ['reply']);
  assert.deepEqual(writes, []);
  assert.ok(findCustomIdRoute(createButtonRoutes(), 'wlsupauto:black:toggle:on'));
  assert.ok(findCustomIdRoute(createModalRoutes(), 'wlsupauto-modal:black:Bard'));
});

test('every language fills the blacklist page without a raw key, an open variable or a dash', () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    for (const confirmReset of [false, true]) {
      const text = JSON.stringify(embedOf(buildWhitelistSupAutoPanel(blackConfig(), code, { list: 'black', confirmReset })));
      assert.doesNotMatch(text, /dialogue\.|\{\w+\}|[\u2013\u2014]/, code);
    }
  }
});
