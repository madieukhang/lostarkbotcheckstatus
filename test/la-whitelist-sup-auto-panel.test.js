import test from 'node:test';
import assert from 'node:assert/strict';

import { SUPPORTED_LANGUAGES } from '../bot/locales/index.js';
import { buildCommands, buildOwnerCommands } from '../bot/commands/index.js';
import { t } from '../bot/services/i18n/index.js';
import { CLASS_EMOJI_MAP } from '../bot/models/Class.js';
import { SUPPORT_ICON_EMOJI_MAP } from '../bot/models/SupportIcon.js';
import {
  createButtonRoutes,
  createModalRoutes,
  findCustomIdRoute,
} from '../bot/app/interaction-router.js';
import {
  WHITELIST_SUP_AUTO_IDS,
  buildThresholdModal,
  buildWhitelistSupAutoPanel,
  createWhitelistSupAutoHandlers,
  parseThresholdInputs,
} from '../bot/handlers/setup/whitelistSupAuto.js';

const OWNER_GUILD = 'guild-owner';
const OFFICER = 'user-officer';
const DEFAULT_ROW = { brand: 90, buffAtk: 90, identity: 60 };

function makeConfig(overrides = {}) {
  return {
    enabled: false,
    thresholds: {
      Bard: { ...DEFAULT_ROW },
      Paladin: { ...DEFAULT_ROW },
      Artist: { ...DEFAULT_ROW },
      Valkyrie: { ...DEFAULT_ROW },
    },
    updatedByUserId: '',
    updatedByTag: '',
    updatedAt: null,
    ...overrides,
  };
}

// A store double that keeps one config in memory and records every write.
function makeStore(initial = makeConfig()) {
  const state = { config: initial, writes: [] };
  return {
    state,
    getConfig: async () => state.config,
    setEnabled: async (enabled, audit) => {
      state.writes.push(['enabled', enabled, audit]);
      state.config = { ...state.config, enabled };
      return state.config;
    },
    setThresholds: async (className, thresholds, audit) => {
      state.writes.push(['thresholds', className, thresholds, audit]);
      state.config = { ...state.config, thresholds: { ...state.config.thresholds, [className]: thresholds } };
      return state.config;
    },
    resetThresholds: async (audit) => {
      state.writes.push(['reset', audit]);
      state.config = makeConfig({ enabled: state.config.enabled });
      return state.config;
    },
  };
}

function makeHandlers(store, { canEdit = (userId) => userId === OFFICER } = {}) {
  return createWhitelistSupAutoHandlers({
    ...store,
    canEdit,
    getLang: async () => 'en',
    ownerGuildId: OWNER_GUILD,
  });
}

// An interaction double that records which acknowledgement each handler used.
function makeInteraction({ customId = '', userId = OFFICER, guildId = OWNER_GUILD, inputs = {} } = {}) {
  const calls = [];
  const record = (name) => async (payload) => { calls.push([name, payload]); };
  return {
    calls,
    customId,
    guildId,
    user: { id: userId, tag: `${userId}#0` },
    fields: { getTextInputValue: (id) => inputs[id] ?? '' },
    deferReply: record('deferReply'),
    editReply: record('editReply'),
    reply: record('reply'),
    update: record('update'),
    deferUpdate: record('deferUpdate'),
    showModal: record('showModal'),
  };
}

const embedOf = (payload) => payload.embeds[0].toJSON();
const rowsOf = (payload) => payload.components.map((row) => row.toJSON().components);
const idsOf = (payload) => rowsOf(payload).map((row) => row.map(({ custom_id }) => custom_id));
const thresholdLines = (payload) => embedOf(payload).fields[0].value.split('\n');
const lastCall = (interaction) => interaction.calls.at(-1);
const modalInputs = (modal) => modal.toJSON().components.map(({ component }) => component);

