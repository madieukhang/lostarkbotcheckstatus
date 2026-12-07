/**
 * services/whitelist-sup-auto/buffTable.js
 * The buff table of the auto-whitelist surfaces: a header line of buff icons,
 * then one line per row (a support class on the /la-whitelist-sup-auto panel,
 * a gate on an approval card) with its values in code spans under the icons.
 */

import { getSupportIconEmoji } from '../../models/SupportIcon.js';

// The buff columns in table order: the uploaded game icon when the bot has
// one, else the plain emoji. Only Bard measures Z2, so a table shows that
// column only for rows that have it.
export const BUFF_COLUMNS = Object.freeze({
  brand: Object.freeze({ iconKey: 'brand', fallback: '🎯' }),
  buffAtk: Object.freeze({ iconKey: 'atk', fallback: '⚔️' }),
  identity: Object.freeze({ iconKey: 'identity', fallback: '✨' }),
  identityZ2: Object.freeze({ iconKey: 'identity_z2', fallback: '🎵' }),
});

// An icon is narrower than a value cell, so the header pads each icon on both
// sides to sit above its column: one thin space per character past the first
// of the column's widest value, and one more after the icon. Measured on a
// Discord desktop screenshot of the panel: without that last space each
// header cell ran about 3 px short of its value cell, so the icons drifted
// left column by column (1.5 px off at Brand, 11 px at Z2).
const HEADER_PAD_STEP = ' ';
// The header cell above the row labels: an emoji as wide as a class icon or a
// short code span.
const HEADER_CORNER = '▪️';

/**
 * The icon of one buff column.
 * @param {string} key - a key of BUFF_COLUMNS
 * @returns {string} the uploaded emoji, or the fallback emoji
 */
export function buffIcon(key) {
  const column = BUFF_COLUMNS[key];
  return getSupportIconEmoji(column.iconKey) || column.fallback;
}

/**
 * The character count of the widest value in each column, over the rows that
 * have it. A column pads its narrower values to it.
 * @param {Array<Record<string, string>>} rows - each row's values by column key
 * @param {string[]} keys - the table's column keys
 * @returns {Record<string, number>} the width of each column
 */
export function buffColumnWidths(rows, keys) {
  return Object.fromEntries(keys.map((key) => [
    key,
    Math.max(1, ...rows.filter((row) => row[key] !== undefined).map((row) => String(row[key]).length)),
  ]));
}

/**
 * The header line: a corner cell, then one icon per column, padded to sit
 * above its values.
 * @param {string[]} keys - the table's column keys
 * @param {Record<string, number>} widths - from buffColumnWidths
 * @returns {string} the header line
 */
export function buffTableHeader(keys, widths) {
  const cells = keys.map((key) => {
    const pad = HEADER_PAD_STEP.repeat(widths[key] - 1);
    return `${pad}${buffIcon(key)}${pad}${HEADER_PAD_STEP}`;
  });
  return [HEADER_CORNER, ...cells].join(' · ');
}

/**
 * One table line: the label, then the row's values as `NN%` code spans. A
 * code span keeps no-break spaces, so a padded value stays right-aligned.
 * @param {string} label - the row label (a class icon, or a gate in a code span)
 * @param {Record<string, string>} values - the row's values by column key
 * @param {string[]} keys - the columns this row fills, in table order
 * @param {Record<string, number>} widths - from buffColumnWidths
 * @returns {string} the row line
 */
export function buffTableRow(label, values, keys, widths) {
  const cells = keys.map((key) => `\`${String(values[key]).padStart(widths[key], ' ')}%\``);
  return [label, ...cells].join(' · ');
}
