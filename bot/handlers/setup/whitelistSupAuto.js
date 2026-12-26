/**
 * handlers/setup/whitelistSupAuto.js
 * /la-autolist: the private panel where officers and seniors in the owner
 * server set up the support auto-whitelist and auto-blacklist, a page each:
 * the switch, and the Brand / Atk / Identity thresholds of each support class.
 * The whitelist page also has the shared alt branch and the near-miss max gap.
 * Every button and form names its page in its id and reads the shared settings
 * again, so the panel keeps no session state.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import config from '../../config.js';
import { getClassEmoji } from '../../models/Class.js';
import UserPreference from '../../models/UserPreference.js';
import { getSupportIconEmoji } from '../../models/SupportIcon.js';
import {
  buffColumnWidths,
  buffIcon,
  buffTableHeader,
  buffTableRow,
} from '../../services/whitelist-sup-auto/buffTable.js';
import {
  ALLOWED_NEAR_MISS_MARGIN_TENTHS,
  DEFAULT_ALT_BRANCH,
  DEFAULT_BLACKLIST_THRESHOLDS,
  DEFAULT_SUPPORT_THRESHOLDS,
  SUPPORT_CLASSES,
  buildDefaultBlacklistThresholds,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import { getUserLanguage, t } from '../../services/i18n/index.js';
import { SUPPORT_SPECS_BY_CLASS } from '../../services/whitelist-sup-auto/evaluator.js';
import {
  getBlacklistSupAutoConfig,
  getWhitelistSupAutoConfig,
  resetBlacklistSupAutoThresholds,
  resetWhitelistSupAutoThresholds,
  setBlacklistClassThresholds,
  setBlacklistSupAutoEnabled,
  setSupportClassThresholds,
  setWhitelistSupAutoAltEnabled,
  setWhitelistSupAutoAltThresholds,
  setWhitelistSupAutoEnabled,
  setWhitelistSupAutoNearMissMargin,
} from '../../services/whitelist-sup-auto/store.js';
import { NoticeKind } from '../../utils/alertEmbed.js';
import { isOfficerOrSenior } from '../../utils/approverRoles.js';
import { createArtistEmbed } from '../../utils/artistVoice.js';
import {
  deferEphemeralReply,
  deferUpdate,
  editAlert,
  editPayload,
  replyAlert,
} from '../../utils/interactionReplies.js';
import { COLORS, relativeTime } from '../../utils/ui.js';

const BUTTON_PREFIX = 'wlsupauto:';
const MODAL_PREFIX = 'wlsupauto-modal:';
const MARGIN_SELECT_ID = 'wlsupauto-select:margin';

// The near-miss levels by stored margin in tenths: the dropdown names each one.
const MARGIN_LEVEL_KEYS = Object.freeze({ 0: 'off', 10: 'tight', 15: 'loose' });
const MARGIN_ICON = '🎯';

export const WHITELIST_SUP_AUTO_IDS = Object.freeze({
  buttonPrefix: BUTTON_PREFIX,
  modalPrefix: MODAL_PREFIX,
  marginSelect: MARGIN_SELECT_ID,
  inputs: Object.freeze({
    brand: 'wlsupauto_brand',
    buffAtk: 'wlsupauto_atk',
    identity: 'wlsupauto_identity',
    identityZ2: 'wlsupauto_identity_z2',
  }),
});

// Display and form order of the three thresholds every support class has.
const THRESHOLD_KEYS = Object.freeze(['brand', 'buffAtk', 'identity']);

// Thresholds only one class has. Bard's Major Chord (Z2) is measured apart
// from Serenade of Courage (Z1), so it is a column of its own after the shared
// ones, filled on Bard's row only, and Bard's form edits it as a fourth input.
const CLASS_EXTRA_THRESHOLDS = Object.freeze({
  Bard: Object.freeze([{ key: 'identityZ2' }]),
});
// The table's columns after the shared ones, each with the class that has it.
const EXTRA_COLUMNS = Object.freeze(Object.entries(CLASS_EXTRA_THRESHOLDS)
  .flatMap(([className, extras]) => extras.map((extra) => ({ ...extra, className }))));
// Every column of the table, shared ones first.
const TABLE_KEYS = Object.freeze([...THRESHOLD_KEYS, ...EXTRA_COLUMNS.map(({ key }) => key)]);

// The name a class gives a shared threshold, where it differs from the column
// name: Bard's identity column is Z1, told apart from Z2.
const FIELD_NAME_KEY = Object.freeze({ Bard: Object.freeze({ identity: 'identityZ1' }) });

// The shared alternate branch: one row of thresholds every support class may
// meet in place of its own row, gate by gate. It has every column, and Bard
// reads its Identity as Z1 and its Z2 column as Major Chord.
const ALT_TARGET = 'alt';
const ALT_ICON = '🔀';

const extraThresholdsOf = (className) => CLASS_EXTRA_THRESHOLDS[className] ?? [];
const formKeysOf = (target) => (target === ALT_TARGET
  ? TABLE_KEYS
  : [...THRESHOLD_KEYS, ...extraThresholdsOf(target).map(({ key }) => key)]);
const fieldKeyOf = (className, key) => FIELD_NAME_KEY[className]?.[key] ?? key;
const THRESHOLD_PATTERN = /^\d{1,3}$/;
const THRESHOLD_MAX = 100;

const STATE_ICONS = Object.freeze({ on: '🟢', off: '⚪' });

// The switch names the state a click saves, so a click on a stale panel
// cannot flip the feature the wrong way.
const TOGGLE_BUTTON = Object.freeze({
  on: { labelKey: 'turnOn', style: ButtonStyle.Success, emoji: '▶️' },
  off: { labelKey: 'turnOff', style: ButtonStyle.Secondary, emoji: '⏸️' },
});

const ALT_BUTTON = Object.freeze({
  on: { labelKey: 'altOn', style: ButtonStyle.Secondary, emoji: ALT_ICON },
  off: { labelKey: 'altOff', style: ButtonStyle.Secondary, emoji: ALT_ICON },
});

// The two pages of the panel. `idPart` marks the page in the id of a control:
// an id without one is the whitelist's, as on panels opened before the second
// page existed. `targets` are what a page's threshold form can save.
const PAGES = Object.freeze({
  white: {
    idPart: '',
    icon: '✅',
    onColor: COLORS.success,
    texts: 'panel',
    resetText: 'reset.description',
    formTitle: 'modal.title',
    defaults: DEFAULT_SUPPORT_THRESHOLDS,
    classDefaults: buildDefaultSupportThresholds(),
    targets: Object.freeze([...SUPPORT_CLASSES, ALT_TARGET]),
  },
  black: {
    idPart: 'black:',
    icon: '⛔',
    onColor: COLORS.danger,
    texts: 'blackPanel',
    resetText: 'blackPanel.reset',
    formTitle: 'blackPanel.formTitle',
    defaults: DEFAULT_BLACKLIST_THRESHOLDS,
    classDefaults: buildDefaultBlacklistThresholds(),
    targets: SUPPORT_CLASSES,
  },
});
const PAGE_KEYS = Object.freeze(Object.keys(PAGES));
const hasAltBranch = (page) => page.targets.includes(ALT_TARGET);

// The page a control's id names, and what follows it in the id.
function readControlId(customId, prefix) {
  const rest = customId.slice(prefix.length);
  const { idPart } = PAGES.black;
  return rest.startsWith(idPart)
    ? { list: 'black', rest: rest.slice(idPart.length) }
    : { list: 'white', rest };
}

// The arguments a button action takes on a page. An id outside them is
// ignored, and so is a form naming another target, since ids come from the
// client.
const ON_OFF = Object.freeze(['on', 'off']);
const actionArgumentsOf = (page) => ({
  edit: page.targets,
  toggle: ON_OFF,
  alt: hasAltBranch(page) ? ON_OFF : [],
  open: PAGE_KEYS,
});

const text = (key, lang, vars) => t(`dialogue.whitelistSupAuto.${key}`, lang, vars);

// The buffs in the order the table's columns show them; a column only one
// class has is named with its class.
function buffOrder(lang) {
  return [
    ...THRESHOLD_KEYS.map((key) => text(`fields.${key}`, lang)),
    ...EXTRA_COLUMNS.map(({ key, className }) => `${text(`fields.${key}`, lang)} (${className})`),
  ].join(' · ');
}

// Each class's values as table text, over the columns that class has.
function tableRows(thresholds) {
  return Object.fromEntries(SUPPORT_CLASSES.map((className) => [
    className,
    Object.fromEntries(formKeysOf(className).map((key) => [key, String(thresholds[className][key])])),
  ]));
}

// The thresholds of a row named buff by buff, for text that has no table
// header above it (the reset note).
function thresholdText(row, lang) {
  return THRESHOLD_KEYS.map((key) => `${text(`fields.${key}`, lang)} \`${row[key]}%\``).join(' · ');
}

// Every default a page's reset restores: the shared columns, then each class's
// own extra thresholds named with their class.
function defaultsText({ defaults, classDefaults }, lang) {
  const extras = Object.entries(CLASS_EXTRA_THRESHOLDS).flatMap(([className, extraThresholds]) => extraThresholds
    .map(({ key }) => `${className} ${text(`fields.${key}`, lang)} \`${classDefaults[className][key]}%\``));
  return [thresholdText(defaults, lang), ...extras].join(' · ');
}

// The alt branch defaults the reset restores, over every column.
function altDefaultsText(lang) {
  return TABLE_KEYS.map((key) => `${text(`fields.${key}`, lang)} \`${DEFAULT_ALT_BRANCH[key]}%\``).join(' · ');
}

// The current values a form opens with, and the name its title shows.
const formRowOf = (panelConfig, target) => (target === ALT_TARGET ? panelConfig.altBranch : panelConfig.thresholds[target]);
const formNameOf = (target, lang) => (target === ALT_TARGET ? text('alt.name', lang) : target);

// A table row: the class icon, then its values under the header icons. A row
// fills the shared columns and the columns only its class has. The class name
// stands in while the class icon is not uploaded.
function classLine(className, values, widths) {
  return buffTableRow(getClassEmoji(className) || `**${className}**`, values, formKeysOf(className), widths);
}

// The support build of each class with its icon, or the class icon while the
// build icon is not uploaded.
function supportBuildList() {
  return SUPPORT_CLASSES.map((className) => {
    const icon = getSupportIconEmoji(`build_${className.toLowerCase()}`) || getClassEmoji(className);
    return `${icon ? `${icon} ` : ''}${SUPPORT_SPECS_BY_CLASS[className].join(' / ')}`;
  }).join(', ');
}

function classButton(page, className) {
  const button = new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${page.idPart}edit:${className}`)
    .setLabel(className)
    .setStyle(ButtonStyle.Secondary);
  const emoji = getClassEmoji(className);
  return emoji ? button.setEmoji(emoji) : button;
}

function actionButton(page, action, labelKey, style, emoji, lang) {
  return new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${page.idPart}${action}`)
    .setLabel(text(`buttons.${labelKey}`, lang))
    .setEmoji(emoji)
    .setStyle(style);
}

// A switch button that names the state its click saves.
function switchButton(page, action, enabled, styles, lang) {
  const target = enabled ? 'off' : 'on';
  const { labelKey, style, emoji } = styles[target];
  return actionButton(page, `${action}:${target}`, labelKey, style, emoji, lang);
}

// One button per page, with the open one highlighted.
function pageRow(list, lang) {
  return new ActionRowBuilder().addComponents(PAGE_KEYS.map((key) => new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}open:${key}`)
    .setLabel(t(`dialogue.broadcast.list.${key}`, lang))
    .setEmoji(PAGES[key].icon)
    .setStyle(key === list ? ButtonStyle.Primary : ButtonStyle.Secondary)));
}

// Row 1 switches pages; row 2 edits thresholds (each class, then the alt
// branch); row 3 holds the switches and the panel actions; row 4, on the
// whitelist page, picks the near-miss max gap. Each row stays within Discord's
// five-component limit.
function panelRows(list, panelConfig, lang) {
  const page = PAGES[list];
  const withAlt = hasAltBranch(page);
  return [
    pageRow(list, lang),
    new ActionRowBuilder().addComponents([
      ...SUPPORT_CLASSES.map((className) => classButton(page, className)),
      ...(withAlt ? [actionButton(page, `edit:${ALT_TARGET}`, 'altEdit', ButtonStyle.Secondary, ALT_ICON, lang)] : []),
    ]),
    new ActionRowBuilder().addComponents([
      switchButton(page, 'toggle', panelConfig.enabled, TOGGLE_BUTTON, lang),
      ...(withAlt ? [switchButton(page, 'alt', panelConfig.altBranch.enabled, ALT_BUTTON, lang)] : []),
      actionButton(page, 'reset', 'reset', ButtonStyle.Secondary, '🔄', lang),
      actionButton(page, 'refresh', 'refresh', ButtonStyle.Secondary, '🔃', lang),
    ]),
    ...(withAlt ? [marginRow(panelConfig.nearMissMarginTenths, lang)] : []),
  ];
}

// The near-miss level dropdown, with the saved level picked.
function marginRow(marginTenths, lang) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(MARGIN_SELECT_ID)
      .setPlaceholder(text('margin.placeholder', lang))
      .addOptions(ALLOWED_NEAR_MISS_MARGIN_TENTHS.map((tenths) => ({
        label: text(`margin.levels.${MARGIN_LEVEL_KEYS[tenths]}.label`, lang),
        description: text(`margin.levels.${MARGIN_LEVEL_KEYS[tenths]}.description`, lang),
        emoji: MARGIN_ICON,
        value: String(tenths),
        default: tenths === marginTenths,
      }))),
  );
}

function resetConfirmRows(page, lang) {
  return [
    new ActionRowBuilder().addComponents(
      actionButton(page, 'reset-confirm', 'resetConfirm', ButtonStyle.Danger, '🔄', lang),
      actionButton(page, 'reset-cancel', 'resetCancel', ButtonStyle.Secondary, '↩️', lang),
    ),
  ];
}

const stateOf = (enabled) => (enabled ? 'on' : 'off');

/**
 * One page of the panel and its buttons, for one read of that list's settings.
 * @param {{enabled: boolean, nearMissMarginTenths?: number, thresholds: Record<string, {brand: number, buffAtk: number, identity: number, identityZ2?: number}>, altBranch?: {enabled: boolean, brand: number, buffAtk: number, identity: number, identityZ2: number}, updatedByUserId: string, updatedAt: Date | null}} panelConfig - normalized settings from the store
 * @param {string} lang - viewer language
 * @param {{confirmReset?: boolean, list?: 'white'|'black'}} [options] - show
 *   the reset question in place of the controls, and the page to draw
 * @returns {{embeds: import('discord.js').EmbedBuilder[], components: ActionRowBuilder[]}}
 */
