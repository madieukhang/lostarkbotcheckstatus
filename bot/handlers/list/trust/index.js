import { connectDB } from '../../../db.js';
import Blacklist from '../../../models/Blacklist.js';
import TrustedUser from '../../../models/TrustedUser.js';
import UserPreference from '../../../models/UserPreference.js';
import { CASE_INSENSITIVE_COLLATION } from '../../../models/collation.js';
import {
  buildRosterCharacters,
  findRosterSnapshot,
  saveRosterSnapshotsBestEffort,
  upsertRosterSnapshots,
} from '../../../services/roster/index.js';
import {
  normalizeCharacterName,
  normalizeNameKey,
  normalizeRosterNames,
} from '../../../utils/names.js';
import { buildBlacklistQuery } from '../../../utils/scope.js';
import {
  buildNameRosterQuery,
  pickPreferredListEntry,
} from '../../../utils/listEntryMap.js';
import { buildAlertEmbed, AlertSeverity, NoticeKind } from '../../../utils/alertEmbed.js';
import { deferReply, editAlert, editEmbed, replyAlert } from '../../../utils/interactionReplies.js';
import { COLORS, padInlineRow, relativeTime } from '../../../utils/ui.js';
import { getUserLanguage, t } from '../../../services/i18n/index.js';
import {
  formatLinkedCharacter,
  renderTrackedAltsField,
  statMapFromRosterCharacters,
} from '../trackedAltsRender.js';
import { buildOfficerOnlyAlert, isOfficerOrSenior } from '../helpers.js';

function buildRemovedTrustEmbed(deleted, interaction, lang, record) {
  const addedTimestamp = deleted.addedAt || deleted.createdAt;
  const trustedSince = addedTimestamp
    ? relativeTime(addedTimestamp)
    : t('dialogue.trust.removed.unknown', lang);
  return buildAlertEmbed({
    severity: AlertSeverity.WARNING,
    titleIcon: '',
    color: COLORS.muted,
    title: `🛡️ ${t('dialogue.trust.removed.title', lang, { name: deleted.name })}`,
    description: t('dialogue.trust.removed.description', lang, { name: deleted.name }),
    fields: [
      { name: `🧬 ${t('dialogue.trust.removed.character', lang)}`, value: formatLinkedCharacter(deleted.name, record, { bold: false }), inline: true },
      { name: `📝 ${t('dialogue.trust.removed.reason', lang)}`, value: (deleted.reason || t('dialogue.broadcast.notAvailable', lang)).slice(0, 1024), inline: false },
      { name: `🕐 ${t('dialogue.trust.removed.since', lang)}`, value: trustedSince, inline: true },
      { name: `👤 ${t('dialogue.trust.removed.removedBy', lang)}`, value: interaction.user.tag, inline: false },
    ],
    footer: t('dialogue.trust.removed.footer', lang),
  });
}

async function handleTrustRemoval(interaction, name, lang) {
  const deleted = await TrustedUser.findOneAndDelete(buildNameRosterQuery([name]))
    .collation(CASE_INSENSITIVE_COLLATION);
  if (!deleted) {
    await editAlert(interaction, {
      kind: NoticeKind.EMPTY,
      ...t('dialogue.trust.notTrusted', lang, { name }),
    });
    return;
  }
  await editEmbed(interaction, buildRemovedTrustEmbed(deleted, interaction, lang, await findRosterSnapshot(deleted.name)));
  console.log(`[list] Trusted user removed: ${deleted.name} by ${interaction.user.tag}`);
}

async function replyExistingTrust(interaction, name, existing, lang) {
  await editAlert(interaction, {
    kind: NoticeKind.INPUT,
    title: t('dialogue.trust.already.title', lang),
    description: normalizeNameKey(existing.name) === normalizeNameKey(name)
      ? t('dialogue.trust.already.direct', lang, { name: existing.name })
      : t('dialogue.trust.already.via', lang, { name, matched: existing.name }),
  });
}

