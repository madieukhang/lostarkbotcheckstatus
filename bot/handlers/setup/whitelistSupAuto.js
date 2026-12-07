/**
 * handlers/setup/whitelistSupAuto.js
 * /la-whitelist-sup-auto: the private panel where officers and seniors in the
 * owner server switch support auto-whitelist proposals on or off and edit the
 * Brand / Atk / Identity thresholds of each support class. Every button and
 * form reads the shared config again, so the panel keeps no session state.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import config from '../../config.js';
import { getClassEmoji } from '../../models/Class.js';
import UserPreference from '../../models/UserPreference.js';
import { getSupportIconEmoji } from '../../models/SupportIcon.js';
import {
  DEFAULT_SUPPORT_THRESHOLDS,
  SUPPORT_CLASSES,
  buildDefaultSupportThresholds,
} from '../../models/WhitelistSupAutoConfig.js';
import { getUserLanguage, t } from '../../services/i18n/index.js';
import { SUPPORT_SPECS_BY_CLASS } from '../../services/whitelist-sup-auto/evaluator.js';
import {
  getWhitelistSupAutoConfig,
  resetWhitelistSupAutoThresholds,
  setSupportClassThresholds,
  setWhitelistSupAutoEnabled,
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

export const WHITELIST_SUP_AUTO_IDS = Object.freeze({
  buttonPrefix: BUTTON_PREFIX,
  modalPrefix: MODAL_PREFIX,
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
  Bard: Object.freeze([{ key: 'identityZ2', iconKey: 'identity_z2', fallback: '🎵' }]),
});
const Z2_ICON = CLASS_EXTRA_THRESHOLDS.Bard[0];
// The table's columns after the shared ones, each with the class that has it.
const EXTRA_COLUMNS = Object.freeze(Object.entries(CLASS_EXTRA_THRESHOLDS)
  .flatMap(([className, extras]) => extras.map((extra) => ({ ...extra, className }))));

// The name a class gives a shared threshold, where it differs from the column
// name: Bard's identity column is Z1, told apart from Z2.
const FIELD_NAME_KEY = Object.freeze({ Bard: Object.freeze({ identity: 'identityZ1' }) });

const CLASS_DEFAULTS = buildDefaultSupportThresholds();

const extraThresholdsOf = (className) => CLASS_EXTRA_THRESHOLDS[className] ?? [];
const formKeysOf = (className) => [...THRESHOLD_KEYS, ...extraThresholdsOf(className).map(({ key }) => key)];
const fieldKeyOf = (className, key) => FIELD_NAME_KEY[className]?.[key] ?? key;
const iconOf = ({ iconKey, fallback }) => getSupportIconEmoji(iconKey) || fallback;
const THRESHOLD_PATTERN = /^\d{1,3}$/;
const THRESHOLD_MAX = 100;

// The header icon of each buff column, shared by every support class: the
// uploaded game icon when the bot has one, else the plain emoji.
const THRESHOLD_ICON = Object.freeze({
  brand: { iconKey: 'brand', fallback: '🎯' },
  buffAtk: { iconKey: 'atk', fallback: '⚔️' },
  identity: { iconKey: 'identity', fallback: '✨' },
});

// An icon is narrower than a value cell, so the header pads each icon on both
// sides to sit above its column: one thin space per digit past the first of
// the column's widest value, and one more after the icon. Measured on a
// Discord desktop screenshot of the panel: without that last space each
// header cell ran about 3 px short of its value cell, so the icons drifted
// left column by column (1.5 px off at Brand, 11 px at Z2).
const HEADER_PAD_STEP = '\u2005';
// The header cell above the class column: an emoji as wide as a class icon.
const HEADER_CORNER = '▪️';

const STATE_STYLE = Object.freeze({
  on: { icon: '🟢', color: COLORS.success },
  off: { icon: '⚪', color: COLORS.muted },
});

// The switch names the state a click saves, so a click on a stale panel
// cannot flip the feature the wrong way.
const TOGGLE_BUTTON = Object.freeze({
  on: { labelKey: 'turnOn', style: ButtonStyle.Success, emoji: '▶️' },
  off: { labelKey: 'turnOff', style: ButtonStyle.Secondary, emoji: '⏸️' },
});

// The arguments a button action takes. An id outside them is ignored, and so
// is a form naming another class, since a form id comes from the client.
const ACTION_ARGUMENTS = Object.freeze({
  edit: SUPPORT_CLASSES,
  toggle: Object.freeze(['on', 'off']),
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

// The table's header line: a corner cell, then one icon per column, each
// padded on both sides to sit above its values.
function thresholdHeader(widths) {
  const columns = [...THRESHOLD_KEYS.map((key) => ({ key, ...THRESHOLD_ICON[key] })), ...EXTRA_COLUMNS];
  const cells = columns.map((column) => {
    const pad = HEADER_PAD_STEP.repeat(widths[column.key] - 1);
    return `${pad}${iconOf(column)}${pad}${HEADER_PAD_STEP}`;
  });
  return [HEADER_CORNER, ...cells].join(' · ');
}

// The digit count of the widest value in each column, over the classes that
// have it. A column pads its narrower values to it, so a table whose values
// are all as wide has no pad.
function columnWidths(thresholds) {
  const widest = (key, classNames) => Math.max(...classNames.map((className) => String(thresholds[className][key]).length));
  return Object.fromEntries([
    ...THRESHOLD_KEYS.map((key) => [key, widest(key, SUPPORT_CLASSES)]),
    ...EXTRA_COLUMNS.map(({ key, className }) => [key, widest(key, [className])]),
  ]);
}

// The thresholds of a row named buff by buff, for text that has no table
// header above it (the reset note).
function thresholdText(row, lang) {
  return THRESHOLD_KEYS.map((key) => `${text(`fields.${key}`, lang)} \`${row[key]}%\``).join(' · ');
}

// Every default the reset restores: the shared columns, then each class's own
// extra thresholds named with their class.
function defaultsText(lang) {
  const extras = Object.entries(CLASS_EXTRA_THRESHOLDS).flatMap(([className, extraThresholds]) => extraThresholds
    .map(({ key }) => `${className} ${text(`fields.${key}`, lang)} \`${CLASS_DEFAULTS[className][key]}%\``));
  return [thresholdText(DEFAULT_SUPPORT_THRESHOLDS, lang), ...extras].join(' · ');
}

// A table row: the class icon, then its values under the header icons. A row
// fills the shared columns and the columns only its class has. The class name
// stands in while the class icon is not uploaded.
function classLine(className, row, widths) {
  const label = getClassEmoji(className) || `**${className}**`;
  // A code span keeps no-break spaces, so a padded value stays right-aligned.
  const cells = formKeysOf(className).map((key) => `\`${String(row[key]).padStart(widths[key], '\u00a0')}%\``);
  return [label, ...cells].join(' · ');
}

// The support build of each class with its icon, or the class icon while the
// build icon is not uploaded.
function supportBuildList() {
  return SUPPORT_CLASSES.map((className) => {
    const icon = getSupportIconEmoji(`build_${className.toLowerCase()}`) || getClassEmoji(className);
    return `${icon ? `${icon} ` : ''}${SUPPORT_SPECS_BY_CLASS[className].join(' / ')}`;
  }).join(', ');
}

function classButton(className) {
  const button = new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}edit:${className}`)
    .setLabel(className)
    .setStyle(ButtonStyle.Secondary);
  const emoji = getClassEmoji(className);
  return emoji ? button.setEmoji(emoji) : button;
}

function actionButton(action, labelKey, style, emoji, lang) {
  return new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${action}`)
    .setLabel(text(`buttons.${labelKey}`, lang))
    .setEmoji(emoji)
    .setStyle(style);
}

function panelRows(enabled, lang) {
  const target = enabled ? 'off' : 'on';
  const toggle = TOGGLE_BUTTON[target];
  return [
    new ActionRowBuilder().addComponents(SUPPORT_CLASSES.map(classButton)),
    new ActionRowBuilder().addComponents(
      actionButton(`toggle:${target}`, toggle.labelKey, toggle.style, toggle.emoji, lang),
      actionButton('reset', 'reset', ButtonStyle.Secondary, '🔄', lang),
      actionButton('refresh', 'refresh', ButtonStyle.Secondary, '🔃', lang),
    ),
  ];
}

function resetConfirmRows(lang) {
  return [
    new ActionRowBuilder().addComponents(
      actionButton('reset-confirm', 'resetConfirm', ButtonStyle.Danger, '🔄', lang),
      actionButton('reset-cancel', 'resetCancel', ButtonStyle.Secondary, '↩️', lang),
    ),
  ];
}

/**
 * The panel card and its buttons for one read of the shared config.
 * @param {{enabled: boolean, thresholds: Record<string, {brand: number, buffAtk: number, identity: number}>, updatedByUserId: string, updatedAt: Date | null}} panelConfig - normalized config from the store
 * @param {string} lang - viewer language
 * @param {{confirmReset?: boolean}} [options] - show the reset question in place of the controls
 * @returns {{embeds: import('discord.js').EmbedBuilder[], components: ActionRowBuilder[]}}
 */
