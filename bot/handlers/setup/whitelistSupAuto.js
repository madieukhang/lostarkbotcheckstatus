/**
 * handlers/setup/whitelistSupAuto.js
 * /la-whitelist-sup-auto: the private panel where officers and seniors in the
 * owner server switch support auto-whitelist proposals, the buff photo and the
 * shared alt branch on or off, and edit the Brand / Atk / Identity thresholds
 * of each support class and of the alt branch. Every button and form reads the
 * shared config again, so the panel keeps no session state.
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
  setWhitelistSupAutoAltEnabled,
  setWhitelistSupAutoAltThresholds,
  setWhitelistSupAutoCaptureEvidence,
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

const CLASS_DEFAULTS = buildDefaultSupportThresholds();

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

const EVIDENCE_BUTTON = Object.freeze({
  on: { labelKey: 'evidenceOn', style: ButtonStyle.Secondary, emoji: '📸' },
  off: { labelKey: 'evidenceOff', style: ButtonStyle.Secondary, emoji: '📸' },
});

const ALT_BUTTON = Object.freeze({
  on: { labelKey: 'altOn', style: ButtonStyle.Secondary, emoji: ALT_ICON },
  off: { labelKey: 'altOff', style: ButtonStyle.Secondary, emoji: ALT_ICON },
});

// What a threshold form can save: one support class, or the shared alt branch.
const FORM_TARGETS = Object.freeze([...SUPPORT_CLASSES, ALT_TARGET]);

// The arguments a button action takes. An id outside them is ignored, and so
// is a form naming another target, since a form id comes from the client.
const ACTION_ARGUMENTS = Object.freeze({
  edit: FORM_TARGETS,
  toggle: Object.freeze(['on', 'off']),
  evidence: Object.freeze(['on', 'off']),
  alt: Object.freeze(['on', 'off']),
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

// Every default the reset restores: the shared columns, then each class's own
// extra thresholds named with their class.
function defaultsText(lang) {
  const extras = Object.entries(CLASS_EXTRA_THRESHOLDS).flatMap(([className, extraThresholds]) => extraThresholds
    .map(({ key }) => `${className} ${text(`fields.${key}`, lang)} \`${CLASS_DEFAULTS[className][key]}%\``));
  return [thresholdText(DEFAULT_SUPPORT_THRESHOLDS, lang), ...extras].join(' · ');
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

// A switch button that names the state its click saves.
function switchButton(action, enabled, styles, lang) {
  const target = enabled ? 'off' : 'on';
  const { labelKey, style, emoji } = styles[target];
  return actionButton(`${action}:${target}`, labelKey, style, emoji, lang);
}

// Row 1 edits thresholds (each class, then the alt branch); row 2 holds the
// switches and the panel actions. Each row stays within Discord's five.
function panelRows(panelConfig, lang) {
  return [
    new ActionRowBuilder().addComponents(
      ...SUPPORT_CLASSES.map(classButton),
      actionButton(`edit:${ALT_TARGET}`, 'altEdit', ButtonStyle.Secondary, ALT_ICON, lang),
    ),
    new ActionRowBuilder().addComponents(
      switchButton('toggle', panelConfig.enabled, TOGGLE_BUTTON, lang),
      switchButton('evidence', panelConfig.captureEvidence, EVIDENCE_BUTTON, lang),
      switchButton('alt', panelConfig.altBranch.enabled, ALT_BUTTON, lang),
      actionButton('reset', 'reset', ButtonStyle.Secondary, '🔄', lang),
      actionButton('refresh', 'refresh', ButtonStyle.Secondary, '🔃', lang),
    ),
    marginRow(panelConfig.nearMissMarginTenths, lang),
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

function resetConfirmRows(lang) {
  return [
    new ActionRowBuilder().addComponents(
      actionButton('reset-confirm', 'resetConfirm', ButtonStyle.Danger, '🔄', lang),
      actionButton('reset-cancel', 'resetCancel', ButtonStyle.Secondary, '↩️', lang),
    ),
  ];
}

const stateOf = (enabled) => (enabled ? 'on' : 'off');

/**
 * The panel card and its buttons for one read of the shared config.
 * @param {{enabled: boolean, captureEvidence: boolean, thresholds: Record<string, {brand: number, buffAtk: number, identity: number}>, altBranch: {enabled: boolean, brand: number, buffAtk: number, identity: number, identityZ2: number}, updatedByUserId: string, updatedAt: Date | null}} panelConfig - normalized config from the store
 * @param {string} lang - viewer language
 * @param {{confirmReset?: boolean}} [options] - show the reset question in place of the controls
 * @returns {{embeds: import('discord.js').EmbedBuilder[], components: ActionRowBuilder[]}}
 */
