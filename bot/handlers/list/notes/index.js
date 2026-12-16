/**
 * handlers/list/notes/index.js
 * Button handlers of the note history: opening it, turning its pages and,
 * on a duplicate add card, saving the report as a new note.
 */

import { connectDB } from '../../../db.js';
import UserPreference from '../../../models/UserPreference.js';
import { getUserLanguage, t } from '../../../services/i18n/index.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import { deferEphemeralReply, deferUpdate, editAlert, editEmbed, editPayload, replyAlert } from '../../../utils/interactionReplies.js';
import { normalizeNameKey } from '../../../utils/names.js';
import { buildScopedListQuery } from '../../../utils/scope.js';
import { buildTrustedBlockEmbed, canChangeEntryWithoutApproval, getListContext, isOfficerOrSenior, isRequesterAutoApprover, parseListEntryRef } from '../helpers.js';
import { findTrustedEditConflict } from '../edit/trustedGuard.js';
import { statMapFromRosterCharacters } from '../trackedAltsRender.js';
import { buildNoteAddedPayload } from './addedCard.js';
import { appendEntryNote, listAddedAlts } from './appendNote.js';
import { buildNoteHistoryPayload } from './historyView.js';
import { NOTE_ADD_PREFIX, peekPendingNote, restorePendingNote, takePendingNote } from './pendingNotes.js';

// Why a "save as note" click is refused, keyed by its dialogue.notes copy.
const NOTE_REFUSAL_KINDS = Object.freeze({
  pendingExpired: NoticeKind.EXPIRED,
  notYours: NoticeKind.GUARD,
});

// Guild clicks stay scoped like the check details card. Approver DMs carry no
// guild context, so officers and seniors may open server-scoped duplicates there.
async function loadHistoryEntry(interaction, allowUnscopedDm = false) {
  const [, rawType, rawEntryId, page] = interaction.customId.split(':');
  const ref = parseListEntryRef(`${rawType}:${rawEntryId}`);
  if (!ref) return { type: '', entry: null, page: 0 };
  const { listType: type, id: entryId } = ref;
  await connectDB();
  const guildId = interaction.guild?.id || interaction.guildId || '';
  const query = !guildId && allowUnscopedDm
    ? { _id: entryId }
    : buildScopedListQuery(type, { _id: entryId }, guildId);
  const entry = await getListContext(type).model.findOne(query).lean();
  const parsedPage = Number(page);
  return { type, entry, page: Number.isFinite(parsedPage) ? Math.trunc(parsedPage) : 1 };
}

// Writers are shown only to officers and seniors, so a member cannot read
// who reported them from the history.
async function renderHistory(interaction, lang, showAuthors) {
  const { type, entry, page } = await loadHistoryEntry(interaction, showAuthors);
  if (!entry) {
    await editAlert(interaction, { kind: NoticeKind.EXPIRED, ...t('dialogue.check.entryRemoved', lang) });
    return;
  }
  await editPayload(interaction, buildNoteHistoryPayload({ entry, type, page, lang, showAuthors }));
}

/**
 * @param {object} deps
 * @param {object} deps.services - shared list services (broadcastListChange)
 * @param {Function} [deps.isRequesterAutoApproverFn]
 * @param {Function} [deps.isOfficerOrSeniorFn] - decides who sees note writers
 * @returns {{
 *   handleListNoteHistoryButton: Function,
 *   handleListNotePageButton: Function,
 *   handleListNoteAddButton: Function,
 * }}
 */
export function createNoteHandlers({
  services,
  isRequesterAutoApproverFn = isRequesterAutoApprover,
  isOfficerOrSeniorFn = isOfficerOrSenior,
}) {
  const languageOf = interaction => getUserLanguage(interaction.user.id, { UserPreferenceModel: UserPreference });
  const showsAuthors = interaction => Boolean(isOfficerOrSeniorFn(interaction.user.id));

  async function handleListNoteHistoryButton(interaction) {
    await deferEphemeralReply(interaction);
    await renderHistory(interaction, await languageOf(interaction), showsAuthors(interaction));
  }

  async function handleListNotePageButton(interaction) {
    await deferUpdate(interaction);
    await renderHistory(interaction, await languageOf(interaction), showsAuthors(interaction));
  }

  async function handleListNoteAddButton(interaction) {
    const key = interaction.customId.slice(NOTE_ADD_PREFIX.length + 1);
    const lang = await languageOf(interaction);
    const pending = peekPendingNote(key);
    const refusal = !pending ? 'pendingExpired'
      : pending.payload.requestedByUserId !== interaction.user.id ? 'notYours'
        : null;
    if (refusal) {
      await replyAlert(interaction, { kind: NOTE_REFUSAL_KINDS[refusal], ...t(`dialogue.notes.${refusal}`, lang) });
      return;
    }
    takePendingNote(key);
    const { payload, entryId, rosterNames, rosterCharacters } = pending;
    const { model } = getListContext(payload.type);
    let entry;
    let saved;
    let allowed = true;
    let trustedNow = null;
    // Taken above so a second click cannot save the report twice; given back
    // when the save fails, which the card key on the note makes safe to retry.
    try {
      await deferUpdate(interaction);
      await connectDB();
      entry = await model.findById(entryId).lean();
      // The entry may have changed scope or become trusted since the card was offered.
      allowed = !entry || canChangeEntryWithoutApproval(payload, entry, isRequesterAutoApproverFn);
      if (entry && allowed) {
        trustedNow = await findTrustedEditConflict(entry, [payload.name, ...(rosterNames || [])]);
      }
      saved = entry && allowed && !trustedNow
        ? await appendEntryNote({ model, entry, payload, rosterNames, requestId: key })
        : null;
    } catch (err) {
      restorePendingNote(key, pending);
      throw err;
    }
    if (!allowed) {
      await editAlert(interaction, { kind: NoticeKind.GUARD, ...t('dialogue.notes.needsApproval', lang) }, { components: [] });
      return;
    }
    if (trustedNow) {
      await editEmbed(interaction, buildTrustedBlockEmbed(payload.name, trustedNow.reason, {
        lang,
        record: statMapFromRosterCharacters(rosterCharacters).get(normalizeNameKey(payload.name)),
      }), { components: [] });
      return;
    }
    if (!saved) {
      await editAlert(interaction, { kind: NoticeKind.EXPIRED, ...t('dialogue.approval.flow.originalMissing', lang) }, { components: [] });
      return;
    }
    const addedAlts = listAddedAlts(entry, saved);
    // The note is saved: it is announced first, and a failed card edit after
    // that is logged instead of reported as a failed save.
    services.broadcastListChange('noted', saved, {
      type: payload.type,
      guildId: payload.guildId,
      requestedByDisplayName: payload.requestedByDisplayName,
      requestedByTag: payload.requestedByTag,
    }, {
      // Server-scoped entries announce to the owner server only, as overwrites did.
      onlyOwner: saved.scope === 'server',
      rosterCharacters,
      newAltNames: addedAlts,
    }).catch((err) => console.warn('[list] Broadcast failed:', err.message));
    try {
      await editPayload(interaction, buildNoteAddedPayload({
        entry: saved, type: payload.type, addedAlts, statMap: statMapFromRosterCharacters(rosterCharacters), lang: pending.lang,
      }));
    } catch (err) {
      console.warn('[list] Note saved but its card could not be updated:', err.message);
    }
  }

  return { handleListNoteHistoryButton, handleListNotePageButton, handleListNoteAddButton };
}