test('/la-whitelist-sup-auto is registered and listed in help only for the owner server', () => {
  assert.equal(buildCommands().some(({ name }) => name === 'la-whitelist-sup-auto'), false);
  assert.equal(buildOwnerCommands().some(({ name }) => name === 'la-whitelist-sup-auto'), true);

  for (const { code } of SUPPORTED_LANGUAGES) {
    const publicLines = t('help.overview.groups', code).flatMap(({ lines }) => lines);
    const ownerLines = t('help.overview.ownerGroup', code).lines;
    assert.equal(publicLines.some((line) => line.includes('/la-whitelist-sup-auto')), false, `${code} public help`);
    assert.equal(ownerLines.some((line) => line.includes('/la-whitelist-sup-auto')), true, `${code} owner help`);
  }
});

test('the panel lists each support class with its three thresholds and marks only edited rows', () => {
  const config = makeConfig();
  config.thresholds.Paladin = { brand: 92, buffAtk: 88, identity: 80 };
  const payload = buildWhitelistSupAutoPanel(config, 'en');
  const lines = thresholdLines(payload);
  const edited = t('dialogue.whitelistSupAuto.panel.edited', 'en');

  assert.equal(lines.length, 4);
  assert.deepEqual(lines.map((line) => line.match(/\*\*(\w+)\*\*/)[1]), ['Bard', 'Paladin', 'Artist', 'Valkyrie']);
  assert.deepEqual(lines[0].match(/\d+(?=%`)/g), ['90', '90', '60']);
  assert.deepEqual(lines[1].match(/\d+(?=%`)/g), ['92', '88', '80']);
  assert.deepEqual(lines.map((line) => line.includes(edited)), [false, true, false, false]);
});

test('the panel offers one edit button per class, a switch naming its target state, and a reset', () => {
  const off = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  const on = buildWhitelistSupAutoPanel(makeConfig({ enabled: true }), 'en');

  assert.deepEqual(idsOf(off), [
    ['wlsupauto:edit:Bard', 'wlsupauto:edit:Paladin', 'wlsupauto:edit:Artist', 'wlsupauto:edit:Valkyrie'],
    ['wlsupauto:toggle:on', 'wlsupauto:reset'],
  ]);
  assert.equal(idsOf(on)[1][0], 'wlsupauto:toggle:off');
  assert.ok(embedOf(off).description.includes(t('dialogue.whitelistSupAuto.panel.off', 'en')));
  assert.ok(embedOf(on).description.includes(t('dialogue.whitelistSupAuto.panel.on', 'en')));
  assert.notEqual(embedOf(off).color, embedOf(on).color);
});

test('the reset step swaps the buttons for a confirm and a cancel', () => {
  const payload = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
  assert.deepEqual(idsOf(payload), [['wlsupauto:reset-confirm', 'wlsupauto:reset-cancel']]);
  assert.ok(embedOf(payload).fields.some(({ name }) => name.includes(t('dialogue.whitelistSupAuto.reset.title', 'en'))));
});

test('threshold inputs accept only whole numbers from 0 to 100', () => {
  assert.deepEqual(parseThresholdInputs({ brand: '90', buffAtk: ' 100 ', identity: '0' }), {
    thresholds: { brand: 90, buffAtk: 100, identity: 0 },
    invalid: [],
  });
  assert.deepEqual(parseThresholdInputs({ brand: '89.6', buffAtk: '101', identity: '' }).invalid, ['brand', 'buffAtk', 'identity']);
  assert.deepEqual(parseThresholdInputs({ brand: '9o', buffAtk: '-5', identity: '60' }).invalid, ['brand', 'buffAtk']);
});

test('the edit form opens for one class with its current values filled in', () => {
  const modal = buildThresholdModal('Paladin', { brand: 92, buffAtk: 88, identity: 80 }, 'en');
  assert.equal(modal.toJSON().custom_id, 'wlsupauto-modal:Paladin');
  assert.deepEqual(
    modalInputs(modal).map(({ custom_id, value }) => [custom_id, value]),
    [
      [WHITELIST_SUP_AUTO_IDS.inputs.brand, '92'],
      [WHITELIST_SUP_AUTO_IDS.inputs.buffAtk, '88'],
      [WHITELIST_SUP_AUTO_IDS.inputs.identity, '80'],
    ],
  );
});

