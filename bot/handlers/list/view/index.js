/**
 * handlers/list/view/index.js
 * /la-list view: paginated list browser for blacklist / whitelist /
 * watchlist / trusted. Renders the embed via view/ui.js helpers and
 * wires the pagination buttons + evidence dropdowns.
 */

import config from '../../../config.js';
import { connectDB } from '../../../db.js';
import TrustedUser from '../../../models/TrustedUser.js';
import UserPreference from '../../../models/UserPreference.js';
import { catchListenerErrors, createLatestOnlyQueue } from '../../../utils/async.js';
import { hasEvidence, resolveDisplayImageUrl } from '../../../utils/imageRehost.js';
import { buildAlertEmbed, NoticeKind } from '../../../utils/alertEmbed.js';
import {
  deferReply,
  editAlert,
  editComponents,
  editEmbed,
  replyAlert,
} from '../../../utils/interactionReplies.js';
import {
  getCachedUserLanguage,
  getUserLanguage,
  t,
} from '../../../services/i18n/index.js';
import { decorateListEntry, getListContext, isOfficerOrSenior, parseListEntryRef } from '../helpers.js';
import { buildScopedListQuery } from '../../../utils/scope.js';
import {
  buildEvidenceEmbed,
  buildExpiredComponents,
  buildListPageEmbed,
  buildListViewComponents,
  buildTrustedListEmbed,
} from './ui.js';
import { collectListViewSnapshotNames, loadListViewStatMap } from './pageData.js';
import { buildNoteHistoryRows } from '../notes/entryNotes.js';
import { resetSelectMenu } from '../../../utils/selectMenu.js';

const ITEMS_PER_PAGE = 8;

/** Reload the selected evidence under current guild visibility before resolving its image. */
export async function loadListViewEvidenceEntry(ref, guildId) {
  const parsed = parseListEntryRef(ref);
  if (!parsed) return null;
  const entry = await getListContext(parsed.listType).model.findOne(
    buildScopedListQuery(parsed.listType, { _id: parsed.id }, guildId)
  ).lean();
  return entry ? decorateListEntry(entry, parsed.listType) : null;
}

// Scope narrows only the blacklist, so a global or server filter over every
// list reads the blacklist alone; `all` keeps every list.
function resolveTypes(type, scopeFilter) {
  if (scopeFilter && scopeFilter !== 'all' && type === 'all') return ['black'];
  return type === 'all' ? ['black', 'white', 'watch'] : [type];
}

export function buildBlacklistViewQuery(context) {
  const { isOwnerGuild, scopeFilter, viewGuildId } = context;
  const rules = [
    {
      matches: () => isOwnerGuild && (!scopeFilter || scopeFilter === 'all'),
      build: () => ({}),
    },
    {
      matches: () => scopeFilter === 'global',
      build: () => ({ $or: [{ scope: 'global' }, { scope: { $exists: false } }] }),
    },
    {
      matches: () => scopeFilter === 'server',
      build: () => isOwnerGuild
        ? { scope: 'server' }
        : { scope: 'server', guildId: viewGuildId },
    },
    {
      matches: () => true,
      build: () => ({
        $or: [
          { scope: 'global' },
          { scope: { $exists: false } },
          { scope: 'server', guildId: viewGuildId },
        ],
      }),
    },
  ];
  return rules.find(({ matches }) => matches()).build();
}

function decorateRawEntries(entries, { listType, label, color, icon }) {
  return entries.map((entry) => ({
    ...entry,
    _listType: listType,
    _label: label,
    _color: color,
    _icon: icon,
  }));
}

function resolveTypeQuery(listType, { isOwnerGuild, scopeFilter, viewGuildId }) {
  return listType === 'black' && viewGuildId
    ? buildBlacklistViewQuery({ isOwnerGuild, scopeFilter, viewGuildId })
    : {};
}

