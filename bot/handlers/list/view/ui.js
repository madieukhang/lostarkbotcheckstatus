/**
 * handlers/list/view/ui.js
 * Pure render helpers for /la-list view + the evidence card used by
 * /la-list view, /la-search, /la-evidence, and the approval-flow
 * evidence button. Centralising the embed shape here is what makes
 * those surfaces stay visually consistent.
 *
 * Exports: buildTrustedListEmbed, buildListPageEmbed,
 * buildListViewComponents, buildEvidenceEmbed, buildExpiredComponents.
 * Most helpers are pure embed builders with shared input conventions, so
 * buildEvidenceEmbed is the only function with expanded parameter docs.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} from 'discord.js';
import { createArtistEmbed } from '../../../utils/artistVoice.js';
import { hasEvidence, isLegacyEvidence } from '../../../utils/imageRehost.js';

import { getAddedByDisplay, normalizeNameKey } from '../../../utils/names.js';
import { rosterUrl } from '../../../utils/rosterLink.js';
import { COLORS, ICONS, padInlineRow, relativeTime } from '../../../utils/ui.js';
import { codeSpanText, isSafeLogsUrl, storedText } from '../../../utils/discordText.js';
import { t } from '../../../services/i18n/index.js';
import {
  formatLinkedCharacter,
  formatRosterStatBadges,
  renderTrackedAltsField,
  resolveRosterWorld,
} from '../trackedAltsRender.js';
import { getListContext } from '../helpers.js';
import { appendFieldLine, buildNoteCountLine } from '../notes/entryNotes.js';

const LIST_VIEW_ALT_PREVIEW_LIMIT = 3;
const EMBED_DESCRIPTION_LIMIT = 4096;
const ALT_PREVIEW_FIT_LEVELS = Object.freeze([LIST_VIEW_ALT_PREVIEW_LIMIT, 2, 1, 0]);

function capitalizeLabel(value) {
  const text = String(value || '');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function getListTypeLabel(type, fallback, lang) {
  if (type === 'all') return t('listView.labels.allLists', lang);
  if (!type) return capitalizeLabel(fallback);
  const translated = t(`listView.labels.${type}`, lang);
  return translated === `listView.labels.${type}` ? capitalizeLabel(fallback) : translated;
}

/**
 * Render the meta line that sits under each entry's name. Uses middot
 * separators to match the rest of the embed family. Falsy fields are
 * dropped silently so entries without a reason, raid, or timestamp don't show
 * empty separators.
 */
function buildEntryMetaLine({ entry, lang = 'en' }) {
  const parts = [
    storedText(entry.reason, 80),
    entry.raid ? `\`${codeSpanText(entry.raid)}\`` : '',
    entry.addedAt ? relativeTime(entry.addedAt) : '',
  ].filter(Boolean);
  return parts.length > 0 ? `└ ${parts.join(' · ')}` : '';
}

/**
 * Render the roster (allCharacters) line that sits below the meta
 * line. It summarizes the other characters on the account within the
 * description budget. The entry name is always present in allCharacters
 * and is filtered out because line 1 already displays it. Capped at 3 visible alts with a
 * `+N more` suffix; entries with no alts skip this line entirely.
 *
 * Why compact: /la-list view renders 8 entries per page and Discord's
 * description hard cap is 4096 chars. Showing every alt inline can exceed
 * that budget on deep rosters; the detail view and DM expose the full list.
 */
