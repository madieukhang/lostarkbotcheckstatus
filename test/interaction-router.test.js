import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';

let createButtonRoutes;
let createCommandRoutes;
let createSelectRoutes;
let dispatchComponentInteraction;
let dispatchCommandRoute;
let findCustomIdRoute;

test.before(async () => {
  ({
    createButtonRoutes,
    createCommandRoutes,
    createSelectRoutes,
    dispatchComponentInteraction,
    dispatchCommandRoute,
    findCustomIdRoute,
  } = await import('../bot/app/interaction-router.js'));
});

test('interaction router component dispatch table selects exactly one interaction kind', async () => {
  const calls = [];
  const interaction = {
    customId: 'button:123',
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    isAutocomplete: () => false,
  };

  const handled = await dispatchComponentInteraction(interaction, {
    buttonRoutes: [{ prefix: 'button:', prefixes: ['button:'], handle: async () => calls.push('button') }],
    selectRoutes: [{ prefixes: ['select:'], handle: async () => calls.push('select') }],
    modalRoutes: [],
    autocompleteRoutes: {},
  });

  assert.equal(handled, true);
  assert.deepEqual(calls, ['button']);
});

test('interaction router button table dispatches list-enrich actions by customId prefix', async () => {
  const calls = [];
  const routes = createButtonRoutes({
    handleListEnrichConfirmButton: async () => calls.push('confirm'),
    handleListEnrichContinueButton: async () => calls.push('continue'),
    handleListEnrichCancelButton: async () => calls.push('cancel'),
  });

  for (const [customId, expected] of [
    ['list-enrich:confirm:123', 'confirm'],
    ['list-enrich:continue:123', 'continue'],
    ['list-enrich:cancel:123', 'cancel'],
  ]) {
    const route = findCustomIdRoute(routes, customId);
    assert.ok(route);
    await route.handle({ customId });
    assert.equal(calls.at(-1), expected);
  }
});

test('interaction router dispatches compact broadcast evidence buttons', async () => {
  let received = null;
  const routes = createButtonRoutes({
    handleBroadcastEvidenceButton: async (interaction) => { received = interaction.customId; },
  });

  const customId = 'listbroadcast_evidence:123456789:987654321';
  const route = findCustomIdRoute(routes, customId);
  assert.ok(route);
  await route.handle({ customId });
  assert.equal(received, customId);
});

test('interaction router dispatches entry evidence buttons', async () => {
  let received = null;
  const routes = createButtonRoutes({
    handleEntryEvidenceButton: async (interaction) => { received = interaction.customId; },
  });

  const customId = `listentry_evidence:black:${'e'.repeat(24)}`;
  const route = findCustomIdRoute(routes, customId);
  assert.ok(route);
  await route.handle({ customId });
  assert.equal(received, customId);
});

test('interaction router routes /la-roster report buttons', () => {
  const route = findCustomIdRoute(createButtonRoutes({}), `roster_evidence:watch:${'c'.repeat(24)}`);
  assert.ok(route);
  assert.equal(route.label, '[roster] report button error:');
});

test('interaction router select table supports exact and prefixed customIds', async () => {
  let quickAddCalls = 0;
  const routes = createSelectRoutes({
    handleQuickAddSelect: async () => { quickAddCalls += 1; },
  });

  const exactRoute = findCustomIdRoute(routes, 'quickadd_select');
  assert.ok(exactRoute);
  await exactRoute.handle({});
  assert.equal(quickAddCalls, 1);

  const helpRoute = findCustomIdRoute(routes, 'la-help:select:vi');
  assert.ok(helpRoute);
  assert.equal(helpRoute.label, '[la-help] Select error:');

  const boardRoute = findCustomIdRoute(routes, 'la-board:auto-check');
  assert.equal(boardRoute?.label, '[auto-check board] Select error:');
});

test('interaction router command table dispatches top-level and la-list subcommands', async () => {
  const calls = [];
  const commandRoutes = createCommandRoutes({
    systemHandlers: {
      handleStatusCommand: async () => calls.push('status'),
      handleResetCommand: async () => calls.push('reset'),
    },
    listHandlers: {
      handleListTrustCommand: async () => calls.push('trust'),
      handleListCheckCommand: async () => calls.push('check'),
    },
  });

  await dispatchCommandRoute(
    {
      commandName: 'la-list',
      options: { getSubcommand: () => 'trust' },
    },
    commandRoutes,
  );
  await dispatchCommandRoute({ commandName: 'la-check' }, commandRoutes);

  assert.deepEqual(calls, ['trust', 'check']);
});

test('/la-setup autocomplete reuses guild config until setup invalidates it', async (t) => {
  const { default: GuildConfig } = await import('../bot/models/GuildConfig.js');
  const { invalidateGuildConfig } = await import('../bot/utils/scope.js');
  const { createAutocompleteRoutes } = await import('../bot/app/interaction-router.js');
  const guildId = 'setup-autocomplete-cache';
  t.after(() => invalidateGuildConfig(guildId));
  let reads = 0;
  let config = { autoCheckChannelId: 'channel', autoCheckCleanupEnabled: false };
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => { reads++; return config; } }));
  const route = createAutocompleteRoutes()['la-setup'];
  let choices;
  const interaction = {
    guild: { id: guildId }, options: { getFocused: () => ({ name: 'action', value: 'cleanup' }) },
    respond: async (value) => { choices = value.map((choice) => choice.value); },
  };
  await Promise.all(Array.from({ length: 5 }, () => route(interaction)));
  assert.ok(choices.includes('cleanup-on'));
  assert.ok(!choices.includes('cleanup-off'));
  await route(interaction);
  assert.equal(reads, 1, 'typing should share pending reads and reuse the existing cache');
  config = { ...config, autoCheckCleanupEnabled: true };
  invalidateGuildConfig(guildId);
  await route(interaction);
  assert.equal(reads, 2);
  assert.ok(choices.includes('cleanup-off'));
  assert.ok(!choices.includes('cleanup-on'));
});

