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
const DEFAULT_ALT = { enabled: true, brand: 90, buffAtk: 90, identity: 80, identityZ2: 80 };

function makeConfig(overrides = {}) {
  return {
    enabled: false,
    nearMissMarginTenths: 10,
    thresholds: {
      Bard: { ...DEFAULT_ROW, identityZ2: 60 },
      Paladin: { ...DEFAULT_ROW },
      Artist: { ...DEFAULT_ROW },
      Valkyrie: { ...DEFAULT_ROW },
    },
    altBranch: { ...DEFAULT_ALT },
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
    setNearMissMargin: async (marginTenths, audit) => {
      state.writes.push(['nearMissMargin', marginTenths, audit]);
      state.config = { ...state.config, nearMissMarginTenths: marginTenths };
      return state.config;
    },
    setThresholds: async (className, thresholds, audit) => {
      state.writes.push(['thresholds', className, thresholds, audit]);
      state.config = { ...state.config, thresholds: { ...state.config.thresholds, [className]: thresholds } };
      return state.config;
    },
    setAltEnabled: async (enabled, audit) => {
      state.writes.push(['altEnabled', enabled, audit]);
      state.config = { ...state.config, altBranch: { ...state.config.altBranch, enabled } };
      return state.config;
    },
    setAltThresholds: async (thresholds, audit) => {
      state.writes.push(['altThresholds', thresholds, audit]);
      state.config = { ...state.config, altBranch: { ...state.config.altBranch, ...thresholds } };
      return state.config;
    },
    resetThresholds: async (audit) => {
      state.writes.push(['reset', audit]);
      state.config = makeConfig({
        enabled: state.config.enabled,
        altBranch: { ...DEFAULT_ALT, enabled: state.config.altBranch.enabled },
      });
      return state.config;
    },
  };
}

function makeHandlers(store, { canEdit = (userId) => userId === OFFICER, getLang = async () => 'en' } = {}) {
  return createWhitelistSupAutoHandlers({
    ...store,
    canEdit,
    getLang,
    ownerGuildId: OWNER_GUILD,
  });
}

// An interaction double that records which acknowledgement each handler used.
function makeInteraction({ customId = '', userId = OFFICER, guildId = OWNER_GUILD, inputs = {}, values = [] } = {}) {
  const calls = [];
  const record = (name) => async (payload) => { calls.push([name, payload]); };
  return {
    calls,
    customId,
    values,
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
const tableLines = (payload) => embedOf(payload).fields[0].value.split('\n');
const headerLine = (payload) => tableLines(payload)[0];
const thresholdLines = (payload) => tableLines(payload).slice(1, 5);
const altLine = (payload) => tableLines(payload)[5];
const lastCall = (interaction) => interaction.calls.at(-1);
const modalInputs = (modal) => modal.toJSON().components.map(({ component }) => component);

test('/la-autolist is registered and listed in help only for the owner server', () => {
  assert.equal(buildCommands().some(({ name }) => name === 'la-autolist'), false);
  assert.equal(buildOwnerCommands().some(({ name }) => name === 'la-autolist'), true);

  for (const { code } of SUPPORTED_LANGUAGES) {
    const publicLines = t('help.overview.groups', code).flatMap(({ lines }) => lines);
    const ownerLines = t('help.overview.ownerGroup', code).lines;
    assert.equal(publicLines.some((line) => line.includes('/la-autolist')), false, `${code} public help`);
    assert.equal(ownerLines.some((line) => line.includes('/la-autolist')), true, `${code} owner help`);
  }
});

test('the panel lists each support class with its thresholds, and a row ends at its last value', () => {
  const config = makeConfig();
  config.thresholds.Paladin = { brand: 92, buffAtk: 88, identity: 80 };
  const payload = buildWhitelistSupAutoPanel(config, 'en');
  const lines = thresholdLines(payload);

  assert.equal(lines.length, 4);
  assert.deepEqual(lines.map((line) => line.match(/\*\*(\w+)\*\*/)[1]), ['Bard', 'Paladin', 'Artist', 'Valkyrie']);
  assert.deepEqual(lines[0].match(/\d+(?=%`)/g), ['90', '90', '60', '60']);
  assert.deepEqual(lines[1].match(/\d+(?=%`)/g), ['92', '88', '80']);
  for (const line of lines) assert.ok(line.endsWith('%`'), `an edited row carries no marker: ${line}`);
});

test('the panel offers one edit button per class, a switch naming its target state, a reset and a refresh', () => {
  const off = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  const on = buildWhitelistSupAutoPanel(makeConfig({ enabled: true }), 'en');

  assert.deepEqual(idsOf(off), [
    ['wlsupauto:open:white', 'wlsupauto:open:black'],
    ['wlsupauto:edit:Bard', 'wlsupauto:edit:Paladin', 'wlsupauto:edit:Artist', 'wlsupauto:edit:Valkyrie', 'wlsupauto:edit:alt'],
    ['wlsupauto:toggle:on', 'wlsupauto:alt:off', 'wlsupauto:reset', 'wlsupauto:refresh'],
    ['wlsupauto-select:margin'],
  ]);
  assert.equal(idsOf(on)[2][0], 'wlsupauto:toggle:off');
  assert.equal(idsOf(on)[2][1], 'wlsupauto:alt:off');
  assert.ok(embedOf(off).description.includes(t('dialogue.whitelistSupAuto.panel.off', 'en')));
  assert.ok(embedOf(on).description.includes(t('dialogue.whitelistSupAuto.panel.on', 'en')));
  assert.notEqual(embedOf(off).color, embedOf(on).color);
});

test('the two switches share the first line: the feature and 🔀, each with its state and no label', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const word = (on) => t(`dialogue.whitelistSupAuto.panel.${on ? 'on' : 'off'}`, lang);
    for (const [enabled, altEnabled] of [[false, true], [true, false]]) {
      const config = makeConfig({ enabled, altBranch: { ...DEFAULT_ALT, enabled: altEnabled } });
      const firstLine = embedOf(buildWhitelistSupAutoPanel(config, lang)).description.split('\n')[0];
      assert.equal(
        firstLine,
        `${enabled ? '🟢' : '⚪'} **${word(enabled)}** · 🔀 **${word(altEnabled)}**`,
      );
    }
  }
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
  assert.deepEqual(idsOf(lastCall(officer)[1])[2], ['wlsupauto:toggle:on', 'wlsupauto:alt:off', 'wlsupauto:reset', 'wlsupauto:refresh']);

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
  assert.equal(idsOf(lastCall(interaction)[1])[2][0], 'wlsupauto:toggle:off');
});