function pickListViewAlts(entry, limit = LIST_VIEW_ALT_PREVIEW_LIMIT) {
  const safeLimit = Math.max(0, Math.floor(Number(limit) || 0));
  if (safeLimit === 0) return [];
  const primaryKey = normalizeNameKey(entry.name);
  const seen = new Set([primaryKey].filter(Boolean));
  const others = [];
  for (const rawName of entry.allCharacters || []) {
    const name = String(rawName || '').trim();
    const key = normalizeNameKey(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    others.push(name);
    if (others.length >= safeLimit) break;
  }
  return others;
}

function buildEntryRosterLine(
  entry,
  lang = 'en',
  statMap = new Map(),
  previewLimit = LIST_VIEW_ALT_PREVIEW_LIMIT,
) {
  const others = pickListViewAlts(entry, previewLimit);
  if (others.length === 0) return '';
  const totalOthers = new Set(
    (entry.allCharacters || [])
      .map((name) => normalizeNameKey(name))
      .filter((key) => key && key !== normalizeNameKey(entry.name))
  ).size;
  const linked = others.map((name) => (
    formatLinkedCharacter(name, statMap.get(normalizeNameKey(name)), { bold: false })
  ));
  const tail = totalOthers > others.length
    ? ` *${t('listView.meta.more', lang, { count: totalOthers - others.length })}*`
    : '';
  return `   ↳ ${t('listView.meta.alts', lang)}: ${linked.join(', ')}${tail}`;
}

function buildFittingDescription(render, renderMinimal) {
  for (const previewLimit of ALT_PREVIEW_FIT_LEVELS) {
    const description = render({ includeMeta: true, previewLimit });
    if (description.length <= EMBED_DESCRIPTION_LIMIT) return description;
  }

  const headsOnly = render({ includeMeta: false, previewLimit: 0 });
  if (headsOnly.length <= EMBED_DESCRIPTION_LIMIT) return headsOnly;

  // Corrupt or manually inserted overlong names should degrade to short plain
  // rows, never make Discord reject the embed or expose half an emoji token.
  const minimal = renderMinimal();
  if (minimal.length <= EMBED_DESCRIPTION_LIMIT) return minimal;

  const keptLines = [];
  for (const line of minimal.split('\n')) {
    const candidate = [...keptLines, line, '…'].join('\n');
    if (candidate.length > EMBED_DESCRIPTION_LIMIT) break;
    keptLines.push(line);
  }
  return [...keptLines, '…'].join('\n');
}

function compactPlainName(value) {
  return String(value || 'Unknown')
    .replace(/[\r\n`*_~|\\]/gu, '')
    .trim()
    .slice(0, 40) || 'Unknown';
}

export function buildTrustedListEmbed(entries, lang = 'en', statMap = new Map()) {
  const description = buildFittingDescription(
    ({ includeMeta, previewLimit }) => entries.map((entry) => {
      const head = formatLinkedCharacter(
        entry.name,
        statMap.get(normalizeNameKey(entry.name)),
      );
      const meta = includeMeta ? buildEntryMetaLine({ entry, lang }) : '';
      const rosterLine = buildEntryRosterLine(entry, lang, statMap, previewLimit);
      return [head, meta, rosterLine].filter(Boolean).join('\n');
    }).join('\n\n'),
    () => entries.map((entry) => `**${compactPlainName(entry.name)}**`).join('\n'),
  );

  // Count rides the title (matches the list-page card); the footer keeps
  // the "what trusted means" reminder + the manage hint.
  return createArtistEmbed()
    .setTitle(`${ICONS.shield} ${t('listView.trusted.title', lang)} · ${entries.length}`)
    .setDescription(description)
    .setColor(COLORS.trustedSoft)
    .setFooter({
      text: t('listView.trusted.footer', lang),
    })
    .setTimestamp();
}

export function buildListPageEmbed(options) {
  const {
    allEntries = [],
    pageEntries: providedPageEntries = null,
    totalEntries = null,
    currentType,
    getListContext,
    guildNameCache,
    isOwnerGuild,
    itemsPerPage,
    lang = 'en',
    page,
    statMap = new Map(),
  } = options;
  const start = page * itemsPerPage;
  const pageEntries = Array.isArray(providedPageEntries)
    ? providedPageEntries
    : allEntries.slice(start, start + itemsPerPage);
  const totalCount = Number.isInteger(totalEntries) ? totalEntries : allEntries.length;

  const renderDescription = ({ includeMeta, previewLimit }) => {
    // Empty lines separate complete entry blocks. When rich alt rows exceed
    // Discord's budget, every row steps down to 2, 1, then 0 preview alts;
    // no arbitrary string slice can cut through an emoji or Markdown link.
    return pageEntries.map((entry, index) => {
      let scopeTag = '';
      if (entry.scope === 'server') {
        if (isOwnerGuild && entry.guildId) {
          const guildName = codeSpanText(guildNameCache.get(entry.guildId) || entry.guildId);
          scopeTag = ` \`[${t('listView.scope.localWithGuild', lang, { guildName })}]\``;
        } else {
          scopeTag = ` \`[${t('listView.scope.local', lang)}]\``;
        }
      }
      const linkedName = formatLinkedCharacter(
        entry.name,
        statMap.get(normalizeNameKey(entry.name)),
      );
      // A typed view already names and color-codes its list in the title. Keep
      // the row marker only in the mixed view, where it carries real meaning.
      const listMarker = currentType === 'all' ? `${entry._icon} ` : '';
      const head = `\`${String(start + index + 1).padStart(2, ' ')}\` ${listMarker}${linkedName}${scopeTag}`;
      const meta = includeMeta ? buildEntryMetaLine({ entry, lang }) : '';
      const rosterLine = buildEntryRosterLine(entry, lang, statMap, previewLimit);
      return [head, meta, rosterLine].filter(Boolean).join('\n');
    }).join('\n\n');
  };

  const ctx = currentType === 'all' ? null : getListContext(currentType);
  const labelCap = getListTypeLabel(currentType, ctx?.label, lang);
  const titleIcon = ctx?.icon || ICONS.search;

  // Count stays in the title and page context stays in the controls below;
  // repeating either above the rows only delays the information requested.
  const description = buildFittingDescription(
    renderDescription,
    () => pageEntries.map((entry, index) => {
      const listMarker = currentType === 'all' ? `${entry._icon} ` : '';
      return `\`${String(start + index + 1).padStart(2, ' ')}\` ${listMarker}**${compactPlainName(entry.name)}**`;
    }).join('\n'),
  );

  return createArtistEmbed()
    .setTitle(`${titleIcon} ${labelCap} · ${totalCount} ${t('listView.summary.entries', lang, { count: totalCount })}`)
    .setDescription(description)
    .setColor(currentType === 'all' ? COLORS.info : ctx.color)
    .setFooter({
      text: `${ICONS.refresh} ${t('listView.summary.footer', lang)}`,
    })
    .setTimestamp();
}

