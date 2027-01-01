/**
 * listCheckEmbed.js
 *
 * The result card of a list check. `/la-check` and the passive auto-check
 * (`handlers/list/auto-check.js`) both build it here, so the two look alike.
 *
 * Layout:
 *   [author]  📸 result of a screenshot, or 🔎 result of typed names
 *   [rows]    ⛔ Name · reason · [raid]
 *             ❓ Name
 *   [footer]  how long it took, when measured
 *
 * The rows carry status and reason, so nothing repeats them as a count.
 * Color follows the strongest outcome present: any blacklist hit is red, any
 * watch yellow, else white or trusted green, else blurple.
 */

import { createArtistEmbed } from './artistVoice.js';
import { t, tPick } from '../services/i18n/index.js';
import { groupListCheckResults } from '../services/list-check/displayGroups.js';
import { COLORS } from './ui.js';
import { cutText } from './textCut.js';

function countListCheckStates(results) {
  const counts = {
    black: 0,
    watch: 0,
    white: 0,
    trusted: 0,
    notListed: 0,
  };
  for (const group of groupListCheckResults(results)) {
    counts[group.status] += 1;
  }
  return counts;
}

const LIST_CHECK_COLOR_RULES = [
  { matches: ({ black }) => black > 0, color: COLORS.danger },
  { matches: ({ watch }) => watch > 0, color: COLORS.warning },
  { matches: ({ white, trusted }) => white > 0 || trusted > 0, color: COLORS.success },
  { matches: () => true, color: COLORS.info },
];

function buildResultNotes({ ignoredCount, unverifiedCount, maxNames, lang }) {
  const countKey = ignoredCount === 1 ? 'nameOne' : 'nameMany';
  const notes = [
    ignoredCount > 0
      ? t('dialogue.check.embed.ignored', lang, {
          count: ignoredCount,
          word: t(`dialogue.check.${countKey}`, lang),
          limit: maxNames ?? t('dialogue.check.embed.configured', lang),
        })
      : '',
    unverifiedCount > 0
      ? t('dialogue.check.embed.unverified', lang, { count: unverifiedCount })
      : '',
  ].filter(Boolean);
  return notes.length > 0
    ? `\n\n${notes.map((note) => `*${note}*`).join('\n')}`
    : '';
}

// Same shape as the cleanup notice's volume buckets: the tone scales with
// the number rather than one line covering every case.
const ELAPSED_TONE_RULES = [
  { maxSeconds: 6, key: 'elapsedQuick' },
  { maxSeconds: 20, key: 'elapsedSteady' },
  { maxSeconds: Number.POSITIVE_INFINITY, key: 'elapsedSlow' },
];

/**
 * How long the check took, as the reader experienced it: one spoken line whose
 * tone follows the wait. One decimal, since 4.2s and 4.24s are the same wait.
 *
 * @param {number|null} elapsedMs - measured by the caller, null to omit
 * @param {string} lang - locale for the pool
 * @returns {string} the line, or '' when no measurement was passed
 */
function buildElapsedNotice(elapsedMs, lang) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return '';
  const seconds = elapsedMs / 1000;
  const { key } = ELAPSED_TONE_RULES.find((rule) => seconds <= rule.maxSeconds);
  return tPick(`dialogue.check.embed.${key}`, lang, { seconds: seconds.toFixed(1) });
}

/**
 * @typedef ListCheckRender
 * @property {EmbedBuilder} embed
 * @property {{black:number, watch:number, white:number, trusted:number, notListed:number}} counts
 */

/**
 * @param {Object} options
 * @param {Array<object>} options.results - Output from checkNamesAgainstLists
 * @param {Array<string>} options.formattedLines - Output from formatCheckResults (display lines, sorted by priority)
 * @param {number} [options.ignoredCount=0] - Names dropped by per-message cap
 * @param {number} [options.unverifiedCount=0] - OCR/text candidates rejected
 *   because neither Bible/snapshot nor a Mongo list record confirmed them
 * @param {number} [options.maxNames] - The cap value, used in the "ignored" note
 * @param {string} [options.lang='en'] - locale of the card
 * @param {number|null} [options.elapsedMs=null] - wall-clock time of the check
 * @returns {ListCheckRender}
 */
export function buildListCheckEmbed({
  results,
  formattedLines,
  ignoredCount = 0,
  unverifiedCount = 0,
  maxNames,
  lang = 'en',
  elapsedMs = null,
}) {
  const counts = countListCheckStates(results);
  const isImageCheck = results.some((result) => result.inputSource === 'ocr');
  const resultNotes = buildResultNotes({ ignoredCount, unverifiedCount, maxNames, lang });

  const embed = createArtistEmbed()
    .setAuthor({
      name: isImageCheck
        ? `📸 ${t('dialogue.check.embed.imageAuthor', lang)}`
        : `🔎 ${t('dialogue.check.embed.textAuthor', lang)}`,
    })
    // The cut is a safety net for long reasons and many similar names.
    .setDescription(cutText(`${formattedLines.join('\n')}${resultNotes}`, 4096))
    .setColor(LIST_CHECK_COLOR_RULES.find(({ matches }) => matches(counts)).color);

  const elapsedNotice = buildElapsedNotice(elapsedMs, lang);
  if (elapsedNotice) embed.setFooter({ text: elapsedNotice });

  return { embed, counts };
}