test('the command shows the panel to an officer in the owner server and turns everyone else away', async () => {
  const store = makeStore();
  const handlers = makeHandlers(store);

  const officer = makeInteraction();
  await handlers.handleCommand(officer);
  assert.equal(officer.calls[0][0], 'deferReply');
  assert.deepEqual(idsOf(lastCall(officer)[1])[1], ['wlsupauto:toggle:on', 'wlsupauto:reset']);

  for (const stranger of [makeInteraction({ userId: 'user-member' }), makeInteraction({ guildId: 'guild-other' })]) {
    await handlers.handleCommand(stranger);
    const [name, payload] = lastCall(stranger);
    assert.equal(name, 'editReply');
    assert.equal(payload.components, undefined);
    assert.ok(embedOf(payload).title.includes('🔒'));
  }
});

test('the switch saves the state its button names and redraws the panel', async () => {
  const store = makeStore();
  const interaction = makeInteraction({ customId: 'wlsupauto:toggle:on' });
  await makeHandlers(store).handleButton(interaction);

  assert.deepEqual(store.state.writes, [['enabled', true, { userId: OFFICER, userTag: `${OFFICER}#0` }]]);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  assert.equal(idsOf(lastCall(interaction)[1])[1][0], 'wlsupauto:toggle:off');
});

test('a class button opens the form without writing', async () => {
  const config = makeConfig();
  config.thresholds.Artist = { brand: 95, buffAtk: 91, identity: 70 };
  const store = makeStore(config);
  const interaction = makeInteraction({ customId: 'wlsupauto:edit:Artist' });
  await makeHandlers(store).handleButton(interaction);

  const [name, modal] = lastCall(interaction);
  assert.equal(name, 'showModal');
  assert.equal(modal.toJSON().custom_id, 'wlsupauto-modal:Artist');
  assert.deepEqual(modalInputs(modal).map(({ value }) => value), ['95', '91', '70']);
  assert.deepEqual(store.state.writes, []);
});