export function buildWhitelistSupAutoPanel(panelConfig, lang, { confirmReset = false } = {}) {
  const state = panelConfig.enabled ? 'on' : 'off';
  const { icon, color } = STATE_STYLE[state];
  const lastChange = panelConfig.updatedByUserId
    ? `<@${panelConfig.updatedByUserId}> ${relativeTime(panelConfig.updatedAt)}`.trim()
    : '';
  const widths = columnWidths(panelConfig.thresholds);
  const fields = [
    {
      name: `📊 ${text('panel.thresholds', lang)}`,
      value: [
        thresholdHeader(widths),
        ...SUPPORT_CLASSES.map((className) => classLine(className, panelConfig.thresholds[className], widths)),
      ].join('\n'),
    },
    {
      name: `📌 ${text('panel.notes.name', lang)}`,
      value: text('panel.notes.value', lang, {
        order: buffOrder(lang),
        builds: supportBuildList(),
        z1: iconOf(THRESHOLD_ICON.identity),
        z2: iconOf(Z2_ICON),
      }),
    },
    { name: `🕒 ${text('panel.lastChange', lang)}`, value: lastChange },
    {
      name: `⚠️ ${text('reset.title', lang)}`,
      value: confirmReset ? text('reset.description', lang, { defaults: defaultsText(lang) }) : '',
    },
  ].filter(({ value }) => value);
  const embed = createArtistEmbed()
    .setTitle(`✅ ${text('panel.title', lang)}`)
    .setDescription(`${icon} **${text(`panel.${state}`, lang)}**\n${text('panel.summary', lang)}`)
    .addFields(fields)
    .setColor(confirmReset ? COLORS.warning : color);
  return {
    embeds: [embed],
    components: confirmReset ? resetConfirmRows(lang) : panelRows(panelConfig.enabled, lang),
  };
}

