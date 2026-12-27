import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildCommands, buildOwnerCommands } from '../bot/commands/index.js';
import { dispatchComponentInteraction } from '../bot/app/interaction-router.js';
import { handleBoardMenuSelect } from '../bot/handlers/meta/help.js';
import { buildSetupActionChoices } from '../bot/handlers/setup/setupActions.js';
import { SUPPORTED_LANGUAGES } from '../bot/locales/index.js';
import { HELP_ICON_EMOJI_MAP, HELP_ICON_FILE, getArtistFaceUrl } from '../bot/models/HelpIcon.js';
import { getEmojiAssetDirs } from '../bot/services/discord/emoji-bootstrap.js';
import { HELP_PAGES, buildHelpEmbed, buildHelpMenu } from '../bot/services/help/pages.js';
import { t } from '../bot/services/i18n/index.js';
import {
  AUTO_CHECK_BOARD_MENU_ID,
  buildAutoCheckWelcomeComponents,
  buildAutoCheckWelcomeEmbed,
} from '../bot/services/setup/autoCheckWelcome.js';
import { buildListNotifyWelcomeEmbed } from '../bot/services/setup/listNotifyWelcome.js';

// Chosen, not measured: what fits one look on a phone. A text that needs more
// room belongs on another page.
const PAGE_LIMIT = 600;
const FIRST_PAGE_LIMIT = 800;

const LANGUAGES = SUPPORTED_LANGUAGES.map(({ code }) => code);
const PAGE_KEYS = Object.keys(HELP_PAGES);
const OWNER_PAGES = ['remote', 'syncimages', 'autolist', 'stats'];
const commandsByName = new Map([...buildCommands(), ...buildOwnerCommands()].map((command) => [command.name, command]));
const optionsOf = (command, subcommand) => (subcommand ? command.options.find(({ name }) => name === subcommand)?.options : command.options) ?? [];
const quoted = (lines) => lines.join('\n').match(/`[^`]+`/g).map((part) => part.slice(1, -1));

function textOf(embed) {
  const { title, description, footer, fields = [] } = embed.toJSON();
  return [title, description, footer?.text, ...fields.flatMap(({ name, value }) => [name, value])].filter(Boolean).join('');
}

const optionValues = (row) => row.toJSON().components[0].options.map(({ value }) => value);

test('every board and help page stays short in every language', () => {
  for (const lang of LANGUAGES) {
    const cards = {
      ...Object.fromEntries(PAGE_KEYS.map((key) => [key, buildHelpEmbed(key, lang, true)])),
      autoCheckBoard: buildAutoCheckWelcomeEmbed(lang, { cleanupEnabled: true }),
      listNotifyBoard: buildListNotifyWelcomeEmbed(lang, { cleanupEnabled: true }),
    };
    for (const [name, embed] of Object.entries(cards)) {
      const { length } = textOf(embed);
      assert.ok(length <= PAGE_LIMIT, `${lang} ${name}: ${length} characters`);
    }
    const { length } = textOf(buildHelpEmbed(undefined, lang, true));
    assert.ok(length <= FIRST_PAGE_LIMIT, `${lang} first page: ${length} characters`);
  }
});

test('the first page and the menu offer every page, and the owner pages only in the owner server', () => {
  for (const lang of LANGUAGES) {
    assert.deepEqual(optionValues(buildHelpMenu(lang, true)), ['home', ...PAGE_KEYS]);
    assert.deepEqual(optionValues(buildHelpMenu(lang, false)), ['home', ...PAGE_KEYS.filter((key) => !OWNER_PAGES.includes(key))]);
    const publicHome = textOf(buildHelpEmbed(undefined, lang, false));
    for (const key of OWNER_PAGES) {
      assert.equal(publicHome.includes(HELP_PAGES[key].command), false, `${lang} ${key}`);
      assert.equal(textOf(buildHelpEmbed(key, lang, false)), publicHome, `${lang} ${key} asked elsewhere`);
      assert.ok(textOf(buildHelpEmbed(undefined, lang, true)).includes(HELP_PAGES[key].command), `${lang} ${key}`);
    }
    assert.equal(textOf(buildHelpEmbed('syncimages-old', lang, true)), textOf(buildHelpEmbed('home', lang, true)));
  }
});

test('a page for some people only says whom it is for, first of all', () => {
  for (const lang of LANGUAGES) {
    for (const [key, { audience }] of Object.entries(HELP_PAGES)) {
      const [first] = buildHelpEmbed(key, lang, true).toJSON().description.split('\n');
      assert.equal(first, audience ? `-# ${t(`help.audience.${audience}`, lang)}` : t(`help.pages.${key}.lead`, lang));
    }
  }
});