test('a valid form saves the three thresholds of its class and redraws the panel', async () => {
  const store = makeStore();
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const interaction = makeInteraction({
    customId: 'wlsupauto-modal:Paladin',
    inputs: { [inputs.brand]: '92', [inputs.buffAtk]: '88', [inputs.identity]: '80' },
  });
  await makeHandlers(store).handleModal(interaction);

  assert.deepEqual(store.state.writes, [
    ['thresholds', 'Paladin', { brand: 92, buffAtk: 88, identity: 80 }, { userId: OFFICER, userTag: `${OFFICER}#0` }],
  ]);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  assert.deepEqual(thresholdLines(lastCall(interaction)[1])[1].match(/\d+(?=%`)/g), ['92', '88', '80']);
});

test('a form with a value that is not a whole number from 0 to 100 saves nothing and names the field', async () => {
  const store = makeStore();
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const interaction = makeInteraction({
    customId: 'wlsupauto-modal:Bard',
    inputs: { [inputs.brand]: '89.6', [inputs.buffAtk]: '90', [inputs.identity]: '60' },
  });
  await makeHandlers(store).handleModal(interaction);

  const [name, payload] = lastCall(interaction);
  assert.deepEqual(store.state.writes, []);
  assert.equal(name, 'reply');
  assert.ok(embedOf(payload).description.includes(t('dialogue.whitelistSupAuto.fields.brand', 'en')));
  assert.equal(embedOf(payload).description.includes(t('dialogue.whitelistSupAuto.fields.identity', 'en')), false);
});

test('reset asks first, restores the defaults on confirm, and keeps them on cancel', async () => {
  const config = makeConfig({ enabled: true });
  config.thresholds.Bard = { brand: 99, buffAtk: 99, identity: 99 };
  const store = makeStore(config);
  const handlers = makeHandlers(store);

  const ask = makeInteraction({ customId: 'wlsupauto:reset' });
  await handlers.handleButton(ask);
  assert.deepEqual(idsOf(lastCall(ask)[1]), [['wlsupauto:reset-confirm', 'wlsupauto:reset-cancel']]);
  assert.deepEqual(store.state.writes, []);

  const cancel = makeInteraction({ customId: 'wlsupauto:reset-cancel' });
  await handlers.handleButton(cancel);
  assert.equal(idsOf(lastCall(cancel)[1]).length, 2);
  assert.deepEqual(store.state.writes, []);

  const confirm = makeInteraction({ customId: 'wlsupauto:reset-confirm' });
  await handlers.handleButton(confirm);
  assert.deepEqual(store.state.writes, [['reset', { userId: OFFICER, userTag: `${OFFICER}#0` }]]);
  assert.deepEqual(thresholdLines(lastCall(confirm)[1])[0].match(/\d+(?=%`)/g), ['90', '90', '60']);
  assert.equal(idsOf(lastCall(confirm)[1])[1][0], 'wlsupauto:toggle:off');
});

test('a click or a form from someone who is no longer an approver writes nothing', async () => {
  const store = makeStore();
  const handlers = makeHandlers(store, { canEdit: () => false });
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const click = makeInteraction({ customId: 'wlsupauto:toggle:on' });
  const form = makeInteraction({
    customId: 'wlsupauto-modal:Bard',
    inputs: { [inputs.brand]: '1', [inputs.buffAtk]: '1', [inputs.identity]: '1' },
  });
  await handlers.handleButton(click);
  await handlers.handleModal(form);

  assert.deepEqual(store.state.writes, []);
  for (const interaction of [click, form]) {
    assert.deepEqual(interaction.calls.map(([name]) => name), ['reply']);
    assert.ok(embedOf(lastCall(interaction)[1]).title.includes('🔒'));
  }
});

test('the router sends the panel buttons and the form to the panel handlers', () => {
  const listHandlers = {};
  assert.ok(findCustomIdRoute(createButtonRoutes(listHandlers), 'wlsupauto:toggle:on'));
  assert.ok(findCustomIdRoute(createButtonRoutes(listHandlers), 'wlsupauto:edit:Bard'));
  assert.ok(findCustomIdRoute(createModalRoutes(listHandlers), 'wlsupauto-modal:Bard'));
  assert.equal(findCustomIdRoute(createModalRoutes(listHandlers), 'wlsupauto:toggle:on'), undefined);
});

test('a button or form id outside the panel\'s own writes nothing and answers nothing', async () => {
  const store = makeStore();
  const handlers = makeHandlers(store);
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const clicks = ['wlsupauto:edit:Berserker', 'wlsupauto:toggle:maybe', 'wlsupauto:constructor']
    .map((customId) => makeInteraction({ customId }));
  const form = makeInteraction({
    customId: 'wlsupauto-modal:Berserker',
    inputs: { [inputs.brand]: '1', [inputs.buffAtk]: '1', [inputs.identity]: '1' },
  });
  for (const click of clicks) await handlers.handleButton(click);
  await handlers.handleModal(form);

  assert.deepEqual(store.state.writes, []);
  for (const interaction of [...clicks, form]) assert.deepEqual(interaction.calls, []);
});

test('the notes name the buff order and the support build of each class in every language', () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    const notes = embedOf(buildWhitelistSupAutoPanel(makeConfig(), code)).fields[1].value;
    assert.ok(notes.includes('Brand · Atk · Identity'), `${code} names the order of a row`);
    for (const build of ['Desperate Salvation', 'Blessed Aura', 'Full Bloom', 'Liberator']) {
      assert.ok(notes.includes(build), `${code} names ${build}`);
    }
  }
});

test('a threshold row shows each buff as an icon and a percentage, and the reset note names the buffs', () => {
  for (const line of thresholdLines(buildWhitelistSupAutoPanel(makeConfig(), 'en'))) {
    assert.equal(/Brand|Atk|Identity/.test(line), false);
  }
  const reset = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
  assert.ok(embedOf(reset).fields.at(-1).value.includes('Brand `90%` · Atk `90%` · Identity `60%`'));
});

test('controls and field titles carry an icon, and each buff falls back to a plain icon', () => {
  const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  for (const line of thresholdLines(panel)) {
    assert.deepEqual(['🎯', '⚔️', '✨'].map((icon) => line.includes(icon)), [true, true, true]);
  }
  for (const { name } of embedOf(panel).fields) assert.match(name, /^\p{Extended_Pictographic}/u);

  const controls = [
    ...rowsOf(panel)[1],
    ...rowsOf(buildWhitelistSupAutoPanel(makeConfig({ enabled: true }), 'en'))[1].slice(0, 1),
    ...rowsOf(buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true }))[0],
  ];
  assert.equal(controls.length, 5);
  for (const control of controls) assert.ok(control.emoji?.name, `${control.custom_id} has an icon`);
});

test('a threshold row names its class by icon alone once the class icon is uploaded', () => {
  const previous = CLASS_EMOJI_MAP.Bard;
  CLASS_EMOJI_MAP.Bard = '<:bard:9>';
  try {
    const [bard, paladin] = thresholdLines(buildWhitelistSupAutoPanel(makeConfig(), 'en'));
    assert.ok(bard.startsWith('<:bard:9> · '));
    assert.equal(bard.includes('Bard'), false);
    assert.ok(paladin.startsWith('**Paladin** · '), 'a class without an uploaded icon keeps its name');
  } finally {
    CLASS_EMOJI_MAP.Bard = previous;
    if (previous === undefined) delete CLASS_EMOJI_MAP.Bard;
  }
});

test('uploaded game icons replace the fallbacks class by class, and Valkyrie borrows the Paladin buff icons', () => {
  const uploaded = {
    brand_bard: '<:brand_bard:1>',
    brand_paladin: '<:brand_paladin:2>',
    build_paladin: '<:build_paladin:6>',
    atk_bard: '<:atk_bard:3>',
    identity_paladin: '<:identity_paladin:4>',
    build_bard: '<:build_bard:5>',
  };
  Object.assign(SUPPORT_ICON_EMOJI_MAP, uploaded);
  try {
    const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
    const [bard, paladin, artist, valkyrie] = thresholdLines(panel);
    assert.ok(bard.includes(uploaded.brand_bard) && bard.includes(uploaded.atk_bard));
    assert.equal(bard.includes('🎯') || bard.includes('⚔️'), false);
    assert.ok(bard.includes('✨'), 'Identity keeps its fallback while its icon is not uploaded');
    assert.ok(paladin.includes(uploaded.brand_paladin) && paladin.includes(uploaded.identity_paladin));
    assert.ok(paladin.includes('⚔️'), 'the Bard Atk icon does not stand in for Paladin');
    assert.ok(valkyrie.includes(uploaded.brand_paladin) && valkyrie.includes(uploaded.identity_paladin), 'Valkyrie borrows the Paladin buff icons');
    assert.ok(valkyrie.includes('⚔️'), 'a buff the lender has no icon for keeps the fallback');
    assert.ok(artist.includes('🎯'), 'a class without an uploaded brand icon keeps the fallback');
    const notes = embedOf(panel).fields[1].value;
    assert.ok(notes.includes(`${uploaded.build_bard} Desperate Salvation`));
    assert.ok(notes.includes(`${uploaded.build_paladin} Blessed Aura`));
    assert.equal(notes.includes(`${uploaded.build_paladin} Liberator`), false, 'a build icon is never borrowed');

    const reset = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
    assert.equal(embedOf(reset).fields.at(-1).value.includes('<:'), false, 'the class-neutral reset note carries no class icon');
  } finally {
    for (const key of Object.keys(uploaded)) delete SUPPORT_ICON_EMOJI_MAP[key];
  }
});

test('threshold values share one width, so the rows line up as a table', () => {
  const config = makeConfig();
  config.thresholds.Bard = { brand: 100, buffAtk: 90, identity: 5 };
  const spans = thresholdLines(buildWhitelistSupAutoPanel(config, 'en')).flatMap((line) => line.match(/`[^`]+`/g));
  assert.equal(spans.length, 12);
  assert.deepEqual([...new Set(spans.map((span) => span.length))], ['`100%`'.length]);
  assert.ok(spans.includes('`100%`'));
});