export function buildWhitelistSupAutoPanel(panelConfig, lang, { confirmReset = false } = {}) {
  const state = stateOf(panelConfig.enabled);
  const { icon, color } = STATE_STYLE[state];
  const statusParts = [
    `${icon} **${text(`panel.${state}`, lang)}**`,
    `📸 **${text(`panel.${stateOf(panelConfig.captureEvidence)}`, lang)}**`,
    `${ALT_ICON} **${text(`panel.${stateOf(panelConfig.altBranch.enabled)}`, lang)}**`,
  ];
  const lastChange = panelConfig.updatedByUserId
    ? `<@${panelConfig.updatedByUserId}> ${relativeTime(panelConfig.updatedAt)}`.trim()
    : '';
  const rows = tableRows(panelConfig.thresholds);
  const altRow = Object.fromEntries(TABLE_KEYS.map((key) => [key, String(panelConfig.altBranch[key])]));
  const widths = buffColumnWidths([...Object.values(rows), altRow], TABLE_KEYS);
  const fields = [
    {
      name: `📊 ${text('panel.thresholds', lang)}`,
      value: [
        buffTableHeader(TABLE_KEYS, widths),
        ...SUPPORT_CLASSES.map((className) => classLine(className, rows[className], widths)),
        buffTableRow(ALT_ICON, altRow, TABLE_KEYS, widths),
      ].join('\n'),
    },
    {
      name: `📌 ${text('panel.notes.name', lang)}`,
      value: text('panel.notes.value', lang, {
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
        ? text('reset.description', lang, { defaults: defaultsText(lang), altDefaults: altDefaultsText(lang) })
        : '',
    },
  ].filter(({ value }) => value);
  const embed = createArtistEmbed()
    .setTitle(`✅ ${text('panel.title', lang)}`)
    // The three switch states are short, so they share one line.
    .setDescription([statusParts.join(' · '), text('panel.summary', lang)].join('\n'))
    .addFields(fields)
    .setColor(confirmReset ? COLORS.warning : color);
  return {
    embeds: [embed],
    components: confirmReset ? resetConfirmRows(lang) : panelRows(panelConfig, lang),
  };
}

/**
 * The form that edits one row of thresholds: a support class (the three shared
 * ones, plus any the class alone has, such as Bard's Identity Z2), or the
 * shared alt branch with every column.
 * @param {string} className - support class the form saves to, or 'alt'
 * @param {{brand: number, buffAtk: number, identity: number, identityZ2?: number}} row - current thresholds, filled in
 * @param {string} lang - viewer language
 * @returns {ModalBuilder}
 */
export function buildThresholdModal(className, row, lang) {
  return new ModalBuilder()
    .setCustomId(`${MODAL_PREFIX}${className}`)
    .setTitle(text('modal.title', lang, { class: formNameOf(className, lang) }))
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
 * @param {Function} [deps.setCaptureEvidence] - saves the buff photo switch
 * @param {Function} [deps.setThresholds] - saves one class's thresholds
 * @param {Function} [deps.setAltEnabled] - saves the alt branch switch
 * @param {Function} [deps.setAltThresholds] - saves the alt branch thresholds
 * @param {Function} [deps.resetThresholds] - restores every class's and the alt branch's defaults
 * @param {(userId: string) => boolean} [deps.canEdit] - whether the user may change the config
 * @param {(userId: string) => Promise<string>} [deps.getLang] - the user's language
 * @param {string} [deps.ownerGuildId] - the only server the panel answers in
 * @returns {{handleCommand: Function, handleButton: Function, handleModal: Function}}
 */
export function createWhitelistSupAutoHandlers({
  getConfig = getWhitelistSupAutoConfig,
  setEnabled = setWhitelistSupAutoEnabled,
  setCaptureEvidence = setWhitelistSupAutoCaptureEvidence,
  setThresholds = setSupportClassThresholds,
  setAltEnabled = setWhitelistSupAutoAltEnabled,
  setAltThresholds = setWhitelistSupAutoAltThresholds,
  setNearMissMargin = setWhitelistSupAutoNearMissMargin,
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

  // A submitted form saves to the alt branch or to its class.
  const saveForm = (target, thresholds, audit) => (target === ALT_TARGET
    ? setAltThresholds(thresholds, audit)
    : setThresholds(target, thresholds, audit));

  const BUTTON_ACTIONS = {
    edit: async (interaction, lang, target) => {
      const panelConfig = await getConfig();
      await interaction.showModal(buildThresholdModal(target, formRowOf(panelConfig, target), lang));
    },
    toggle: (interaction, lang, target) => saveAndRedraw(interaction, lang, (audit) => setEnabled(target === 'on', audit)),
    evidence: (interaction, lang, target) => saveAndRedraw(interaction, lang, (audit) => setCaptureEvidence(target === 'on', audit)),
    alt: (interaction, lang, target) => saveAndRedraw(interaction, lang, (audit) => setAltEnabled(target === 'on', audit)),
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
    const target = interaction.customId.slice(MODAL_PREFIX.length);
    if (!FORM_TARGETS.includes(target)) return;
    const lang = await admit(interaction, replyAlert);
    if (!lang) return;
    const keys = formKeysOf(target);
    const { thresholds, invalid } = parseThresholdInputs(Object.fromEntries(
      keys.map((key) => [key, interaction.fields.getTextInputValue(WHITELIST_SUP_AUTO_IDS.inputs[key])]),
    ), keys);
    if (invalid.length) {
      const fields = invalid.map((key) => text(`fields.${fieldKeyOf(target, key)}`, lang)).join(', ');
      await replyAlert(interaction, { kind: NoticeKind.INPUT, ...text('invalidInput', lang, { fields }) });
      return;
    }
    await saveAndRedraw(interaction, lang, (audit) => saveForm(target, thresholds, audit));
  }

  /** Save the near-miss level picked in the dropdown after the access check. */
  async function handleSelect(interaction) {
    if (interaction.customId !== MARGIN_SELECT_ID) return;
    // The value comes from the client, so only a listed level is saved.
    const picked = String(interaction.values?.[0] ?? '');
    const marginTenths = ALLOWED_NEAR_MISS_MARGIN_TENTHS.find((tenths) => String(tenths) === picked);
    if (marginTenths === undefined) return;
    const lang = await admit(interaction, replyAlert);
    if (!lang) return;
    await saveAndRedraw(interaction, lang, (audit) => setNearMissMargin(marginTenths, audit));
  }

  return { handleCommand, handleButton, handleModal, handleSelect };
}

export const {
  handleCommand: handleWhitelistSupAutoCommand,
  handleButton: handleWhitelistSupAutoButton,
  handleModal: handleWhitelistSupAutoModal,
  handleSelect: handleWhitelistSupAutoSelect,
} = createWhitelistSupAutoHandlers();