export function buildWhitelistSupAutoPanel(panelConfig, lang, { confirmReset = false, list = 'white' } = {}) {
  const page = PAGES[list];
  const altBranch = hasAltBranch(page) ? panelConfig.altBranch : null;
  const state = stateOf(panelConfig.enabled);
  const statusParts = [
    `${STATE_ICONS[state]} **${text(`panel.${state}`, lang)}**`,
    ...(altBranch ? [`${ALT_ICON} **${text(`panel.${stateOf(altBranch.enabled)}`, lang)}**`] : []),
  ];
  const lastChange = panelConfig.updatedByUserId
    ? `<@${panelConfig.updatedByUserId}> ${relativeTime(panelConfig.updatedAt)}`.trim()
    : '';
  const rows = tableRows(panelConfig.thresholds);
  const altRow = altBranch && Object.fromEntries(TABLE_KEYS.map((key) => [key, String(altBranch[key])]));
  const widths = buffColumnWidths([...Object.values(rows), altRow].filter(Boolean), TABLE_KEYS);
  const fields = [
    {
      name: `📊 ${text(`${page.texts}.thresholds`, lang)}`,
      value: [
        buffTableHeader(TABLE_KEYS, widths),
        ...SUPPORT_CLASSES.map((className) => classLine(className, rows[className], widths)),
        ...(altRow ? [buffTableRow(ALT_ICON, altRow, TABLE_KEYS, widths)] : []),
      ].join('\n'),
    },
    {
      name: `📌 ${text('panel.notes.name', lang)}`,
      value: text(`${page.texts}.notes.value`, lang, {
        order: buffOrder(lang),
        builds: supportBuildList(),
        z1: buffIcon('identity'),
        z2: buffIcon('identityZ2'),
      }),
    },
    { name: `🕒 ${text('panel.lastChange', lang)}`, value: lastChange },
    {
      name: `⚠️ ${text('reset.title', lang)}`,
      value: confirmReset
        ? text(page.resetText, lang, { defaults: defaultsText(page, lang), altDefaults: altDefaultsText(lang) })
        : '',
    },
  ].filter(({ value }) => value);
  const embed = createArtistEmbed()
    .setTitle(`${page.icon} ${text(`${page.texts}.title`, lang)}`)
    // Both switch states are short, so they share one line.
    .setDescription([statusParts.join(' · '), text(`${page.texts}.summary`, lang)].join('\n'))
    .addFields(fields)
    .setColor([confirmReset && COLORS.warning, panelConfig.enabled && page.onColor, COLORS.muted].find(Boolean));
  return {
    embeds: [embed],
    components: confirmReset ? resetConfirmRows(page, lang) : panelRows(list, panelConfig, lang),
  };
}

