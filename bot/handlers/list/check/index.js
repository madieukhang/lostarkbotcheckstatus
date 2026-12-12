import {
  ActionRowBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';

import { connectDB } from '../../../db.js';
import config from '../../../config.js';
import RosterSnapshot from '../../../models/RosterSnapshot.js';
import UserPreference from '../../../models/UserPreference.js';
import { CASE_INSENSITIVE_COLLATION } from '../../../models/collation.js';
import {
  extractNamesFromImage,
  checkNamesAgainstLists,
  formatCheckResults,
  partitionListCheckResultsByVerification,
  OCR_QUEUE_FULL_CODE,
} from '../../../services/list-check/service.js';
import { didListCheckNameChange } from '../../../services/list-check/matchResolution.js';
import { createNameSuggestionContext } from '../../../services/roster/search.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import {
  deferReply,
  editAlert,
  editEmbed,
} from '../../../utils/interactionReplies.js';
import { buildListCheckEmbed } from '../../../utils/listCheckEmbed.js';
import { resolveDisplayImageUrl } from '../../../utils/imageRehost.js';
import { normalizeNameList } from '../../../utils/names.js';
import { ICONS } from '../../../utils/ui.js';
import { getUserLanguage, t, tPick } from '../../../services/i18n/index.js';
import {
  getListContext,
  decorateListEntry,
  isOfficerOrSenior,
  parseListEntryRef,
} from '../helpers.js';
import { buildNoteHistoryRows } from '../notes/entryNotes.js';
import { statMapFromRosterCharacters } from '../trackedAltsRender.js';
import { LIST_VIEW_SNAPSHOT_PROJECTION } from '../view/pageData.js';
import { buildCheckEntryDetailsEmbed } from './ui.js';
import { isAnalysisModeUnavailable } from './mode.js';
import { getUserOcrMode } from '../../../services/list-check/preferences.js';
import { buildScopedListQuery } from '../../../utils/scope.js';
import { resetSelectMenu } from '../../../utils/selectMenu.js';

const DETAIL_LIST_ENTRIES = Object.freeze([
  ['black', 'blackEntry'],
  ['watch', 'watchEntry'],
  ['white', 'whiteEntry'],
]);

function collectListEntriesForDetails(result) {
  return DETAIL_LIST_ENTRIES
    .map(([listType, entryKey]) => ({ entry: result?.[entryKey], listType }))
    .filter(({ entry }) => Boolean(entry));
}

/**
 * Build the auto-check / /la-check details dropdown. Every result backed by
 * a blacklist, watchlist, or whitelist entry is selectable even when the
 * entry has no evidence image. Multi-list matches expose each distinct list
 * entry in severity order (black -> watch -> white), deduplicated by
 * `<listType>:<_id>`. The legacy custom id is kept so already-rendered
 * evidence menus continue to work after deploy.
 */
export function buildAutoCheckEvidenceRow(results, lang = 'en') {
  const candidates = [];
  const seenEntryRefs = new Set();
  for (const result of results) {
    for (const { entry, listType } of collectListEntriesForDetails(result)) {
      const entryRef = `${listType}:${entry._id}`;
      if (seenEntryRefs.has(entryRef)) continue;
      seenEntryRefs.add(entryRef);
      candidates.push({
        result,
        entry,
        listType,
      });
    }
  }
  if (candidates.length === 0) return null;

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('autocheck_evidence')
      .setPlaceholder(`${ICONS.evidence} ${t('listView.navigation.detailsPlaceholder', lang)}`)
      .addOptions(
        candidates.slice(0, 24).map(({ result, entry, listType }) => {
          const ctx = getListContext(listType);
          const name = didListCheckNameChange(result)
            ? `${result.inputName} → ${result.name}`
            : String(result.name || result.inputName || 'Unknown');
          // The closed menu shows only the label, so the note count rides on it.
          const label = entry.noteCount > 1
            ? `${name} · ${t('listView.navigation.noteCount', lang, { count: entry.noteCount })}`
            : name;
          return {
            label: label.slice(0, 100),
            description: (entry.reason || t('listView.navigation.noReason', lang)).slice(0, 100),
            value: `${listType}:${entry._id}`.slice(0, 100),
            emoji: ctx.icon,
          };
        })
      )
      .addOptions({
        label: t('listView.navigation.selectNone', lang),
        value: 'none',
        emoji: '↩️',
      })
  );
}

