/**
 * handlers/list/edit/applyNow.js
 * Auto-apply branch of /la-list edit · taken when the requester is an
 * officer (or otherwise auto-approver). Writes the edited entry to
 * the DB, preserves enrichmentSource + enrichedAt metadata across
 * cross-list moves so a future stale-loop doesn't treat the entry as
 * legacy null, then broadcasts the change.
 */

import { CASE_INSENSITIVE_COLLATION } from '../../../models/collation.js';
import { hasEvidence, resolveDisplayImageUrl } from '../../../utils/imageRehost.js';
import { NoticeKind } from '../../../utils/alertEmbed.js';
import { editAlert, editAlertAfterSavedWrite, editEmbed } from '../../../utils/interactionReplies.js';
import { getInteractionDisplayName, normalizeNameKey } from '../../../utils/names.js';
import { buildScopedListQuery } from '../../../utils/scope.js';
import { t } from '../../../services/i18n/index.js';
import { loadCheckDetailStatMap } from '../check/index.js';
import { moveListEntry } from '../services/moveEntry.js';
import { buildNoteHistoryRows, carryNotesWithEdit, planLatestNoteEdit } from '../notes/entryNotes.js';
import {
  getListContext,
  buildListEditSuccessEmbeds,
} from '../helpers.js';

/**
 * Build the duplicate-check query before a cross-list move. Blacklist moves
 * stay inside the global + editing-guild scope boundary.
 * @param {{name: string}} existing
 * @param {'black'|'white'|'watch'} targetType
 * @param {string} editGuildId
 * @returns {object}
 */
export function buildMovePreflightQuery(existing, targetType, editGuildId) {
  const nameMatch = { $or: [{ name: existing.name }, { allCharacters: existing.name }] };
  return buildScopedListQuery(targetType, nameMatch, editGuildId || '', {
    ownerSeesAll: false,
    includeEmptyServerScope: true,
  });
}

export function resolveMoveImageFields(existing, newImageUrl, newImageRehost) {
  if (!newImageUrl) {
    return {
      imageUrl: existing.imageUrl || '',
      imageMessageId: existing.imageMessageId || '',
      imageChannelId: existing.imageChannelId || '',
      // A database-only image (not archived yet) has no other reference.
      ...(existing.imageSha256 ? { imageSha256: existing.imageSha256 } : {}),
    };
  }
  return resolveUpdatedImageFields(newImageUrl, newImageRehost);
}

function resolveMoveScopeFields({ targetType, newScope, existing, editGuildDefaultScope, editGuildId }) {
  if (targetType !== 'black') return {};
  const existingObj = existing.toObject?.() || existing;
  const scope = newScope || existingObj.scope || editGuildDefaultScope;
  return { scope, guildId: scope === 'server' ? editGuildId : '' };
}

export function buildMovedEntryData({
  existing,
  targetType,
  editGuildId,
  editGuildDefaultScope,
  newReason,
  newRaid,
  newImageUrl,
  newImageRehost,
  newScope,
  additionalNamesParsed,
}) {
  const hasManualAlts = additionalNamesParsed.added.length > 0;
  return {
    name: existing.name,
    nameKey: normalizeNameKey(existing.name),
    reason: newReason || existing.reason,
    raid: newRaid || existing.raid,
    logsUrl: existing.logsUrl,
    ...resolveMoveImageFields(existing, newImageUrl, newImageRehost),
    allCharacters: [
      ...(existing.allCharacters || []),
      ...additionalNamesParsed.added,
    ],
    enrichmentSource: hasManualAlts ? 'manual' : (existing.enrichmentSource ?? null),
    enrichedAt: hasManualAlts ? new Date() : (existing.enrichedAt ?? null),
    addedByUserId: existing.addedByUserId,
    addedByTag: existing.addedByTag,
    addedByDisplayName: existing.addedByDisplayName,
    addedAt: existing.addedAt,
    notes: carryNotesWithEdit(existing, { reason: newReason, raid: newRaid }),
    ...resolveMoveScopeFields({
      targetType,
      newScope,
      existing,
      editGuildDefaultScope,
      editGuildId,
    }),
  };
}