test('/la-setup action autocomplete names actions in the caller cached language', async (t) => {
  const { default: GuildConfig } = await import('../bot/models/GuildConfig.js');
  const { default: UserPreference } = await import('../bot/models/UserPreference.js');
  const { invalidateGuildConfig } = await import('../bot/utils/scope.js');
  const { createAutocompleteRoutes } = await import('../bot/app/interaction-router.js');
  const { clearUserLanguageCache, getUserLanguage, t: translate } = await import('../bot/services/i18n/index.js');
  const guildId = 'setup-autocomplete-language';
  clearUserLanguageCache();
  t.after(() => { invalidateGuildConfig(guildId); clearUserLanguageCache(); });
  t.mock.method(GuildConfig, 'findOne', () => ({ lean: async () => ({}) }));
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'vi' }) }));
  // An earlier command by the same admin has already put vi in the cache.
  await getUserLanguage('admin-vi', { UserPreferenceModel: UserPreference });

  let choices;
  await createAutocompleteRoutes()['la-setup']({
    guild: { id: guildId },
    user: { id: 'admin-vi' },
    options: { getFocused: () => ({ name: 'action', value: '' }) },
    respond: async (value) => { choices = value; },
  });

  const show = choices.find((choice) => choice.value === 'show');
  assert.equal(show.name, translate('dialogue.setup.actions.show', 'vi'));
});

test('interaction router refuses a repeated costly command and form submit before their handlers run', async (t) => {
  const { resetCommandCooldowns } = await import('../bot/app/commandCooldowns.js');
  const { LIST_FORM_IDS } = await import('../bot/handlers/list/form/fields.js');
  const { default: UserPreference } = await import('../bot/models/UserPreference.js');
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  resetCommandCooldowns();
  t.after(() => resetCommandCooldowns());
  const calls = [];
  const replies = [];
  const chatInput = () => ({
    commandName: 'la-check',
    user: { id: 'router-member' },
    isChatInputCommand: () => true,
    isModalSubmit: () => false,
    options: { getSubcommand: () => null },
    reply: async (payload) => { replies.push(payload); },
  });
  const commandRoutes = { 'la-check': async () => calls.push('check') };
  await dispatchCommandRoute(chatInput(), commandRoutes);
  await dispatchCommandRoute(chatInput(), commandRoutes);

  const formSubmit = () => ({
    customId: LIST_FORM_IDS.addModal,
    user: { id: 'router-member' },
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    reply: async (payload) => { replies.push(payload); },
  });
  const routes = {
    buttonRoutes: [], selectRoutes: [], autocompleteRoutes: {},
    modalRoutes: [{ exact: LIST_FORM_IDS.addModal, handle: async () => calls.push('form') }],
  };
  await dispatchComponentInteraction(formSubmit(), routes);
  await dispatchComponentInteraction(formSubmit(), routes);

  assert.deepEqual(calls, ['check', 'form']);
  assert.equal(replies.length, 2);
});

test('interaction router catches cooldown reply failures on modal submits instead of rejecting', async (t) => {
  const { resetCommandCooldowns } = await import('../bot/app/commandCooldowns.js');
  const { LIST_FORM_IDS } = await import('../bot/handlers/list/form/fields.js');
  const { default: UserPreference } = await import('../bot/models/UserPreference.js');
  const { createInteractionRouter } = await import('../bot/app/interaction-router.js');
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  resetCommandCooldowns();
  t.after(() => resetCommandCooldowns());

  const handleInteraction = createInteractionRouter({ client: {} });
  const transient = Object.assign(new Error('Unknown interaction'), { code: 10062 });
  const modalSubmit = (shouldFailReply) => ({
    customId: LIST_FORM_IDS.addModal,
    user: { id: 'modal-cooldown-member' },
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    reply: async () => { if (shouldFailReply) throw transient; },
    editReply: async () => {},
  });

  // First modal submit starts the cooldown bucket (modal handler catches internally).
  await handleInteraction(modalSubmit(false));
  // Second submit within cooldown hits refuseCoolingDown -> reply rejects with 10062.
  await assert.doesNotReject(() => handleInteraction(modalSubmit(true)));
});

test('/la-list multiadd is retired: neither registered nor routed', async () => {
  const { buildCommands } = await import('../bot/commands/index.js');
  const list = buildCommands().find(({ name }) => name === 'la-list');
  assert.ok(list.options.some(({ name }) => name === 'add'));
  assert.equal(list.options.some(({ name }) => name === 'multiadd'), false);
  const routes = createButtonRoutes({});
  for (const id of ['multiadd_confirm:1', 'multiadd_cancel:1', 'multiaddapprove_approve:1', 'multiaddapprove_reject:1']) {
    assert.equal(findCustomIdRoute(routes, id), undefined, id);
  }
});