/**
 * Load cached character stats for an entry's whole roster, for the check
 * detail card, the search evidence card and the edit card. DB-only on
 * purpose: those cards follow a check or a write that already owns
 * enrichment, so rendering them must not trigger another Bible/worker
 * request. A failed read only drops the stat decoration.
 * @param {object} entry - list entry with name and allCharacters
 * @param {{RosterSnapshotModel?: object}} [deps]
 * @returns {Promise<Map<string, object>>} snapshots keyed by normalized name
 */
export async function loadCheckDetailStatMap(entry, {
  RosterSnapshotModel = RosterSnapshot,
} = {}) {
  const names = normalizeNameList([
    entry?.name,
    ...(Array.isArray(entry?.allCharacters) ? entry.allCharacters : []),
  ]);
  if (names.length === 0) return new Map();

  try {
    const snapshots = await RosterSnapshotModel.find({ name: { $in: names } }, LIST_VIEW_SNAPSHOT_PROJECTION)
      .collation(CASE_INSENSITIVE_COLLATION)
      .lean();
    return statMapFromRosterCharacters(snapshots);
  } catch (err) {
    console.warn('[list] Roster snapshot lookup failed (non-fatal):', err.message);
    return new Map();
  }
}

/**
 * Show one list entry's detail card on an acknowledged component
 * interaction. The entry is reloaded under the viewer's guild scope, so an
 * entry removed or moved to another server since the card was sent stays
 * hidden.
 * @param {import('discord.js').MessageComponentInteraction} interaction - already deferred
 * @param {{listType: string, id: string}} ref - a parsed `<listType>:<_id>`
 * @param {{client: import('discord.js').Client, lang: string}} options
 * @returns {Promise<void>}
 */
export async function editWithListEntryDetails(interaction, { listType, id }, { client, lang }) {
  await connectDB();
  const entry = await getListContext(listType).model.findOne(buildScopedListQuery(
    listType,
    { _id: id },
    interaction.guild?.id || interaction.guildId || '',
  )).lean();

  if (!entry) {
    await editAlert(interaction, {
      kind: NoticeKind.EXPIRED,
      ...t('dialogue.check.entryRemoved', lang),
    });
    return;
  }

  const [displayUrl, statMap] = await Promise.all([
    resolveDisplayImageUrl(entry, client),
    loadCheckDetailStatMap(entry),
  ]);
  await editEmbed(interaction, buildCheckEntryDetailsEmbed(decorateListEntry(entry, listType), {
    displayUrl,
    includeAddedBy: isOfficerOrSenior(interaction.user.id),
    lang,
    statMap,
  }), { components: buildNoteHistoryRows(listType, entry, lang) });
}

/**
 * Build the busy notice for a full screenshot queue: the copy under `key`
 * plus a queue field showing every slot taken.
 * @param {string} key - locale key holding the notice's title, description and tip
 * @param {number} limit - queue capacity reported by the rejection
 * @param {string} lang - viewer language
 * @returns {object} buildAlertEmbed options
 */
export function buildQueueFullAlert(key, limit, lang) {
  return {
    kind: NoticeKind.BUSY,
    ...t(key, lang),
    fields: [{ name: t('dialogue.common.fields.queue', lang), value: t('dialogue.check.queueValue', lang, { limit }), inline: true }],
  };
}

function createAutoCheckEvidenceHandler({ client }) {
  return async function handleAutoCheckEvidenceSelect(interaction) {
    const raw = interaction.values?.[0] || '';
    if (raw === 'none') {
      await resetSelectMenu(interaction, 'autocheck_evidence');
      return;
    }
    const parsed = parseListEntryRef(raw);
    await deferReply(interaction, { ephemeral: true });
    const lang = await getUserLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });

    if (!parsed) {
      await editAlert(interaction, {
        kind: NoticeKind.EXPIRED,
        ...t('dialogue.common.selectionLost', lang),
      });
      return;
    }

    await editWithListEntryDetails(interaction, parsed, { client, lang });
  };
}