/**
 * Build pagination controls and, when available, an evidence selector for the
 * current list page.
 * @param {object} options
 * @param {Array<object>} options.allEntries - complete filtered list
 * @param {number} options.itemsPerPage - page size used by the matching embed
 * @param {string} [options.lang='en'] - translation locale
 * @param {number} options.page - zero-based page index
 * @param {number} options.totalPages - total page count
 * @returns {ActionRowBuilder[]} Discord component rows
 */
export function buildListViewComponents({
  allEntries = [],
  pageEntries: providedPageEntries = null,
  itemsPerPage,
  lang = 'en',
  page,
  totalPages,
}) {
  const rows = [];
  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('listview_prev')
        .setLabel(t('common.pagination.previous', lang))
        .setEmoji(ICONS.prev)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId('listview_page_indicator')
        .setLabel(`${page + 1} / ${totalPages}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId('listview_next')
        .setLabel(t('common.pagination.next', lang))
        .setEmoji(ICONS.next)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= totalPages - 1),
      new ButtonBuilder()
        .setCustomId('listview_refresh')
        .setLabel(t('listView.navigation.refresh', lang))
        .setEmoji(ICONS.refresh)
        .setStyle(ButtonStyle.Secondary)
    )
  );

  const start = page * itemsPerPage;
  const pageEntries = Array.isArray(providedPageEntries)
    ? providedPageEntries
    : allEntries.slice(start, start + itemsPerPage);
  // Stable references preserve the selected report if a refresh reorders rows
  // before Discord delivers an already-issued evidence interaction.
  const withImages = pageEntries.filter(hasEvidence);

  if (withImages.length > 0) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('listview_evidence')
          .setPlaceholder(`${ICONS.evidence} ${t('listView.navigation.evidencePlaceholder', lang)}`)
          .addOptions(
            withImages.slice(0, 24).map(entry => ({
              label: entry.name,
              description: (entry.reason || t('listView.navigation.noReason', lang)).slice(0, 100),
              value: `${entry._listType}:${entry._id}`,
              emoji: entry._icon,
            }))
          )
          .addOptions({ label: t('listView.navigation.selectNone', lang), value: 'none', emoji: '↩️' })
      )
    );
  }

  return rows;
}

function buildEvidenceInlineMeta(entry, snapshot, {
  includeAddedBy,
  includeList,
  lang,
  statMap,
}) {
  const itemLevel = Number(String(snapshot?.itemLevel ?? '').replace(/,/g, ''));
  const { combatPower } = formatRosterStatBadges(snapshot);
  const addedByDisplay = getAddedByDisplay(entry);
  // Read across the roster, not just this character's own row · the
  // server belongs to the roster, so a sibling answers for a name whose
  // snapshot predates the field. See resolveRosterWorld.
  const world = resolveRosterWorld(entry, statMap);
  const inlineMeta = [
    entry.raid
      ? { name: t('listView.evidence.raid', lang), value: `\`${codeSpanText(entry.raid)}\``, inline: true }
      : null,
    // When /la-list view already establishes the selected list before this
    // detail opens, repeating the list adds no information.
    includeList ? {
      name: t('listView.evidence.list', lang),
      value: getListTypeLabel(entry._listType, entry._label, lang),
      inline: true,
    } : null,
    // ilvl and CP only appear when the caller supplied a stat snapshot.
    // Rendering them as "N/A" would cost two slots on every surface that
    // has no roster data to give, which is most of them.
    combatPower
      ? { name: t('listView.evidence.combatPower', lang), value: combatPower, inline: true }
      : null,
    Number.isFinite(itemLevel) && itemLevel > 0
      ? { name: t('listView.evidence.itemLevel', lang), value: `\`${itemLevel.toFixed(2)}\``, inline: true }
      : null,
    entry.addedAt
      ? { name: t('listView.evidence.added', lang), value: relativeTime(entry.addedAt), inline: true }
      : null,
    includeAddedBy && addedByDisplay
      ? { name: t('listView.evidence.addedBy', lang), value: addedByDisplay, inline: true }
      : null,
    world
      ? { name: t('listView.evidence.server', lang), value: `\`${world}\``, inline: true }
      : null,
  ].filter(Boolean);
  return padInlineRow(inlineMeta);
}