async function findRosterTrustConflict(existing, allCharacters) {
  const query = existing
    ? { $and: [buildNameRosterQuery(allCharacters), { _id: { $ne: existing._id } }] }
    : buildNameRosterQuery(allCharacters);
  return TrustedUser.findOne(query).collation(CASE_INSENSITIVE_COLLATION).lean();
}

async function findBlacklistedTrustEntry(guildId, allCharacters) {
  const entries = await Blacklist.find(
    buildBlacklistQuery(buildNameRosterQuery(allCharacters), guildId)
  ).collation(CASE_INSENSITIVE_COLLATION).lean();
  return pickPreferredListEntry(entries, allCharacters, {
    preferServerScope: true,
    preferredGuildId: guildId,
  });
}

async function saveTrustedEntry({ existing, name, reason, allCharacters, rosterResult, rosterKept, interaction }, TrustedUserModel) {
  const source = rosterResult?.hasValidRoster ? 'bible' : 'manual';
  if (!existing) {
    await TrustedUserModel.create({
      name,
      reason,
      allCharacters,
      enrichmentSource: source,
      enrichedAt: new Date(),
      addedByUserId: interaction.user.id,
      addedByTag: interaction.user.tag,
    });
    return;
  }
  if (rosterKept) {
    if (reason) await TrustedUserModel.updateOne({ _id: existing._id }, { $set: { reason } });
    return;
  }
  await TrustedUserModel.updateOne(
    { _id: existing._id },
    { $set: {
      ...(reason ? { reason } : {}),
      allCharacters,
      enrichmentSource: source,
      enrichedAt: new Date(),
    } }
  );
}

/**
 * Save a trusted entry from a trust addition or refresh, then the roster
 * lostark.bible returned for it: list cards read item level and combat score
 * from the roster snapshots, so dropping it would leave them stale. The
 * snapshot save is best effort and a failure there keeps the trusted entry.
 * @param {object} args - the existing entry or null, name, reason,
 *   allCharacters, rosterResult, rosterKept and interaction of the addition
 * @param {{TrustedUserModel?: object, upsertRosterSnapshotsFn?: Function}} [deps] - injectable for tests
 * @returns {Promise<void>}
 */
export async function persistTrustedRoster(args, {
  TrustedUserModel = TrustedUser,
  upsertRosterSnapshotsFn = upsertRosterSnapshots,
} = {}) {
  await saveTrustedEntry(args, TrustedUserModel);
  await saveRosterSnapshotsBestEffort(args.rosterResult?.rosterCharacters, args.name, {
    label: '[list]',
    upsertFn: upsertRosterSnapshotsFn,
  });
}

function buildTrustSuccessFields({ existing, name, reason, allCharacters, rosterResult, rosterKept, interaction, lang }) {
  const statMap = statMapFromRosterCharacters(rosterResult?.rosterCharacters || []);
  const fields = [...padInlineRow([
    {
      name: `🧬 ${t('dialogue.trust.success.character', lang)}`,
      value: formatLinkedCharacter(name, statMap.get(normalizeNameKey(name)), { bold: false }),
      inline: true,
    },
    { name: `👤 ${t(`dialogue.trust.success.${existing ? 'refreshedBy' : 'addedBy'}`, lang)}`, value: interaction.user.tag, inline: true },
  ])];
  fields.push({
    name: `📝 ${t('dialogue.trust.success.reason', lang)}`,
    value: (reason || existing?.reason || t('dialogue.broadcast.notAvailable', lang)).slice(0, 1024),
    inline: false,
  });
  const altsField = renderTrackedAltsField({
    names: allCharacters,
    primaryName: name,
    statMap,
    emptySentinel: `_${t('dialogue.trust.success.onlyCharacter', lang)}_`,
    label: `🧬 ${t('dialogue.trust.success.trackedAlts', lang)}`,
    overflowTemplate: t('dialogue.broadcast.more', lang),
  });
  if (altsField) fields.push(altsField);
  if (rosterKept) {
    fields.push({
      name: `⚠️ ${t('dialogue.trust.success.rosterKept.title', lang)}`,
      value: t('dialogue.trust.success.rosterKept.description', lang),
      inline: false,
    });
  }
  return fields;
}