test('the refresh button redraws the panel from the shared config and writes nothing', async () => {
  const store = makeStore();
  const handlers = makeHandlers(store);
  store.state.config = makeConfig({ enabled: true });
  store.state.config.thresholds.Artist = { brand: 97, buffAtk: 91, identity: 70 };

  const interaction = makeInteraction({ customId: 'wlsupauto:refresh' });
  await handlers.handleButton(interaction);

  assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'editReply'], 'acknowledged before the config read');
  const [, payload] = lastCall(interaction);
  assert.deepEqual(thresholdLines(payload)[2].match(/\d+(?=%`)/g), ['97', '91', '70'], 'another officer\'s change shows up');
  assert.equal(idsOf(payload)[2][0], 'wlsupauto:toggle:off');
  assert.deepEqual(store.state.writes, []);
});

test('every control that redraws the panel acknowledges the click before it reads the language', async () => {
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const controls = [
    ...['toggle:on', 'alt:on', 'reset', 'reset-confirm', 'reset-cancel', 'refresh'].map((id) => ['handleButton', { customId: `wlsupauto:${id}` }]),
    ['handleModal', {
      customId: 'wlsupauto-modal:Artist',
      inputs: { [inputs.brand]: '95', [inputs.buffAtk]: '91', [inputs.identity]: '70' },
    }],
    ['handleSelect', { customId: MARGIN_SELECT, values: ['10'] }],
  ];
  for (const [handler, options] of controls) {
    const interaction = makeInteraction(options);
    const handlers = makeHandlers(makeStore(), {
      getLang: async () => { interaction.calls.push(['getLang']); return 'en'; },
    });
    await handlers[handler](interaction);
    assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'getLang', 'editReply'], options.customId);
  }
});

test('the edit form reads the language and the saved thresholds together', { timeout: 2_000 }, async () => {
  const store = makeStore();
  let configStarted;
  const started = new Promise((resolve) => { configStarted = resolve; });
  const { getConfig } = store;
  // The language arrives only once the config read is under way.
  const handlers = makeHandlers(
    { ...store, getConfig: () => { configStarted(); return getConfig(); } },
    { getLang: async () => { await started; return 'en'; } },
  );
  const interaction = makeInteraction({ customId: 'wlsupauto:edit:Artist' });
  await handlers.handleButton(interaction);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['showModal']);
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
    inputs: { [inputs.brand]: '89.6', [inputs.buffAtk]: '90', [inputs.identity]: '60', [inputs.identityZ2]: '60' },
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
  config.thresholds.Bard = { brand: 99, buffAtk: 99, identity: 99, identityZ2: 99 };
  const store = makeStore(config);
  const handlers = makeHandlers(store);

  const ask = makeInteraction({ customId: 'wlsupauto:reset' });
  await handlers.handleButton(ask);
  assert.deepEqual(ask.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  assert.deepEqual(idsOf(lastCall(ask)[1]), [['wlsupauto:reset-confirm', 'wlsupauto:reset-cancel']]);
  assert.deepEqual(store.state.writes, []);

  const cancel = makeInteraction({ customId: 'wlsupauto:reset-cancel' });
  await handlers.handleButton(cancel);
  assert.deepEqual(cancel.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  assert.equal(idsOf(lastCall(cancel)[1]).length, 4, 'pages, class buttons, switches and the near-miss level');
  assert.deepEqual(store.state.writes, []);

  const confirm = makeInteraction({ customId: 'wlsupauto:reset-confirm' });
  await handlers.handleButton(confirm);
  assert.deepEqual(store.state.writes, [['reset', { userId: OFFICER, userTag: `${OFFICER}#0` }]]);
  assert.deepEqual(thresholdLines(lastCall(confirm)[1])[0].match(/\d+(?=%`)/g), ['90', '90', '60', '60']);
  assert.equal(idsOf(lastCall(confirm)[1])[2][0], 'wlsupauto:toggle:off');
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
  assert.ok(findCustomIdRoute(createButtonRoutes(listHandlers), 'wlsupauto:alt:on'));
  assert.ok(findCustomIdRoute(createModalRoutes(listHandlers), 'wlsupauto-modal:alt'));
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

test('the threshold table has a header of the buff columns and rows of percentages only', () => {
  const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  const header = headerLine(panel);
  const positions = ['🎯', '⚔️', '✨'].map((icon) => header.indexOf(icon));
  assert.ok(positions[0] > -1 && positions[0] < positions[1] && positions[1] < positions[2], 'Brand, Atk, Identity in order');

  const rows = thresholdLines(panel);
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(/Brand|Atk|Identity|🎯|⚔️|✨|<:/u.test(row), false, 'a row carries no buff name or shared icon');
  }
  const cellCounts = rows.map((row) => row.split(' · ').length);
  const headerCells = header.split(' · ').length;
  assert.deepEqual(cellCounts, [headerCells, headerCells - 1, headerCells - 1, headerCells - 1], 'only Bard fills the Z2 column');

  const reset = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
  assert.ok(embedOf(reset).fields.at(-1).value.includes('Brand `90%` · Atk `90%` · Identity `60%`'));
});

test('controls and field titles carry an icon', () => {
  const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  for (const { name } of embedOf(panel).fields) assert.match(name, /^\p{Extended_Pictographic}/u);

  const switched = makeConfig({ enabled: true, altBranch: { ...DEFAULT_ALT, enabled: false } });
  const controls = [
    ...rowsOf(panel)[2],
    rowsOf(panel)[1].at(-1),
    ...rowsOf(buildWhitelistSupAutoPanel(switched, 'en'))[2].slice(0, 2),
    ...rowsOf(buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true }))[0],
  ];
  assert.equal(controls.length, 9);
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

test('uploaded game icons replace the fallbacks: shared buff icons in the header, a build icon per class', () => {
  const uploaded = {
    brand: '<:brand:1>',
    atk: '<:atk:2>',
    build_bard: '<:build_bard:3>',
    build_valkyrie: '<:build_valkyrie:4>',
  };
  Object.assign(SUPPORT_ICON_EMOJI_MAP, uploaded);
  try {
    const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
    const header = headerLine(panel);
    assert.ok(header.includes(uploaded.brand) && header.includes(uploaded.atk));
    assert.equal(header.includes('🎯') || header.includes('⚔️'), false);
    assert.ok(header.includes('✨'), 'Identity keeps its fallback while its icon is not uploaded');
    for (const row of thresholdLines(panel)) assert.equal(row.includes('<:'), false, 'rows carry no buff icon');

    const notes = embedOf(panel).fields[1].value;
    assert.ok(notes.includes(`${uploaded.build_bard} Desperate Salvation`));
    assert.ok(notes.includes(`${uploaded.build_valkyrie} Liberator`));
    assert.equal(notes.includes(`${uploaded.build_bard} Blessed Aura`), false, 'a build icon belongs to its own class');

    const reset = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
    assert.equal(embedOf(reset).fields.at(-1).value.includes('<:'), false, 'the reset note carries no icon');
  } finally {
    for (const key of Object.keys(uploaded)) delete SUPPORT_ICON_EMOJI_MAP[key];
  }
});

test('a column pads its values only when one of them is wider, so the default table has no gaps', () => {
  const cellsOf = (payload) => thresholdLines(payload).map((line) => line.match(/`[^`]+`/g));
  for (const cells of cellsOf(buildWhitelistSupAutoPanel(makeConfig(), 'en'))) {
    assert.deepEqual(cells.slice(0, 3), ['`90%`', '`90%`', '`60%`']);
  }

  const config = makeConfig();
  config.thresholds.Bard = { brand: 100, buffAtk: 90, identity: 5, identityZ2: 60 };
  const [bard, paladin] = cellsOf(buildWhitelistSupAutoPanel(config, 'en'));
  assert.deepEqual(bard, ['`100%`', '`90%`', '`\u00a05%`', '`60%`']);
  assert.deepEqual(paladin, ['`\u00a090%`', '`90%`', '`60%`'], 'only the brand column widens');
});

test('a header icon is padded in step with the width of its column', () => {
  const padOf = (payload, index) => headerLine(payload).split(' · ')[index].match(/^\u2005*/)[0].length;
  const base = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  const config = makeConfig();
  config.thresholds.Bard = { brand: 100, buffAtk: 90, identity: 60, identityZ2: 60 };
  const wide = buildWhitelistSupAutoPanel(config, 'en');
  assert.equal(padOf(wide, 1), padOf(base, 1) + 1, 'a wider brand column pads its icon more');
  assert.equal(padOf(wide, 2), padOf(base, 2), 'the other columns keep their pad');

  for (const cell of headerLine(base).split(' · ').slice(1)) {
    const [lead, trail] = [cell.match(/^\u2005*/)[0].length, cell.match(/\u2005*$/)[0].length];
    assert.equal(trail, lead + 1, 'one more thin space after the icon than before it keeps the columns from drifting');
  }
});

test('Bard\'s Z2 is a fourth header column, with Bard\'s value under it', () => {
  const panel = buildWhitelistSupAutoPanel(makeConfig(), 'en');
  const headerCells = headerLine(panel).split(' · ');
  assert.equal(headerCells.length, 5, 'a corner and four columns');
  assert.ok(headerCells[4].includes('🎵'), 'the Z2 column carries its fallback icon while none is uploaded');

  const [bard, ...others] = thresholdLines(panel);
  assert.ok(bard.endsWith(' · `60%`'), 'Bard ends with its Z2 value');
  for (const row of [bard, ...others]) assert.equal(row.includes('🎵'), false, 'the Z2 icon sits in the header only');
  for (const row of others) assert.equal(row.split(' · ').length, 4, 'the other classes stop after Identity');

  const config = makeConfig();
  config.thresholds.Bard = { ...config.thresholds.Bard, identityZ2: 100 };
  const wide = buildWhitelistSupAutoPanel(config, 'en');
  const padOf = (payload) => headerLine(payload).split(' · ')[4].match(/^\u2005*/)[0].length;
  assert.equal(padOf(wide), padOf(panel) + 1, 'the Z2 header icon pads in step with its value');

  SUPPORT_ICON_EMOJI_MAP.identity_z2 = '<:identity_z2:7>';
  try {
    const uploaded = buildWhitelistSupAutoPanel(makeConfig(), 'en');
    assert.ok(headerLine(uploaded).split(' · ')[4].includes('<:identity_z2:7>'));
    assert.ok(embedOf(uploaded).fields[1].value.includes('<:identity_z2:7>'), 'the notes show the same icon');
  } finally {
    delete SUPPORT_ICON_EMOJI_MAP.identity_z2;
  }
});

test('the notes explain Bard Z1 and Z2 in every language, and the reset note names the Z2 default', () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    const notes = embedOf(buildWhitelistSupAutoPanel(makeConfig(), code)).fields[1].value;
    for (const word of ['Serenade of Courage', 'Major Chord', '🎵', '✨']) assert.ok(notes.includes(word), `${code} names ${word}`);
    assert.ok(notes.includes(`· ${t('dialogue.whitelistSupAuto.fields.identityZ2', code)} (Bard)`), `${code} names the Z2 column in the order`);
  }
  const reset = buildWhitelistSupAutoPanel(makeConfig(), 'en', { confirmReset: true });
  assert.ok(embedOf(reset).fields.at(-1).value.includes('Bard Identity Z2 `60%`'));
});

test('the Bard form edits four thresholds and names Z1 and Z2; other classes keep three', () => {
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const bard = buildThresholdModal('Bard', { brand: 90, buffAtk: 90, identity: 60, identityZ2: 65 }, 'en').toJSON();
  assert.deepEqual(
    modalInputs({ toJSON: () => bard }).map(({ custom_id, value }) => [custom_id, value]),
    [[inputs.brand, '90'], [inputs.buffAtk, '90'], [inputs.identity, '60'], [inputs.identityZ2, '65']],
  );
  const labels = bard.components.map(({ label }) => label);
  assert.equal(labels[2], t('dialogue.whitelistSupAuto.modal.labels.identityZ1', 'en'));
  assert.equal(labels[3], t('dialogue.whitelistSupAuto.modal.labels.identityZ2', 'en'));
  for (const { code } of SUPPORTED_LANGUAGES) {
    for (const label of buildThresholdModal('Bard', makeConfig().thresholds.Bard, code).toJSON().components.map(({ label: text }) => text)) {
      assert.ok(label.length <= 45, `${code} label fits Discord's 45 characters: ${label}`);
    }
  }
  assert.equal(modalInputs(buildThresholdModal('Paladin', DEFAULT_ROW, 'en')).length, 3);
});

test('a Bard form saves Z2 with the other three, and a bad Z2 is named and saves nothing', async () => {
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const store = makeStore();
  const save = makeInteraction({
    customId: 'wlsupauto-modal:Bard',
    inputs: { [inputs.brand]: '91', [inputs.buffAtk]: '92', [inputs.identity]: '61', [inputs.identityZ2]: '66' },
  });
  await makeHandlers(store).handleModal(save);
  assert.deepEqual(store.state.writes, [
    ['thresholds', 'Bard', { brand: 91, buffAtk: 92, identity: 61, identityZ2: 66 }, { userId: OFFICER, userTag: `${OFFICER}#0` }],
  ]);

  const badStore = makeStore();
  const bad = makeInteraction({
    customId: 'wlsupauto-modal:Bard',
    inputs: { [inputs.brand]: '90', [inputs.buffAtk]: '90', [inputs.identity]: '60', [inputs.identityZ2]: '61.5' },
  });
  await makeHandlers(badStore).handleModal(bad);
  assert.deepEqual(badStore.state.writes, []);
  const description = embedOf(lastCall(bad)[1]).description;
  assert.ok(description.includes(t('dialogue.whitelistSupAuto.fields.identityZ2', 'en')));
  assert.equal(description.includes(t('dialogue.whitelistSupAuto.fields.identityZ1', 'en')), false);
});

test('the shared alt branch is the last table row and its state ends the status line', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    for (const enabled of [false, true]) {
      const config = makeConfig({ altBranch: { enabled, brand: 91, buffAtk: 92, identity: 81, identityZ2: 82 } });
      const payload = buildWhitelistSupAutoPanel(config, lang);
      assert.ok(altLine(payload).startsWith('🔀'), altLine(payload));
      assert.deepEqual(altLine(payload).match(/\d+(?=%`)/g), ['91', '92', '81', '82']);
      const state = t(`dialogue.whitelistSupAuto.panel.${enabled ? 'on' : 'off'}`, lang);
      assert.ok(embedOf(payload).description.split('\n')[0].endsWith(`🔀 **${state}**`), `${lang} enabled=${enabled}`);
    }
  }
});

test('the alt switch saves the state its button names and redraws the panel', async () => {
  const store = makeStore();
  const interaction = makeInteraction({ customId: 'wlsupauto:alt:off' });
  await makeHandlers(store).handleButton(interaction);

  assert.deepEqual(store.state.writes, [['altEnabled', false, { userId: OFFICER, userTag: `${OFFICER}#0` }]]);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  assert.equal(idsOf(lastCall(interaction)[1])[2][1], 'wlsupauto:alt:on');
});

test('the alt edit button opens a four-field form filled with the shared values', async () => {
  const store = makeStore(makeConfig({ altBranch: { enabled: true, brand: 91, buffAtk: 92, identity: 81, identityZ2: 82 } }));
  const interaction = makeInteraction({ customId: 'wlsupauto:edit:alt' });
  await makeHandlers(store).handleButton(interaction);

  const [name, modal] = lastCall(interaction);
  assert.equal(name, 'showModal');
  assert.equal(modal.toJSON().custom_id, 'wlsupauto-modal:alt');
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  assert.deepEqual(
    modalInputs(modal).map(({ custom_id, value }) => [custom_id, value]),
    [[inputs.brand, '91'], [inputs.buffAtk, '92'], [inputs.identity, '81'], [inputs.identityZ2, '82']],
  );
  assert.deepEqual(store.state.writes, []);
});

test('a valid alt form saves the four shared thresholds, and an invalid one saves nothing', async () => {
  const { inputs } = WHITELIST_SUP_AUTO_IDS;
  const store = makeStore();
  const handlers = makeHandlers(store);
  const valid = makeInteraction({
    customId: 'wlsupauto-modal:alt',
    inputs: { [inputs.brand]: '88', [inputs.buffAtk]: '89', [inputs.identity]: '85', [inputs.identityZ2]: '84' },
  });
  await handlers.handleModal(valid);
  assert.deepEqual(store.state.writes, [[
    'altThresholds',
    { brand: 88, buffAtk: 89, identity: 85, identityZ2: 84 },
    { userId: OFFICER, userTag: `${OFFICER}#0` },
  ]]);
  assert.deepEqual(altLine(lastCall(valid)[1]).match(/\d+(?=%`)/g), ['88', '89', '85', '84']);

  const invalid = makeInteraction({
    customId: 'wlsupauto-modal:alt',
    inputs: { [inputs.brand]: '88', [inputs.buffAtk]: '89', [inputs.identity]: '85', [inputs.identityZ2]: 'abc' },
  });
  await handlers.handleModal(invalid);
  assert.equal(store.state.writes.length, 1, 'the invalid form saved nothing');
  const [replyName, reply] = lastCall(invalid);
  assert.equal(replyName, 'reply');
  assert.ok(embedOf(reply).description.includes(t('dialogue.whitelistSupAuto.fields.identityZ2', 'en')));
});

test('the reset question names the alt branch defaults too', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const resetField = embedOf(buildWhitelistSupAutoPanel(makeConfig(), lang, { confirmReset: true })).fields.at(-1).value;
    assert.ok(resetField.includes('`80%`'), `${lang}: ${resetField}`);
  }
});

// ─── Near-miss level ───

const MARGIN_SELECT = 'wlsupauto-select:margin';
const marginSelectOf = (payload) => rowsOf(payload).flat().find(({ custom_id }) => custom_id === MARGIN_SELECT);

test('the panel offers the near-miss level as a dropdown of Off, Tight and Loose with the saved level picked', () => {
  const payload = buildWhitelistSupAutoPanel(makeConfig({ nearMissMarginTenths: 15 }), 'en');
  const select = marginSelectOf(payload);
  assert.ok(select, 'the level dropdown is on the panel');
  assert.deepEqual(select.options.map(({ value }) => value), ['0', '10', '15']);
  assert.deepEqual(select.options.filter((option) => option.default).map(({ value }) => value), ['15']);
});

test('picking a level saves it as tenths and redraws the panel', async () => {
  const store = makeStore();
  const interaction = makeInteraction({ customId: MARGIN_SELECT, values: ['15'] });
  await makeHandlers(store).handleSelect(interaction);
  assert.deepEqual(store.state.writes, [['nearMissMargin', 15, { userId: OFFICER, userTag: `${OFFICER}#0` }]]);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['deferUpdate', 'editReply']);
  const picked = marginSelectOf(lastCall(interaction)[1]).options.filter((option) => option.default);
  assert.deepEqual(picked.map(({ value }) => value), ['15']);
});

test('a level outside Off, Tight and Loose is ignored, since the value comes from the client', async () => {
  const store = makeStore();
  const interaction = makeInteraction({ customId: MARGIN_SELECT, values: ['7'] });
  await makeHandlers(store).handleSelect(interaction);
  assert.deepEqual(store.state.writes, []);
  assert.deepEqual(interaction.calls, []);
});

test('only an approver may change the near-miss level', async () => {
  const store = makeStore();
  const interaction = makeInteraction({ customId: MARGIN_SELECT, values: ['0'], userId: 'member-1' });
  await makeHandlers(store).handleSelect(interaction);
  assert.deepEqual(store.state.writes, []);
  assert.deepEqual(interaction.calls.map(([name]) => name), ['reply']);
});