/**
 * The form that edits the thresholds of one support class: the three shared
 * ones, plus any the class alone has (Bard's Identity Z2).
 * @param {string} className - support class the form saves to
 * @param {{brand: number, buffAtk: number, identity: number, identityZ2?: number}} row - current thresholds, filled in
 * @param {string} lang - viewer language
 * @returns {ModalBuilder}
 */
export function buildThresholdModal(className, row, lang) {
  return new ModalBuilder()
    .setCustomId(`${MODAL_PREFIX}${className}`)
    .setTitle(text('modal.title', lang, { class: className }))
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
 * @param {Function} [deps.resetThresholds] - restores every class's defaults
 * @param {(userId: string) => boolean} [deps.canEdit] - whether the user may change the config
 * @param {(userId: string) => Promise<string>} [deps.getLang] - the user's language
 * @param {string} [deps.ownerGuildId] - the only server the panel answers in
 * @returns {{handleCommand: Function, handleButton: Function, handleModal: Function}}
 */
export function createWhitelistSupAutoHandlers({
  getConfig = getWhitelistSupAutoConfig,
  setEnabled = setWhitelistSupAutoEnabled,
  setThresholds = setSupportClassThresholds,
  resetThresholds = resetWhitelistSupAutoThresholds,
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

  function findRefusal(interaction, lang) {
    const rule = ACCESS_RULES.find(({ refuses }) => refuses(interaction));
    return rule ? { kind: NoticeKind.GUARD, ...text(rule.key, lang) } : null;
  }

  // The caller's language, or null after a refusal was answered privately.
  async function admit(interaction, refuse) {
    const lang = await getLang(interaction.user.id);
    const refusal = findRefusal(interaction, lang);
    if (!refusal) return lang;
    await refuse(interaction, refusal);
    return null;
  }

  // Both redraws acknowledge the button first, since the database call can
  // outlast Discord's three-second window.
  async function redraw(interaction, lang, options) {
    await deferUpdate(interaction);
    await editPayload(interaction, buildWhitelistSupAutoPanel(await getConfig(), lang, options));
  }

  async function saveAndRedraw(interaction, lang, save) {
    await deferUpdate(interaction);
    const saved = await save({ userId: interaction.user.id, userTag: interaction.user.tag });
    await editPayload(interaction, buildWhitelistSupAutoPanel(saved, lang));
  }

  const BUTTON_ACTIONS = {
    edit: async (interaction, lang, className) => {
      const { thresholds } = await getConfig();
      await interaction.showModal(buildThresholdModal(className, thresholds[className], lang));
    },
    toggle: (interaction, lang, target) => saveAndRedraw(interaction, lang, (audit) => setEnabled(target === 'on', audit)),
    reset: (interaction, lang) => redraw(interaction, lang, { confirmReset: true }),
    'reset-confirm': (interaction, lang) => saveAndRedraw(interaction, lang, resetThresholds),
    'reset-cancel': (interaction, lang) => redraw(interaction, lang),
    // Reads the shared config again, so changes another officer saved show up
    // without running the command again.
    refresh: (interaction, lang) => redraw(interaction, lang),
  };

  /** Show the panel to an officer or senior in the owner server. */
  async function handleCommand(interaction) {
    await deferEphemeralReply(interaction);
    const lang = await admit(interaction, editAlert);
    if (!lang) return;
    await editPayload(interaction, buildWhitelistSupAutoPanel(await getConfig(), lang));
  }

  /** Run the panel button named by the custom id after the access check. */
  async function handleButton(interaction) {
    const [action, argument] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
    const accepted = ACTION_ARGUMENTS[action];
    if (!Object.hasOwn(BUTTON_ACTIONS, action) || (accepted && !accepted.includes(argument))) return;
    const lang = await admit(interaction, replyAlert);
    if (!lang) return;
    await BUTTON_ACTIONS[action](interaction, lang, argument);
  }

  /** Save a submitted threshold form, or name the fields that did not parse. */
  async function handleModal(interaction) {
    const className = interaction.customId.slice(MODAL_PREFIX.length);
    if (!SUPPORT_CLASSES.includes(className)) return;
    const lang = await admit(interaction, replyAlert);
    if (!lang) return;
    const keys = formKeysOf(className);
    const { thresholds, invalid } = parseThresholdInputs(Object.fromEntries(
      keys.map((key) => [key, interaction.fields.getTextInputValue(WHITELIST_SUP_AUTO_IDS.inputs[key])]),
    ), keys);
    if (invalid.length) {
      const fields = invalid.map((key) => text(`fields.${fieldKeyOf(className, key)}`, lang)).join(', ');
      await replyAlert(interaction, { kind: NoticeKind.INPUT, ...text('invalidInput', lang, { fields }) });
      return;
    }
    await saveAndRedraw(interaction, lang, (audit) => setThresholds(className, thresholds, audit));
  }

  return { handleCommand, handleButton, handleModal };
}

export const {
  handleCommand: handleWhitelistSupAutoCommand,
  handleButton: handleWhitelistSupAutoButton,
  handleModal: handleWhitelistSupAutoModal,
} = createWhitelistSupAutoHandlers();