test('the title of a page is written the way Discord takes the command', () => {
  for (const [key, { command }] of Object.entries(HELP_PAGES)) {
    for (const [, name, word] of (command ?? '').matchAll(/\/([a-z-]+)(?: ([a-z-]+(?::[a-z-]+)?))?/g)) {
      const { options = [] } = commandsByName.get(name);
      if (!word) continue;
      const [option, value] = word.split(':');
      const known = options.find((entry) => entry.name === option);
      assert.ok(value ? known?.choices.some((choice) => choice.value === value) : known?.type === 1, `${key}: ${command}`);
    }
  }
});

test('every command has a place in the help, and the help names no command or option that does not exist', () => {
  for (const lang of LANGUAGES) {
    const texts = [undefined, ...PAGE_KEYS].map((key) => textOf(buildHelpEmbed(key, lang, true))).join('\n');
    const named = new Set([...texts.matchAll(/\/(la-[a-z]+(?:-[a-z]+)*)/g)].map(([, name]) => name));
    const missing = [...commandsByName.keys()].filter((name) => !named.has(name) && name !== 'la-help');
    assert.deepEqual(missing, [], `${lang} leaves commands out`);
    assert.deepEqual([...named].filter((name) => !commandsByName.has(name)), [], `${lang} names unknown commands`);

    for (const key of PAGE_KEYS) {
      const { sample } = t(`help.pages.${key}`, lang);
      if (!sample) continue;
      const [, name, subcommand, rest] = sample.match(/^\/(\S+)(?: ([a-z-]+)(?= ))?(.*)$/);
      const known = optionsOf(commandsByName.get(name), subcommand).map((option) => option.name);
      for (const [, option] of rest.matchAll(/ (\w+):/g)) assert.ok(known.includes(option), `${lang} ${key}: ${option}`);
    }
  }
});

test('the setup and remote pages name every action there is, and no other', () => {
  const states = [true, false].flatMap((on) => [true, false].map((notifyEnabled) => ({
    cleanupEnabled: on, notifyCleanupEnabled: on, notifyEnabled, autoChannelSet: true, notifyChannelSet: true,
  })));
  const setupActions = new Set(states.flatMap((state) => buildSetupActionChoices({ state, t, lang: 'en' }).map(({ value }) => value)));
  const remoteActions = commandsByName.get('la-remote').options.find(({ name }) => name === 'action').choices.map(({ value }) => value);
  for (const lang of LANGUAGES) {
    assert.deepEqual(new Set(quoted(t('help.pages.setup.lines', lang))), setupActions, `${lang} setup`);
    assert.deepEqual(new Set(quoted(t('help.pages.remote.lines', lang))), new Set(remoteActions), `${lang} remote`);
  }
});