/**
 * The form that edits one row of thresholds: a support class (the three shared
 * ones, plus any the class alone has, such as Bard's Identity Z2), or the
 * shared alt branch with every column.
 * @param {string} className - support class the form saves to, or 'alt'
 * @param {{brand: number, buffAtk: number, identity: number, identityZ2?: number}} row - current thresholds, filled in
 * @param {string} lang - viewer language
 * @param {'white'|'black'} [list='white'] - the list the form saves to
 * @returns {ModalBuilder}
 */
export function buildThresholdModal(className, row, lang, list = 'white') {
  const page = PAGES[list];
  return new ModalBuilder()
    .setCustomId(`${MODAL_PREFIX}${page.idPart}${className}`)
    .setTitle(text(page.formTitle, lang, { class: formNameOf(className, lang) }))
    .addLabelComponents(formKeysOf(className).map((key) => new LabelBuilder()
      .setLabel(text(`modal.labels.${fieldKeyOf(className, key)}`, lang))
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId(WHITELIST_SUP_AUTO_IDS.inputs[key])
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(3)
        .setValue(String(row[key])))));
}

function parseThreshold(raw) {
  const trimmed = String(raw ?? '').trim();
  const value = Number(trimmed);
  return THRESHOLD_PATTERN.test(trimmed) && value <= THRESHOLD_MAX ? value : null;
}

