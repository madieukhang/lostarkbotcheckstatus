/**
 * services/help/pages.js
 * The /la-help pages and the menu that opens them. The channel boards offer
 * the same pages, so each thing is explained in one place. This file holds
 * what no language changes: order, icons, command names, who a page is for.
 * The text is `help.*` in the locale files; test/help-pages.test.js holds
 * its length.
 */

import { ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';

import { getHelpIcon, withHelpIcon } from '../../models/HelpIcon.js';
import { createArtistEmbed } from '../../utils/artistVoice.js';
import { COLORS } from '../../utils/ui.js';
import { t } from '../i18n/index.js';

// A page without `command` takes its name from the locale files.
export const HELP_PAGES = Object.freeze({
  check: { icon: 'image', command: '/la-check' },
  roster: { icon: 'roster', command: '/la-roster' },
  search: { icon: 'search', command: '/la-search' },
  evidence: { icon: 'log', command: '/la-evidence' },
  status: { icon: 'pulse', command: '/la-status' },
  list: { icon: 'list', command: '/la-list' },
  form: { icon: 'set', command: '/la-list add-form' },
  multiadd: { icon: 'excel', command: '/la-list multiadd' },
  scope: { icon: 'globe' },
  officer: { icon: 'shield', audience: 'officer' },
  setup: { icon: 'setup', command: '/la-setup config', audience: 'manager' },
  remote: { icon: 'remote', command: '/la-remote', audience: 'senior' },
  syncimages: { icon: 'store', command: '/la-remote action:syncimages', audience: 'senior' },
  autolist: { icon: 'suggest', command: '/la-autolist', audience: 'officer' },
  stats: { icon: 'status', command: '/la-stats · /la-reset', audience: 'senior' },
});

const HELP_GROUPS = Object.freeze([
  { key: 'lookup', pages: ['check', 'roster', 'search', 'evidence', 'status'] },
  { key: 'list', pages: ['list', 'form', 'multiadd', 'scope'] },
  { key: 'officer', pages: ['officer', 'setup'] },
  { key: 'owner', pages: ['remote', 'syncimages', 'autolist', 'stats'], ownerGuildOnly: true },
]);

const HOME = 'home';

const groupsFor = (isOwnerGuild) => HELP_GROUPS.filter((group) => isOwnerGuild || !group.ownerGuildOnly);
const pageName = (key, lang) => HELP_PAGES[key].command || t(`help.pages.${key}.name`, lang);
const asListLine = (line) => (/^\d+\. /.test(line) ? line : `- ${line}`);

function buildHome(lang, isOwnerGuild) {
  return createArtistEmbed()
    .setColor(COLORS.info)
    .setTitle(withHelpIcon(HOME, t('help.home.title', lang)))
    .setDescription(t('help.home.lead', lang))
    .addFields(groupsFor(isOwnerGuild).map((group) => ({
      name: t(`help.groups.${group.key}`, lang),
      value: group.pages
        .map((key) => withHelpIcon(HELP_PAGES[key].icon, `**${pageName(key, lang)}** ${t(`help.pages.${key}.brief`, lang)}`))
        .join('\n'),
    })))
    .setFooter({ text: t('help.home.footer', lang) });
}

function buildPage(key, lang) {
  const { icon, audience } = HELP_PAGES[key];
  const { lead, sample, lines = [], know } = t(`help.pages.${key}`, lang);
  const parts = [
    audience && `-# ${t(`help.audience.${audience}`, lang)}`,
    lead,
    sample && `\`\`\`\n${sample}\n\`\`\``,
    ...lines.map(asListLine),
    know && `-# ${know}`,
  ];
  return createArtistEmbed()
    .setColor(COLORS.info)
    .setTitle(withHelpIcon(icon, pageName(key, lang)))
    .setDescription(parts.filter(Boolean).join('\n'));
}

/**
 * The card of one help page. A key that is unknown, or that belongs to the
 * owner server while asked elsewhere, gives the first page.
 * @param {string|undefined} key - a HELP_PAGES key
 * @param {string} lang
 * @param {boolean} isOwnerGuild
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildHelpEmbed(key, lang, isOwnerGuild) {
  const isOffered = groupsFor(isOwnerGuild).some((group) => group.pages.includes(key));
  return isOffered ? buildPage(key, lang) : buildHome(lang, isOwnerGuild);
}

/**
 * A menu of help pages.
 * @param {object} menu
 * @param {string} menu.customId
 * @param {string} menu.placeholder
 * @param {string[]} menu.pages - HELP_PAGES keys
 * @param {string} menu.lang
 * @param {object[]} [menu.first] - options before the pages
 * @returns {import('discord.js').ActionRowBuilder}
 */
export function buildPageMenu({ customId, placeholder, pages, lang, first = [] }) {
  const options = pages.map((key) => ({
    value: key,
    label: pageName(key, lang),
    description: t(`help.pages.${key}.brief`, lang),
    emoji: getHelpIcon(HELP_PAGES[key].icon) || undefined,
  }));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions([...first, ...options])
  );
}

/**
 * The menu under every /la-help card. The language travels in the custom id,
 * so a card opened with `lang` stays in that language.
 * @param {string} lang
 * @param {boolean} isOwnerGuild
 * @returns {import('discord.js').ActionRowBuilder}
 */
export function buildHelpMenu(lang, isOwnerGuild) {
  return buildPageMenu({
    customId: `la-help:select:${lang}`,
    placeholder: t('help.menu.placeholder', lang),
    pages: groupsFor(isOwnerGuild).flatMap((group) => group.pages),
    lang,
    first: [{
      value: HOME,
      label: t('help.home.title', lang),
      description: t('help.menu.homeBrief', lang),
      emoji: getHelpIcon(HOME) || undefined,
    }],
  });
}