function buildEvidenceFields(entry, snapshot, {
  includeAddedBy,
  includeList,
  lang,
  statMap,
}) {
  const fields = [
    { name: t('listView.evidence.reason', lang), value: appendFieldLine(storedText(entry.reason || 'N/A', 1024), buildNoteCountLine(entry, lang)), inline: false },
    ...buildEvidenceInlineMeta(entry, snapshot, {
      includeAddedBy,
      includeList,
      lang,
      statMap,
    }),
  ];

  // The full roster, primary included · the same list the broadcast card
  // renders (buildTrackedAltsField), so this card agrees with the roster
  // card printed right below it.
  const altsField = renderTrackedAltsField({
    names: entry.allCharacters,
    primaryName: entry.name,
    statMap,
    includePrimary: true,
    emptySentinel: t('listView.evidence.onlyThisCharacter', lang),
    label: `🧬 ${t('dialogue.broadcast.fields.trackedRosters', lang)}`,
    overflowTemplate: t('dialogue.broadcast.more', lang),
  });
  return [...fields, altsField].filter(Boolean);
}

function applyEvidenceMedia(embed, entry, displayUrl, { lang }) {
  if (displayUrl) {
    // A heading for the image, so it does not run straight on from the
    // roster list above it.
    embed.addFields({
      name: t('listView.evidence.attached', lang),
      value: t('listView.evidence.caption', lang, { url: displayUrl }),
      inline: false,
    });
    embed.setImage(displayUrl);
    return;
  }

  const evidenceMessage = hasEvidence(entry)
    ? t(`listView.evidence.${isLegacyEvidence(entry) ? 'legacyGone' : 'unavailable'}`, lang)
    : t('listView.evidence.noImage', lang);
  embed.addFields({
    name: `${ICONS.warn} ${t('listView.evidence.evidence', lang)}`,
    value: evidenceMessage,
    inline: false,
  });
}