/** Build screenshot command/details handlers with an injectable OCR boundary. */
export function createCheckHandlers({
  client,
  extractNamesFromImageFn = extractNamesFromImage,
  getUserOcrModeFn = getUserOcrMode,
}) {
  async function handleListCheckCommand(interaction) {
    // Started before the defer so the figure on the card matches the wait
    // the user actually sat through.
    const startedAt = Date.now();
    const image = interaction.options.getAttachment('image', true);
    const requestedMode = interaction.options.getString('mode');
    let names;
    const suggestionContext = createNameSuggestionContext({
      maxNetworkLookups: config.listcheckSuggestionLookupBudget,
    });
    const suggestionCache = suggestionContext.cache;

    await deferReply(interaction);
    const languagePromise = getUserLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });
    let lang;

    // A non-image file can never be read, so it gets the input notice /la-list add
    // uses instead of the OCR failure card and its "retry in a minute" tip. An
    // upload without a contentType still goes to OCR.
    if (image?.contentType && !image.contentType.startsWith('image/')) {
      lang = await languagePromise;
      await editAlert(interaction, {
        kind: NoticeKind.INPUT,
        ...t('dialogue.listAdd.command.invalidImage', lang, { type: image.contentType }),
      });
      return;
    }

    // An explicit or saved analysis request must get the specialized "mode
    // unavailable" notice, not a generic OCR failure after the OCR boundary
    // throws on the empty analysis model chain. Keep mode resolution + OCR
    // overlapped with language loading so slow locale reads never stall OCR.
    const ANALYSIS_MODE_UNAVAILABLE = Symbol('analysis-mode-unavailable');
    try {
      [lang, names] = await Promise.all([
        languagePromise,
        Promise.resolve(requestedMode || getUserOcrModeFn(interaction.user.id))
          .then((mode) => {
            if (isAnalysisModeUnavailable(mode)) return ANALYSIS_MODE_UNAVAILABLE;
            return extractNamesFromImageFn(image, {
              mode,
              refineAmbiguousDiacritics: true,
              suggestionCache,
              suggestionContext,
            });
          }),
      ]);
    } catch (err) {
      lang = await languagePromise;
      if (err?.code === OCR_QUEUE_FULL_CODE) {
        console.warn(`[listcheck] ${err.message} Rejecting /la-check without queuing.`);
        await editAlert(interaction, buildQueueFullAlert('dialogue.check.ocrQueueFull', err.limit, lang));
        return;
      }
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.check.ocrFailed', lang),
        fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
      });
      return;
    }

    if (names === ANALYSIS_MODE_UNAVAILABLE) {
      await editAlert(interaction, {
        kind: NoticeKind.BUSY,
        ...t('dialogue.check.modeUnavailable', lang),
      });
      return;
    }

    if (names.length === 0) {
      await editAlert(interaction, {
        kind: NoticeKind.EMPTY,
        ...t('dialogue.check.noNames', lang),
      });
      return;
    }

    const maxNames = config.listcheckMaxNames;
    const limitedNames = names.slice(0, maxNames);
    await editAlert(interaction, {
      kind: NoticeKind.PROGRESS,
      title: t('dialogue.check.progressTitles.checking', lang),
      description: [
        tPick('dialogue.check.progress', lang, { count: limitedNames.length, word: t(`dialogue.check.${limitedNames.length === 1 ? 'nameOne' : 'nameMany'}`, lang) }),
        limitedNames.length < names.length ? t('dialogue.check.ignored', lang, { count: names.length - limitedNames.length, word: t(`dialogue.check.${names.length - limitedNames.length === 1 ? 'nameOne' : 'nameMany'}`, lang), limit: maxNames }) : null,
      ].filter(Boolean).join('\n'),
    }, { content: null });

    try {
      const checkedResults = await checkNamesAgainstLists(limitedNames, {
        guildId: interaction.guild?.id,
        inputSource: 'ocr',
        suggestionCache,
        suggestionContext,
      });
      const { verified: results, unverified } = partitionListCheckResultsByVerification(
        checkedResults
      );
      if (results.length === 0) {
        await editAlert(interaction, {
          kind: NoticeKind.EMPTY,
          ...t('dialogue.check.noVerifiedNames', lang, { count: unverified.length }),
        });
        return;
      }
      const formattedLines = formatCheckResults(results, lang);

      const { embed } = buildListCheckEmbed({
        results,
        formattedLines,
        limitedNamesCount: limitedNames.length,
        ignoredCount: names.length - limitedNames.length,
        unverifiedCount: unverified.length,
        maxNames,
        mode: 'slash',
        lang,
        elapsedMs: Date.now() - startedAt,
      });

      // Details dropdown · unlike /la-list view's image-only evidence row,
      // this surfaces every list hit so raid / reason / added-by metadata is
      // still reachable when no screenshot was attached to the entry.
      const components = [];
      const evidenceRow = buildAutoCheckEvidenceRow(results, lang);
      if (evidenceRow) components.push(evidenceRow);

      await editEmbed(interaction, embed, { content: '', components });
    } catch (err) {
      console.error('[listcheck] ❌ Check failed:', err.message);
      await editAlert(interaction, {
        kind: NoticeKind.FAILURE,
        ...t('dialogue.check.failed', lang),
        fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
      });
    }
  }

  return {
    handleListCheckCommand,
    handleAutoCheckEvidenceSelect: createAutoCheckEvidenceHandler({ client }),
  };
}