function resolveUpdatedImageFields(newImageUrl, newImageRehost) {
  if (!newImageUrl) return {};
  if (newImageRehost) {
    return {
      imageUrl: '',
      imageMessageId: newImageRehost.messageId,
      imageChannelId: newImageRehost.channelId,
    };
  }
  return { imageUrl: newImageUrl, imageMessageId: '', imageChannelId: '' };
}

export function buildInPlaceUpdatePlan({
  newReason,
  newRaid,
  newImageUrl,
  newImageRehost,
  isScopeChange,
  targetScope,
  editGuildId,
  additionalNamesParsed,
}) {
  const updateFields = {
    ...(newReason ? { reason: newReason } : {}),
    ...(newRaid ? { raid: newRaid } : {}),
    ...resolveUpdatedImageFields(newImageUrl, newImageRehost),
    ...(isScopeChange ? {
      scope: targetScope,
      guildId: targetScope === 'server' ? editGuildId : '',
    } : {}),
  };
  const updateOps = { $set: updateFields };
  if (additionalNamesParsed.added.length > 0) {
    updateOps.$addToSet = { allCharacters: { $each: additionalNamesParsed.added } };
    updateFields.enrichmentSource = 'manual';
    updateFields.enrichedAt = new Date();
  }
  return { updateFields, updateOps };
}

async function sendEditSuccess({
  interaction,
  client,
  entry,
  previousEntry,
  previousType,
  evidenceChanged,
  freshImageUrl = '',
  addedAlts,
  type,
  isMove,
  lang,
}) {
  const [freshDisplayUrl, previousDisplayUrl, statMap] = await Promise.all([
    freshImageUrl || resolveDisplayImageUrl(entry, client),
    // The replaced image is shown once and kept by no entry, so it is never
    // re-posted to the archive.
    evidenceChanged ? resolveDisplayImageUrl(previousEntry, client, { heal: false }) : '',
    loadCheckDetailStatMap(entry),
  ]);
  await editEmbed(
    interaction,
    buildListEditSuccessEmbeds(entry.toObject?.() || entry, {
      type,
      previousType,
      previousEntry,
      freshDisplayUrl,
      previousDisplayUrl,
      hadPreviousEvidence: hasEvidence(previousEntry),
      evidenceChanged,
      addedAlts,
      statMap,
      // Same identity expression as broadcastAppliedEdit.
      editorName: getInteractionDisplayName(interaction),
      isMove,
      lang,
    }),
    { content: null, components: buildNoteHistoryRows(type, entry, lang) }
  );
}

// The write is already committed when the card renders, so a render failure
// must neither read as a failed edit nor skip the broadcast.
async function renderEditSuccess(options) {
  try {
    await sendEditSuccess(options);
  } catch (err) {
    console.warn('[list] Edit success card failed after the write:', err.message);
    await editAlertAfterSavedWrite(options.interaction, t('dialogue.common.savedCardFailed', options.lang));
  }
}

async function applyTypeChange(args) {
  const { model: oldModel } = getListContext(args.currentType);
  const { model: newModel } = getListContext(args.targetType);
  const targetDupe = await newModel.findOne(
    buildMovePreflightQuery(args.existing, args.targetType, args.editGuildId)
  ).collation(CASE_INSENSITIVE_COLLATION).lean();

  if (targetDupe) {
    await editAlert(args.interaction, {
      kind: NoticeKind.INPUT,
      ...t('dialogue.listEdit.moveBlocked', args.lang, { name: args.existing.name }),
    });
    return null;
  }

  let previousEntry;
  const movedEntry = await moveListEntry({
    oldModel, newModel, existing: args.existing,
    buildData: source => {
      previousEntry = source.toObject?.() || { ...source };
      return buildMovedEntryData({ ...args, existing: source });
    },
  });
  await renderEditSuccess({
    interaction: args.interaction,
    client: args.client,
    entry: movedEntry,
    previousEntry,
    previousType: args.currentType,
    evidenceChanged: Boolean(args.newImageUrl),
    freshImageUrl: args.newImageRehost?.messageId === movedEntry.imageMessageId ? (args.newImageRehost?.freshUrl || '') : '',
    addedAlts: args.additionalNamesParsed.added,
    type: args.targetType,
    isMove: true,
    lang: args.lang,
  });
  return movedEntry;
}