/**
 * Load one DB-paginated page of list entries, newest first, without their note
 * history. Single-list views run count + skip/limit in parallel; mixed `all`
 * views count all three lists and fetch only up to `(page + 1) * limit` rows
 * per collection before merge-sorting.
 * @param {object} filters
 * @param {boolean} filters.isOwnerGuild
 * @param {string} [filters.scopeFilter]
 * @param {string} filters.type - `black`, `white`, `watch` or `all`
 * @param {string} [filters.viewGuildId]
 * @param {number} [filters.page=0] - zero-based page index
 * @param {number} [filters.limit=8] - entries per page
 * @param {object} [deps]
 * @param {Function} [deps.resolveListContext]
 * @returns {Promise<{entries: object[], totalCount: number, page: number}>}
 */
export async function loadListPage(
  { isOwnerGuild, scopeFilter, type, viewGuildId, page = 0, limit = ITEMS_PER_PAGE },
  { resolveListContext = getListContext } = {},
) {
  const safePage = Math.max(0, Math.floor(Number(page) || 0));
  const safeLimit = Math.max(1, Math.floor(Number(limit) || ITEMS_PER_PAGE));
  const types = resolveTypes(type, scopeFilter);

  if (types.length === 1) {
    const listType = types[0];
    const ctx = resolveListContext(listType);
    const query = resolveTypeQuery(listType, { isOwnerGuild, scopeFilter, viewGuildId });
    const fetchSlice = (pageIndex) => ctx.model
      .find(query, { notes: 0 })
      .sort({ addedAt: -1 })
      .skip(pageIndex * safeLimit)
      .limit(safeLimit)
      .lean();
    const [totalCount, initialRows] = await Promise.all([
      ctx.model.countDocuments(query),
      fetchSlice(safePage),
    ]);
    if (totalCount === 0) return { entries: [], totalCount: 0, page: 0 };
    const clampedPage = Math.min(safePage, Math.max(0, Math.ceil(totalCount / safeLimit) - 1));
    const rows = clampedPage === safePage ? initialRows : await fetchSlice(clampedPage);
    return {
      entries: decorateRawEntries(rows, { ...ctx, listType }),
      totalCount,
      page: clampedPage,
    };
  }

  const contexts = types.map((listType) => ({
    listType,
    ctx: resolveListContext(listType),
    query: resolveTypeQuery(listType, { isOwnerGuild, scopeFilter, viewGuildId }),
  }));
  const fetchTop = ({ listType, ctx, query }, limit) => ctx.model
    .find(query, { notes: 0 })
    .sort({ addedAt: -1 })
    .limit(limit)
    .lean()
    .then((rows) => decorateRawEntries(rows, { ...ctx, listType }));

  let counts;
  let groups;
  if (safePage === 0) {
    // Page 0 never clamps downward, so overlap counts and the top slice in one round-trip.
    const pairs = await Promise.all(contexts.map((item) => Promise.all([
      item.ctx.model.countDocuments(item.query),
      fetchTop(item, safeLimit),
    ])));
    counts = pairs.map(([count]) => count);
    groups = pairs.map(([, rows]) => rows);
  } else {
    counts = await Promise.all(
      contexts.map(({ ctx, query }) => ctx.model.countDocuments(query)),
    );
  }
  const totalCount = counts.reduce((sum, count) => sum + count, 0);
  if (totalCount === 0) return { entries: [], totalCount: 0, page: 0 };

  const clampedPage = Math.min(safePage, Math.max(0, Math.ceil(totalCount / safeLimit) - 1));
  if (!groups) {
    const needed = (clampedPage + 1) * safeLimit;
    groups = await Promise.all(contexts.map((item, idx) => (
      counts[idx] === 0 ? [] : fetchTop(item, needed)
    )));
  }
  const merged = groups.flat();
  merged.sort((a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0));
  const start = clampedPage * safeLimit;
  return {
    entries: merged.slice(start, start + safeLimit),
    totalCount,
    page: clampedPage,
  };
}

function seedGuildNameCache({ entries, client, isOwnerGuild, guildNameCache = new Map() }) {
  if (!isOwnerGuild) return guildNameCache;
  for (const entry of entries) {
    if (entry.scope !== 'server' || !entry.guildId || guildNameCache.has(entry.guildId)) continue;
    const cachedGuild = client?.guilds?.cache?.get?.(entry.guildId);
    if (cachedGuild?.name) guildNameCache.set(entry.guildId, cachedGuild.name);
  }
  return guildNameCache;
}