/**
 * Detail card for a single list entry, shared by the /la-list view evidence
 * dropdown, /la-evidence and the approval request's evidence button. Layout,
 * top to bottom:
 *
 *   1. Title bar    - list-icon + entry name + bible-link via setURL
 *   2. Reason field - full reason text (1024 char cap)
 *   3. Inline meta  - Raid · List · CP · ilvl · Added · Added by · Server,
 *                     with List omitted when the caller already establishes it,
 *                     padded with zero-width spacers to whole 3-up rows
 *   4. Roster field - tracked rosters, the entry's own name first
 *   5. Evidence     - image, expired warning, or an explicit not-attached note
 *   6. Logs (optional)
 *
 * `statMap` (lowercase name -> `{ className, itemLevel, combatScore }`,
 * built by statMapFromRosterCharacters or a RosterSnapshot query) is what
 * turns the alt rows from bare links into class + ilvl + CP rows and fills
 * the ilvl / CP slots. It is optional: a caller with no roster data in hand
 * gets the card without those slots rather than a grid of "N/A".
 * @param {object} entry - list entry decorated with `_icon` and `_color`
 * @param {string|null} displayUrl - resolved evidence image URL, or null
 * @param {object} [options]
 * @param {boolean} [options.includeAddedBy=false]
 * @param {boolean} [options.includeList=true]
 * @param {string} [options.lang='en']
 * @param {Map<string, object>} [options.statMap]
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildEvidenceEmbed(entry, displayUrl, {
  includeAddedBy = false,
  includeList = true,
  lang = 'en',
  statMap = new Map(),
} = {}) {
  const snapshot = statMap.get(normalizeNameKey(entry.name)) || null;
  const fields = buildEvidenceFields(entry, snapshot, {
    includeAddedBy,
    includeList,
    lang,
    statMap,
  });

  const embed = createArtistEmbed()
    .setTitle(`${entry._icon} ${entry.name}`)
    .setURL(rosterUrl(entry.name))
    .addFields(fields)
    .setColor(entry._color)
    .setTimestamp(entry.addedAt ? new Date(entry.addedAt) : undefined);
  applyEvidenceMedia(embed, entry, displayUrl, { lang });

  // A link that could end the masked link early is not shown at all.
  if (isSafeLogsUrl(entry.logsUrl)) {
    embed.addFields({
      name: t('listView.evidence.logs', lang),
      value: `[${t('listView.evidence.viewLogs', lang)}](${entry.logsUrl})`,
      inline: false,
    });
  }

  return embed;
}

export function buildExpiredComponents(lang = 'en') {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('listview_prev_disabled')
        .setLabel(t('common.pagination.previous', lang))
        .setEmoji(ICONS.prev)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId('listview_expired')
        .setLabel(t('listView.navigation.expired', lang))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId('listview_next_disabled')
        .setLabel(t('common.pagination.next', lang))
        .setEmoji(ICONS.next)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
    ),
  ];
}