/**
 * Read the submitted thresholds. A threshold is a whole number from 0 to 100;
 * the comparison against a log never rounds, so a decimal here would promise a
 * precision the form does not offer.
 * @param {Record<string, string>} raw - submitted text per threshold key
 * @param {readonly string[]} [keys] - the keys the form holds; the three shared ones by default
 * @returns {{thresholds: Record<string, number|null>, invalid: string[]}} parsed values, and the keys that did not parse
 */
export function parseThresholdInputs(raw, keys = THRESHOLD_KEYS) {
  const parsed = keys.map((key) => [key, parseThreshold(raw[key])]);
  return {
    thresholds: Object.fromEntries(parsed),
    invalid: parsed.filter(([, value]) => value === null).map(([key]) => key),
  };
}

/**
 * Build the command, button and form handlers of the panel.
 * @param {object} [deps]
 * @param {Function} [deps.getConfig] - reads the normalized shared config
 * @param {Function} [deps.setEnabled] - saves the on/off switch
 * @param {Function} [deps.setThresholds] - saves one class's thresholds
 * @param {Function} [deps.setAltEnabled] - saves the alt branch switch
 * @param {Function} [deps.setAltThresholds] - saves the alt branch thresholds
 * @param {Function} [deps.setNearMissMargin] - saves the near-miss max gap in tenths
 * @param {Function} [deps.resetThresholds] - restores every class's and the alt branch's defaults
 * @param {Function} [deps.getBlackConfig] - reads the auto-blacklist settings
 * @param {Function} [deps.setBlackEnabled] - saves the auto-blacklist switch
 * @param {Function} [deps.setBlackThresholds] - saves one class's auto-blacklist bars
 * @param {Function} [deps.resetBlackThresholds] - restores the auto-blacklist bars
 * @param {(userId: string) => boolean} [deps.canEdit] - whether the user may change the config
 * @param {(userId: string) => Promise<string>} [deps.getLang] - the user's language
 * @param {string} [deps.ownerGuildId] - the only server the panel answers in
 * @returns {{handleCommand: Function, handleButton: Function, handleModal: Function, handleSelect: Function}}
 */