function createViewPageSession({
  initialPage,
  initialStatMap,
  filters,
  client,
  lang,
  loadPage,
  loadStatMap,
}) {
  let pageEntries = initialPage.entries;
  let totalEntries = initialPage.totalCount;
  let statMap = initialStatMap;
  let totalPages = Math.max(1, Math.ceil(totalEntries / ITEMS_PER_PAGE));
  let currentPage = initialPage.page;
  const guildNameCache = seedGuildNameCache({
    entries: pageEntries,
    client,
    isOwnerGuild: filters.isOwnerGuild,
  });
  const pageCache = new Map([[currentPage, { entries: pageEntries, statMap }]]);
  let pageLoadSeq = 0;
  let refreshPromise = null;

  async function goToPage(targetPage, { forceRefresh = false } = {}) {
    const boundedTarget = Math.max(0, Math.min(totalPages - 1, targetPage));
    const seq = ++pageLoadSeq;
    if (!forceRefresh && pageCache.has(boundedTarget)) {
      const cached = pageCache.get(boundedTarget);
      currentPage = boundedTarget;
      pageEntries = cached.entries;
      statMap = cached.statMap;
      return;
    }
    const loaded = await loadPage({
      ...filters,
      page: boundedTarget,
      limit: ITEMS_PER_PAGE,
    });
    if (seq !== pageLoadSeq) return;
    const nextStatMap = loaded.entries.length > 0
      ? await loadStatMap({ names: collectListViewSnapshotNames(loaded.entries) })
      : new Map();
    if (seq !== pageLoadSeq) return;
    if (forceRefresh) pageCache.clear();
    totalEntries = loaded.totalCount;
    totalPages = Math.max(1, Math.ceil(totalEntries / ITEMS_PER_PAGE));
    currentPage = loaded.page;
    pageEntries = loaded.entries;
    statMap = nextStatMap;
    pageCache.set(currentPage, { entries: pageEntries, statMap });
    seedGuildNameCache({
      entries: pageEntries,
      client,
      isOwnerGuild: filters.isOwnerGuild,
      guildNameCache,
    });
  }

  function refresh() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = goToPage(currentPage, { forceRefresh: true })
      .then(() => true)
      .finally(() => {
        refreshPromise = null;
      });
    return refreshPromise;
  }

  return {
    get currentPage() { return currentPage; },
    get pageEntries() { return pageEntries; },
    get totalEntries() { return totalEntries; },
    get statMap() { return statMap; },
    goToPage,
    refresh,
    pageOptions: () => ({
      pageEntries,
      totalEntries,
      currentType: filters.type,
      getListContext,
      guildNameCache,
      isOwnerGuild: filters.isOwnerGuild,
      itemsPerPage: ITEMS_PER_PAGE,
      lang,
      page: currentPage,
      statMap,
    }),
    componentOptions: () => ({
      pageEntries,
      itemsPerPage: ITEMS_PER_PAGE,
      lang,
      page: currentPage,
      totalPages,
    }),
  };
}

function createEvidenceCardHandler({
  client,
  lang,
  viewGuildId,
  loadEvidenceEntry,
  resolveImageUrl,
  getStatMap,
}) {
  return async function showEvidenceCard(componentInteraction) {
    if (componentInteraction.values?.[0] === 'none') {
      await resetSelectMenu(componentInteraction, 'listview_evidence');
      return;
    }
    await deferReply(componentInteraction, { ephemeral: true });
    try {
      const entry = await loadEvidenceEntry(componentInteraction.values?.[0], viewGuildId);
      if (!entry) {
        await editAlert(componentInteraction, {
          kind: NoticeKind.EXPIRED,
          ...t('dialogue.check.entryRemoved', lang),
        });
        return;
      }
      // An entry without a screenshot still has a reason, a raid and
      // its tracked alts · the card renders those and says the
      // evidence is missing.
      const displayUrl = hasEvidence(entry)
        ? await resolveImageUrl(entry, client)
        : '';
      await editEmbed(componentInteraction, buildEvidenceEmbed(entry, displayUrl, {
        includeAddedBy: isOfficerOrSenior(componentInteraction.user.id),
        // The typed list view already told the user which collection they
        // opened, so the detail card should spend this slot on new data.
        includeList: false,
        lang,
        statMap: getStatMap(),
      }), { components: buildNoteHistoryRows(entry._listType, entry, lang) });
    } catch (err) {
      console.warn('[list-view] Evidence lookup failed:', err.message);
      await editAlert(componentInteraction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.listView.failed', lang),
        fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
      });
    }
  };
}