// A refresh that kept the stored roster did not refresh it, so the title
// says so instead of "Refreshed".
function trustActionKey({ existing, rosterKept }) {
  if (!existing) return 'actionAdded';
  return rosterKept ? 'actionKept' : 'actionRefreshed';
}

function buildTrustSuccessEmbed(args) {
  const { name, lang } = args;
  const actionLabel = t(`dialogue.trust.${trustActionKey(args)}`, lang);
  return buildAlertEmbed({
    severity: AlertSeverity.SUCCESS,
    titleIcon: '',
    color: COLORS.trustedSoft,
    title: `🛡️ ${t('dialogue.trust.success.title', lang, { action: actionLabel, name })}`,
    description: t('dialogue.trust.success.description', lang, { name }),
    fields: buildTrustSuccessFields(args),
    footer: t('dialogue.trust.success.footer', lang),
  });
}

async function handleTrustAddition(interaction, name, reason, lang) {
  const existing = await TrustedUser.findOne(buildNameRosterQuery([name]))
    .collation(CASE_INSENSITIVE_COLLATION)
    .lean();
  if (existing && normalizeNameKey(existing.name) !== normalizeNameKey(name)) {
    await replyExistingTrust(interaction, name, existing, lang);
    return;
  }

  const rosterResult = await buildRosterCharacters(name, { hiddenRosterFallback: true });
  // Only a roster lostark.bible actually listed replaces a stored one: an
  // outage or a hidden roster says nothing about the alts already trusted.
  const rosterKept = Boolean(existing) && rosterResult?.rosterVisibility !== 'visible';
  const listedNames = rosterResult?.hasValidRoster ? rosterResult.allCharacters : [];
  const allCharacters = normalizeRosterNames(name, rosterKept ? existing.allCharacters : listedNames);
  const guildId = interaction.guild?.id || '';
  const [conflict, blacklisted] = await Promise.all([
    findRosterTrustConflict(existing, allCharacters),
    existing ? Promise.resolve(null) : findBlacklistedTrustEntry(guildId, allCharacters),
  ]);
  if (conflict) {
    await replyExistingTrust(interaction, name, conflict, lang);
    return;
  }
  if (blacklisted) {
    await editAlert(interaction, {
      kind: NoticeKind.INPUT,
      ...t('dialogue.trust.blacklisted', lang, { name, matched: blacklisted.name }),
    });
    return;
  }

  await persistTrustedRoster({
    existing,
    name,
    reason,
    allCharacters,
    rosterResult,
    rosterKept,
    interaction,
  });
  await editEmbed(interaction, buildTrustSuccessEmbed({
    existing,
    name,
    reason,
    allCharacters,
    rosterResult,
    rosterKept,
    interaction,
    lang,
  }));
  console.log(`[list] Trusted user added: ${name} by ${interaction.user.tag}`);
}

export function createTrustHandlers() {
  async function handleListTrustCommand(interaction) {
    const userId = interaction.user.id;
    const lang = await getUserLanguage(userId, { UserPreferenceModel: UserPreference });

    if (!isOfficerOrSenior(userId)) {
      await replyAlert(interaction, buildOfficerOnlyAlert('dialogue.trust.officerOnly', lang));
      return;
    }

    const action = interaction.options.getString('action', true);
    const rawName = interaction.options.getString('name', true);
    const name = normalizeCharacterName(rawName);
    const reason = interaction.options.getString('reason') || '';

    await deferReply(interaction);
    await connectDB();

    if (action === 'remove') {
      await handleTrustRemoval(interaction, name, lang);
      return;
    }
    await handleTrustAddition(interaction, name, reason, lang);
  }

  return { handleListTrustCommand };
}