test('the help icons are the ones that lie in the folder', () => {
  const files = fs.readdirSync(getEmojiAssetDirs().helpIconsDir).map((file) => file.replace(/\.png$/, ''));
  assert.ok(files.every((file) => HELP_ICON_FILE.test(file)));
  try {
    for (const file of files) HELP_ICON_EMOJI_MAP[file] = `<:${file}:1>`;
    const cards = LANGUAGES.slice(0, 1).flatMap((lang) => [
      ...[undefined, ...PAGE_KEYS].map((key) => buildHelpEmbed(key, lang, true)),
      buildAutoCheckWelcomeEmbed(lang, { cleanupEnabled: true }),
      buildListNotifyWelcomeEmbed(lang, { cleanupEnabled: true }),
    ]);
    for (const embed of cards) assert.match(embed.toJSON().title, /^<:help_[a-z]+:1> \S/);
    assert.match(getArtistFaceUrl(), /\/emojis\/1\.png/);
    const used = new Set(cards.flatMap((embed) => [...textOf(embed).matchAll(/<:(help_[a-z]+):1>/g)].map(([, name]) => name)));
    assert.deepEqual(new Set([...used, 'help_artist']), new Set(files));
  } finally {
    for (const key of Object.keys(HELP_ICON_EMOJI_MAP)) delete HELP_ICON_EMOJI_MAP[key];
  }
});

test('the boards mention the cleanup only while it runs', () => {
  for (const build of [buildAutoCheckWelcomeEmbed, buildListNotifyWelcomeEmbed]) {
    for (const lang of LANGUAGES) {
      const { cleanup } = t(build === buildAutoCheckWelcomeEmbed ? 'autoCheckWelcome' : 'listNotifyWelcome', lang);
      assert.ok(textOf(build(lang, { cleanupEnabled: true })).includes(cleanup));
      assert.equal(textOf(build(lang)).includes(cleanup), false);
    }
  }
});

/** A pick on the board. Every answer it gets is recorded; one named in `failing` rejects after that. */
function pickOnBoard({ failing = [] } = {}) {
  const calls = [];
  const answer = (name) => async (payload) => {
    calls.push([name, payload]);
    if (failing.includes(name)) throw new Error(`${name} failed`);
    interaction.replied = true;
  };
  const interaction = {
    customId: AUTO_CHECK_BOARD_MENU_ID,
    values: ['scope'],
    guild: { id: 'some-guild' },
    user: { id: 'u1' },
    message: { components: buildAutoCheckWelcomeComponents('en') },
    isButton: () => false,
    isStringSelectMenu: () => true,
    ...Object.fromEntries(['update', 'followUp', 'editReply', 'reply'].map((name) => [name, answer(name)])),
  };
  return { calls, interaction };
}

test('a page picked on the board goes to the picker alone, in their language, and the menu is free again', async () => {
  const { calls, interaction } = pickOnBoard();
  await handleBoardMenuSelect(interaction, { readLanguage: async () => 'vi' });

  assert.deepEqual(calls.map(([name]) => name), ['update', 'followUp']);
  assert.ok(calls[0][1].components[0].components[0].options.every((option) => !option.default));
  const { embeds, components, flags } = calls[1][1];
  assert.equal(flags, 64);
  assert.equal(embeds[0].toJSON().title, t('help.pages.scope.name', 'vi'));
  assert.equal(components[0].toJSON().components[0].custom_id, 'la-help:select:vi');
});

// The menu is answered by an update of the board itself, so an error that
// reached the router would be written over the board for everybody.
test('a failure after the menu is freed never reaches the pinned board', async (context) => {
  context.mock.method(console, 'error', () => {});
  const readLanguage = async () => { throw new Error('database away'); };
  for (const failing of [[], ['followUp']]) {
    const { calls, interaction } = pickOnBoard({ failing });
    await dispatchComponentInteraction(interaction, {
      selectRoutes: [{ exact: AUTO_CHECK_BOARD_MENU_ID, label: 'board', handle: (picked) => handleBoardMenuSelect(picked, { readLanguage }) }],
    });
    assert.deepEqual(calls.map(([name]) => name), ['update', 'followUp']);
    assert.equal(calls[1][1].embeds[0].toJSON().title, t('help.pages.scope.name', 'en'));
  }
});
