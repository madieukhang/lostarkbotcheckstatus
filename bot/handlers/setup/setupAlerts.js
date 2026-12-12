/**
 * handlers/setup/setupAlerts.js
 * Notice cards of /la-setup config: the channel-set result, a refused
 * channel change, cleanup toggles and pin refreshes. Pure builders: they
 * return buildAlertEmbed options and touch no Discord or database state.
 */

import { AlertSeverity, NoticeKind } from '../../utils/alertEmbed.js';
import { t } from '../../services/i18n/index.js';
import { missingPermissionsField } from './setupGuards.js';

function welcomeCleanupLine(outcome, lang) {
  if (!outcome?.cleanupAttempted) return '';
  return outcome.cleanupComplete
    ? `🧹 ${t('dialogue.setup.welcomeCleaned', lang, { count: outcome.cleanupDeleted })}`
    : `⚠️ ${t('dialogue.setup.welcomeCleanupIncomplete', lang, { count: outcome.cleanupDeleted })}`;
}

export function welcomeOutcomeText(outcome, lang) {
  const cleanupLine = welcomeCleanupLine(outcome, lang);
  if (outcome?.pinned && outcome?.persisted) {
    const pinLine = `🎨 ${t('dialogue.setup.welcomePinned', lang)}` +
      (outcome.removedOldCount > 0
        ? ` · ${t('dialogue.setup.welcomeReplaced', lang, { count: outcome.removedOldCount })}`
        : '');
    return [pinLine, cleanupLine].filter(Boolean).join('\n');
  }
  const failureKey = outcome?.hadOwnedWelcomePin
    ? 'dialogue.setup.welcomeFailed'
    : 'dialogue.setup.welcomeCreateFailed';
  return [cleanupLine, `⚠️ ${t(failureKey, lang)}`].filter(Boolean).join('\n');
}

// Per channel purpose: the other purpose a shared channel also serves, and
// the actions that turn this channel's cleanup on and off.
const CHANNEL_SET_PURPOSES = Object.freeze({
  autoCheck: { other: 'notification', cleanupActions: { on: 'cleanup-on', off: 'cleanup-off' } },
  notification: { other: 'autoCheck', cleanupActions: { on: 'notify-cleanup-on', off: 'notify-cleanup-off' } },
});

/**
 * The result card of set-auto-channel and set-notify-channel. The channel
 * opens the description because Discord renders no mention in a title.
 * @param {object} options
 * @param {'autoCheck'|'notification'} options.purpose - which channel was set
 * @param {string} options.channelId - the channel now configured
 * @param {boolean} options.cleanupEnabled - this channel's cleanup setting
 * @param {boolean} options.sharesChannel - the channel also serves the other purpose
 * @param {object} options.welcome - outcome of pinning the channel guide
 * @param {string} options.lang - locale
 * @returns {object} options for buildAlertEmbed
 */
export function buildChannelSetResult({ purpose, channelId, cleanupEnabled, sharesChannel, welcome, lang }) {
  const copy = `dialogue.setup.channelSet.${purpose}`;
  const { other, cleanupActions } = CHANNEL_SET_PURPOSES[purpose];
  const cleanup = cleanupEnabled ? 'on' : 'off';
  const toggle = cleanupEnabled ? 'off' : 'on';
  const guide = [
    t('dialogue.setup.channelSet.pinned', lang),
    welcome.removedOldCount > 0
      ? t('dialogue.setup.welcomeReplaced', lang, { count: welcome.removedOldCount })
      : '',
  ].filter(Boolean).join(' · ');
  return {
    severity: AlertSeverity.SUCCESS,
    title: t(`${copy}.title`, lang),
    description: [
      `📍 <#${channelId}>`,
      t(`${copy}.line`, lang),
      sharesChannel
        ? `⚠️ ${t('dialogue.setup.sameChannelWarning', lang, { other: t(`dialogue.setup.purpose.${other}`, lang) })}`
        : '',
      welcomeCleanupLine(welcome, lang),
    ].filter(Boolean).join('\n'),
    fields: [
      { name: `📌 ${t('dialogue.setup.channelSet.fields.guide', lang)}`, value: guide, inline: true },
      {
        name: `🧹 ${t('dialogue.setup.channelSet.fields.cleanup', lang)}`,
        value: t(`dialogue.setup.channelSet.cleanupState.${cleanup}`, lang),
        inline: true,
      },
      {
        name: `💡 ${t(`dialogue.setup.channelSet.fields.turnCleanup.${toggle}`, lang)}`,
        value: `\`/la-setup config action:${cleanupActions[toggle]}\``,
        inline: true,
      },
    ],
    footer: t(`${copy}.footer.${cleanup}`, lang),
  };
}

// Notice field holding what the pinned-guide refresh did.
export function guideField(outcomeText, lang) {
  return { name: `📌 ${t('dialogue.setup.channelSet.fields.guide', lang)}`, value: outcomeText, inline: false };
}

// A channel change refused because its welcome pin could not be saved.
export function buildChannelNotSetAlert(copyKey, channelId, welcome, lang) {
  return {
    kind: NoticeKind.FAILURE,
    ...t(copyKey, lang, { channel: channelId }),
    fields: [guideField(welcomeOutcomeText(welcome, lang), lang)],
  };
}

// A cleanup toggle is done; it is partial when the pinned guide could not be
// refreshed, and its field shows the guide outcome or the missing permissions.
export function buildCleanupToggleAlert(namespace, enabled, guide, lang) {
  const { title, description, tip } = t(`dialogue.setup.${namespace}.${enabled ? 'enabled' : 'disabled'}`, lang);
  const partial = Boolean(guide) && !guide.complete;
  return {
    kind: partial ? NoticeKind.PARTIAL : NoticeKind.DONE,
    title,
    description: [description, partial ? t(`dialogue.setup.${namespace}.guideNotRefreshed`, lang) : '']
      .filter(Boolean)
      .join(' '),
    tip,
    fields: guide ? [guide.field] : [],
  };
}

// A pin refresh the bot could not start for lack of channel permissions.
export function buildPinRefreshBlockedAlert(namespace, channelId, missing, lang) {
  return {
    kind: NoticeKind.PARTIAL,
    ...t(`dialogue.setup.${namespace}.missingPermissions`, lang, { channel: channelId }),
    fields: [missingPermissionsField(missing, lang)],
  };
}

// A finished pin refresh: done when complete, partial otherwise.
export function buildPinRefreshResultAlert(namespace, { complete, channelId, outcome }, lang) {
  return {
    kind: complete ? NoticeKind.DONE : NoticeKind.PARTIAL,
    ...t(`dialogue.setup.${namespace}.result.${complete ? 'done' : 'partial'}`, lang, { channel: channelId }),
    fields: [guideField(outcome, lang)],
  };
}