function buildEditedEntry(existing, updateFields, additionalNames) {
  const editedEntry = { ...(existing.toObject?.() || existing), ...updateFields };
  if (additionalNames.length === 0) return editedEntry;
  editedEntry.allCharacters = [...(existing.allCharacters || []), ...additionalNames];
  return editedEntry;
}

async function applyInPlaceEdit(args) {
  const { model } = getListContext(args.currentType);
  const { updateFields, updateOps } = buildInPlaceUpdatePlan(args);
  const noteEdit = planLatestNoteEdit(args.existing, { reason: args.newReason, raid: args.newRaid });
  try {
    const write = await model.updateOne(
      { _id: args.existing._id, ...noteEdit.filter },
      { ...updateOps, $set: { ...updateOps.$set, ...noteEdit.set } },
    );
    if (write.matchedCount !== 1) {
      // The note-count filter also misses when a note landed after the
      // read; the edit was meant for the note the editor saw.
      const stillListed = await model.exists({ _id: args.existing._id });
      await editAlert(args.interaction, {
        kind: NoticeKind.EXPIRED,
        ...t(`dialogue.listEdit.${stillListed ? 'entryChanged' : 'originalMissing'}`, args.lang),
      });
      return null;
    }
  } catch (err) {
    if (err.code !== 11000 || !args.isScopeChange) throw err;
    await editAlert(args.interaction, {
      kind: NoticeKind.EXPIRED,
      ...t('dialogue.listEdit.scopeRaced', args.lang),
    });
    return null;
  }

  const editedEntry = buildEditedEntry(
    args.existing,
    updateFields,
    args.additionalNamesParsed.added
  );
  await renderEditSuccess({
    interaction: args.interaction,
    client: args.client,
    entry: editedEntry,
    previousEntry: args.existing,
    previousType: args.currentType,
    evidenceChanged: Boolean(args.newImageUrl),
    freshImageUrl: args.newImageRehost?.messageId === editedEntry.imageMessageId ? (args.newImageRehost?.freshUrl || '') : '',
    addedAlts: args.additionalNamesParsed.added,
    type: args.currentType,
    isMove: false,
    lang: args.lang,
  });
  return editedEntry;
}

// editedEntry is the entry as saved, so the card other servers see lists
// the added alts and the new evidence instead of the pre-edit values. An owner
// editing their own entry tells no one; a server-scoped entry goes to the
// owner server only, as the approval path does.
function broadcastAppliedEdit(args, editedEntry) {
  const finalScope = args.targetType === 'black' ? args.targetScope : 'global';
  if (args.isOwner) return;
  args.broadcastListChange('edited', {
    ...(editedEntry.toObject?.() || editedEntry),
    scope: finalScope,
  }, {
    type: args.targetType,
    guildId: args.interaction.guild.id,
    requestedByDisplayName: getInteractionDisplayName(args.interaction),
    requestedByTag: args.interaction.user.tag,
  }, {
    onlyOwner: finalScope === 'server',
    previousEntry: args.existing,
    previousType: args.currentType,
  }).catch((err) => console.warn('[list] Broadcast failed:', err.message));
}

/**
 * Apply a list-edit immediately (officer auto-approve path).
 * @param {object} args - the edit-flow context bag
 * @param {import('discord.js').Interaction} args.interaction
 * @param {import('discord.js').Client} args.client
 * @param {Function} args.broadcastListChange - guild broadcast
 * @param {object} args.existing - the Mongoose entry being edited
 * @param {'black'|'white'|'watch'} args.currentType
 * @param {string} args.targetType - the destination list type (same as
 *   currentType for in-place edit, different for cross-list move)
 *   · plus the rewritten payload fields (reason, raid, scope, image,
 *   allCharacters, …) and the updater identity.
 * @returns {Promise<void>}
 */
export async function applyListEditNow(rawArgs) {
  const args = { lang: 'en', ...rawArgs };
  const { interaction, isTypeChange, lang } = args;
  try {
    const editedEntry = isTypeChange
      ? await applyTypeChange(args)
      : await applyInPlaceEdit(args);
    if (!editedEntry) return;
    broadcastAppliedEdit(args, editedEntry);
  } catch (err) {
    await editAlert(interaction, {
      kind: NoticeKind.FAILURE,
      ...t('dialogue.listEdit.applyFailed', lang),
      fields: [{ name: t('dialogue.common.fields.details', lang), value: `\`${err.message}\``, inline: false }],
    });
  }
}