export function createWhitelistSupAutoHandlers({
  getConfig = getWhitelistSupAutoConfig,
  setEnabled = setWhitelistSupAutoEnabled,
  setThresholds = setSupportClassThresholds,
  setAltEnabled = setWhitelistSupAutoAltEnabled,
  setAltThresholds = setWhitelistSupAutoAltThresholds,
  setNearMissMargin = setWhitelistSupAutoNearMissMargin,
  resetThresholds = resetWhitelistSupAutoThresholds,
  getBlackConfig = getBlacklistSupAutoConfig,
  setBlackEnabled = setBlacklistSupAutoEnabled,
  setBlackThresholds = setBlacklistClassThresholds,
  resetBlackThresholds = resetBlacklistSupAutoThresholds,
  canEdit = isOfficerOrSenior,
  getLang = (userId) => getUserLanguage(userId, { UserPreferenceModel: UserPreference }),
  ownerGuildId = config.ownerGuildId,
} = {}) {
  // Asked on the command and again on every click and form: registering the
  // command in the owner server is not a permission, and a role can be
  // removed while a panel is open.
  const ACCESS_RULES = [
    { key: 'ownerServerOnly', refuses: (interaction) => interaction.guildId !== ownerGuildId },
    { key: 'approverOnly', refuses: (interaction) => !canEdit(interaction.user.id) },
  ];

  // What each page reads and saves.
  const SETTINGS = {
    white: { read: getConfig, setEnabled, setThresholds, reset: resetThresholds },
    black: { read: getBlackConfig, setEnabled: setBlackEnabled, setThresholds: setBlackThresholds, reset: resetBlackThresholds },
  };

  const langOf = (interaction) => getLang(interaction.user.id);

  // Answers a refusal privately and returns true. The rules read memory only,
  // so an allowed click reaches its acknowledgement without a database read.
  async function turnAway(interaction, refuse) {
    const rule = ACCESS_RULES.find(({ refuses }) => refuses(interaction));
    if (!rule) return false;
    await refuse(interaction, { kind: NoticeKind.GUARD, ...text(rule.key, await langOf(interaction)) });
    return true;
  }

  async function showPanel(interaction, readConfig, options) {
    const [panelConfig, lang] = await Promise.all([readConfig(), langOf(interaction)]);
    await editPayload(interaction, buildWhitelistSupAutoPanel(panelConfig, lang, options));
  }

  // Both redraws acknowledge the button first, since a database call can
  // outlast Discord's three-second window.
  async function redraw(interaction, list, options) {
    await deferUpdate(interaction);
    await showPanel(interaction, SETTINGS[list].read, { ...options, list });
  }

  async function saveAndRedraw(interaction, list, save) {
    await deferUpdate(interaction);
    await showPanel(interaction, () => save({ userId: interaction.user.id, userTag: interaction.user.tag }), { list });
  }

  // A submitted form saves to the alt branch or to its class.
  const saveForm = (list, target, thresholds, audit) => (target === ALT_TARGET
    ? setAltThresholds(thresholds, audit)
    : SETTINGS[list].setThresholds(target, thresholds, audit));

  const BUTTON_ACTIONS = {
    // A form cannot follow a deferral, so its two reads run together.
    edit: async (interaction, list, target) => {
      const [panelConfig, lang] = await Promise.all([SETTINGS[list].read(), langOf(interaction)]);
      await interaction.showModal(buildThresholdModal(target, formRowOf(panelConfig, target), lang, list));
    },
    toggle: (interaction, list, target) => saveAndRedraw(interaction, list, (audit) => SETTINGS[list].setEnabled(target === 'on', audit)),
    alt: (interaction, list, target) => saveAndRedraw(interaction, list, (audit) => setAltEnabled(target === 'on', audit)),
    reset: (interaction, list) => redraw(interaction, list, { confirmReset: true }),
    'reset-confirm': (interaction, list) => saveAndRedraw(interaction, list, SETTINGS[list].reset),
    'reset-cancel': (interaction, list) => redraw(interaction, list),
    // Reads the shared settings again, so changes another officer saved show
    // up without running the command again.
    refresh: (interaction, list) => redraw(interaction, list),
    open: (interaction, list, target) => redraw(interaction, target),
  };

  /** Show the panel to an officer or senior in the owner server. */
  async function handleCommand(interaction) {
    await deferEphemeralReply(interaction);
    if (await turnAway(interaction, editAlert)) return;
    await showPanel(interaction, getConfig);
  }

  /** Run the panel button named by the custom id after the access check. */
  async function handleButton(interaction) {
    const { list, rest } = readControlId(interaction.customId, BUTTON_PREFIX);
    const [action, argument] = rest.split(':');
    const accepted = actionArgumentsOf(PAGES[list])[action];
    if (!Object.hasOwn(BUTTON_ACTIONS, action) || (accepted && !accepted.includes(argument))) return;
    if (await turnAway(interaction, replyAlert)) return;
    await BUTTON_ACTIONS[action](interaction, list, argument);
  }

  /** Save a submitted threshold form, or name the fields that did not parse. */
  async function handleModal(interaction) {
    const { list, rest: target } = readControlId(interaction.customId, MODAL_PREFIX);
    if (!PAGES[list].targets.includes(target)) return;
    if (await turnAway(interaction, replyAlert)) return;
    const keys = formKeysOf(target);
    const { thresholds, invalid } = parseThresholdInputs(Object.fromEntries(
      keys.map((key) => [key, interaction.fields.getTextInputValue(WHITELIST_SUP_AUTO_IDS.inputs[key])]),
    ), keys);
    if (invalid.length) {
      const lang = await langOf(interaction);
      const fields = invalid.map((key) => text(`fields.${fieldKeyOf(target, key)}`, lang)).join(', ');
      await replyAlert(interaction, { kind: NoticeKind.INPUT, ...text('invalidInput', lang, { fields }) });
      return;
    }
    await saveAndRedraw(interaction, list, (audit) => saveForm(list, target, thresholds, audit));
  }

  /** Save the near-miss level picked in the dropdown after the access check. */
  async function handleSelect(interaction) {
    if (interaction.customId !== MARGIN_SELECT_ID) return;
    // The value comes from the client, so only a listed level is saved.
    const picked = String(interaction.values?.[0] ?? '');
    const marginTenths = ALLOWED_NEAR_MISS_MARGIN_TENTHS.find((tenths) => String(tenths) === picked);
    if (marginTenths === undefined) return;
    if (await turnAway(interaction, replyAlert)) return;
    await saveAndRedraw(interaction, 'white', (audit) => setNearMissMargin(marginTenths, audit));
  }

  return { handleCommand, handleButton, handleModal, handleSelect };
}

export const {
  handleCommand: handleWhitelistSupAutoCommand,
  handleButton: handleWhitelistSupAutoButton,
  handleModal: handleWhitelistSupAutoModal,
  handleSelect: handleWhitelistSupAutoSelect,
} = createWhitelistSupAutoHandlers();