/**
 * Build the /la-list view handler bag.
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client - Discord client
 *   that refreshes rehosted evidence URLs when the dropdown asks
 *   for an image past its CDN expiry
 * @returns {{handleListViewCommand: Function}}
 */
export function createViewHandlers({
  client,
  connectDatabase = connectDB,
  loadPage = loadListPage,
  getLanguage = getUserLanguage,
  loadStatMap = loadListViewStatMap,
  loadEvidenceEntry = loadListViewEvidenceEntry,
  resolveImageUrl = resolveDisplayImageUrl,
  now = Date.now,
} = {}) {
  async function handleListViewCommand(interaction) {
    if (!interaction.guild) {
      await deferReply(interaction, { ephemeral: true });
      const lang = getCachedUserLanguage(interaction.user.id);
      await editAlert(interaction, {
        kind: NoticeKind.GUARD,
        ...t('dialogue.common.serverOnly', lang),
      });
      return;
    }

    const startedAt = Number(now());
    await deferReply(interaction);
    const acknowledgedAt = Number(now());
    let lang = getCachedUserLanguage(interaction.user.id);
    const type = interaction.options.getString('type', true);
    const scopeFilter = interaction.options.getString('scope') || '';
    const viewGuildId = interaction.guild.id;
    const isOwnerGuild = viewGuildId === config.ownerGuildId;
    const filters = { isOwnerGuild, scopeFilter, type, viewGuildId };
    const languagePromise = getLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });

    try {
      const fetchInitialData = async () => {
        await connectDatabase();
        if (type === 'trusted') {
          const trustedEntries = await TrustedUser.find({}).sort({ addedAt: -1 }).lean();
          const statMap = trustedEntries.length > 0
            ? await loadStatMap({ names: collectListViewSnapshotNames(trustedEntries) })
            : new Map();
          return { trustedEntries, statMap };
        }
        const firstPage = await loadPage({ ...filters, page: 0, limit: ITEMS_PER_PAGE });
        const statMap = firstPage.entries.length > 0
          ? await loadStatMap({ names: collectListViewSnapshotNames(firstPage.entries) })
          : new Map();
        return { firstPage, statMap };
      };

      const [resolvedLang, initialData] = await Promise.all([
        languagePromise,
        fetchInitialData(),
      ]);
      lang = resolvedLang || lang;

      if (type === 'trusted') {
        const { trustedEntries, statMap } = initialData;
        if (trustedEntries.length === 0) {
          await editAlert(interaction, {
            kind: NoticeKind.EMPTY,
            title: t('listView.trusted.emptyTitle', lang),
            description: t('listView.trusted.emptyDescription', lang),
            tip: t('listView.trusted.emptyTip', lang),
          });
          return;
        }
        await editEmbed(interaction, buildTrustedListEmbed(trustedEntries, lang, statMap));
        console.log(
          `[list-view] rendered type=trusted entries=${trustedEntries.length} snapshots=${statMap.size} ackMs=${acknowledgedAt - startedAt} openMs=${Number(now()) - startedAt}`
        );
        return;
      }

      const buildEmptyCopy = () => {
        const label = type === 'all' ? '' : getListContext(type).label;
        return label
          ? {
            title: t('listView.empty.typedTitle', lang, { label }),
            description: t('listView.empty.typedDescription', lang, { label }),
          }
          : {
            title: t('listView.empty.allTitle', lang),
            description: t('listView.empty.allDescription', lang),
          };
      };

      if (initialData.firstPage.totalCount === 0) {
        await editAlert(interaction, { kind: NoticeKind.EMPTY, ...buildEmptyCopy() });
        return;
      }

      const session = createViewPageSession({
        initialPage: initialData.firstPage,
        initialStatMap: initialData.statMap,
        filters,
        client,
        lang,
        loadPage,
        loadStatMap,
      });

      const firstRenderStartedAt = Number(now());
      const messageFromEdit = await editEmbed(interaction, buildListPageEmbed(session.pageOptions()), {
        components: buildListViewComponents(session.componentOptions()),
      });
      console.log(
        `[list-view] rendered type=${type} entries=${session.totalEntries} pageEntries=${session.pageEntries.length} snapshots=${session.statMap.size} ackMs=${acknowledgedAt - startedAt} firstRenderMs=${Number(now()) - firstRenderStartedAt} openMs=${Number(now()) - startedAt}`
      );

      let collectorEnded = false;
      const renderQueue = createLatestOnlyQueue(async () => {
        if (collectorEnded) return;
        const embed = session.totalEntries === 0
          ? buildAlertEmbed({ kind: NoticeKind.EMPTY, ...buildEmptyCopy() })
          : buildListPageEmbed(session.pageOptions());
        await editEmbed(interaction, embed, {
          components: buildListViewComponents(session.componentOptions()),
        });
      }, {
        onError: (err, labels) => {
          console.warn(
            `[list-view] ${labels.join('+') || 'update'} render failed:`,
            err.message,
          );
        },
      });

      const reply = messageFromEdit?.createMessageComponentCollector
        ? messageFromEdit
        : await interaction.fetchReply();
      const collector = reply.createMessageComponentCollector({ time: 300000 });

      // Acknowledges a page button, applies its change, then redraws. The
      // label names the redraw in a failed-render log.
      const redrawAfter = (label, change) => async (componentInteraction) => {
        await componentInteraction.deferUpdate();
        await change();
        await renderQueue.request(label);
      };

      const showEvidenceCard = createEvidenceCardHandler({
        client,
        lang,
        viewGuildId,
        loadEvidenceEntry,
        resolveImageUrl,
        getStatMap: () => session.statMap,
      });

      const componentHandlers = {
        listview_prev: redrawAfter('pagination', () => session.goToPage(session.currentPage - 1).catch((err) => {
          console.warn('[list] Page load failed:', err.message);
        })),
        listview_next: redrawAfter('pagination', () => session.goToPage(session.currentPage + 1).catch((err) => {
          console.warn('[list] Page load failed:', err.message);
        })),
        listview_refresh: redrawAfter('refresh', () => session.refresh().catch((err) => {
          console.warn('[list] Live view refresh failed:', err.message);
        })),
        listview_evidence: showEvidenceCard,
      };

      collector.on('collect', catchListenerErrors('list-view', async (componentInteraction) => {
        if (componentInteraction.user.id !== interaction.user.id) {
          const clickerLang = await getLanguage(componentInteraction.user.id, { UserPreferenceModel: UserPreference });
          await replyAlert(componentInteraction, {
            kind: NoticeKind.GUARD,
            ...t('dialogue.listView.session', clickerLang),
          });
          return;
        }

        const handleComponent = Object.hasOwn(componentHandlers, componentInteraction.customId)
          ? componentHandlers[componentInteraction.customId]
          : null;
        if (handleComponent) await handleComponent(componentInteraction);
      }));

      collector.on('end', async () => {
        collectorEnded = true;
        await renderQueue.flush();
        await editComponents(interaction, buildExpiredComponents(lang)).catch(() => {});
      });
    } catch (err) {
      console.error('[list] View failed:', err.message);
      lang = (await languagePromise.catch(() => lang)) || lang;
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.listView.failed', lang),
        fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
      });
    }
  }

  return { handleListViewCommand };
}
