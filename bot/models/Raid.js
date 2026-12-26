/**
 * Raid catalog separates the durable stored value from its temporary choice
 * label/availability. Historical values stay here forever so entries created
 * while a raid was selectable continue to render and normalize correctly.
 */
import { cutText } from '../utils/textCut.js';

const RAID_CATALOG = [
  // Normal raids are retired from new selections now that their solo modes
  // cover the common use case. Keep the values for existing entries and old
  // multiadd workbooks, just like other archived choices below.
  { value: 'Act4 Nor', selectable: false },
  // Act 4 is retired from new selections as a whole; its values stay for
  // existing entries and older multiadd workbooks.
  { value: 'Act4 Hard', selectable: false },
  { value: 'Kazeros Nor', selectable: false },
  { value: 'Kazeros Hard' },
  // Mordum is retired from new selections but remains a recognized stored
  // value for existing entries and older multiadd workbooks.
  { value: 'Mordum Hard', selectable: false },
  // `aliases` are former spellings ("Secra") that older multiadd workbooks and
  // typed names may still carry; they resolve to the current value.
  { value: 'Serca Nor', selectable: false, aliases: ['Secra Nor'] },
  { value: 'Serca Hard', aliases: ['Secra Hard'] },
  { value: 'Serca NM', aliases: ['Secra NM'] },
  // Horizon ships with three level tiers (Lv1/Lv2/Lv3) instead of
  // Nor/Hard/NM difficulties · mirrors the RaidManage catalog's
  // Horizon Level 1/2/3. Newest permanent content sorts last like in-game.
  // Lv1 and Lv2 are retired from new selections; their values stay for
  // existing entries and older multiadd workbooks.
  { value: 'Horizon Lv1', selectable: false },
  { value: 'Horizon Lv2', selectable: false },
  { value: 'Horizon Lv3' },
  { value: 'Belgardin Nor' },
  { value: 'Belgardin Hard' },
  { value: 'Belgardin NM' },
  { value: 'Guardian Raid' },
  {
    value: 'Brel Extreme (Limited)',
    choiceName: 'Brel Extreme (Limited Time) Choose',
    // Hide at 00:00 on 2 September 2026 in Vietnam (UTC+7).
    selectableUntil: '2026-09-01T17:00:00.000Z',
  },
  // A raid outside this list. Kept last so every selector shows it after the
  // real raids; unlike a custom label it is open to every list.
  { value: 'Other' },
];

const RAID_VALUE_BY_LABEL = new Map();
for (const raid of RAID_CATALOG) {
  for (const label of [raid.value, raid.choiceName, ...(raid.aliases || [])]) {
    if (!label) continue;
    const key = label.toLocaleLowerCase();
    if (!RAID_VALUE_BY_LABEL.has(key)) RAID_VALUE_BY_LABEL.set(key, raid.value);
  }
}

const RAID_VALUE_BY_ALIAS = new Map(
  RAID_CATALOG.flatMap((raid) => (raid.aliases || []).map((alias) => [alias, raid.value])),
);

/**
 * The value to store for an exact raid value: a former spelling becomes its
 * current value, anything else is returned unchanged.
 * @param {string} value
 * @returns {string}
 */
export function currentRaidValue(value) {
  return RAID_VALUE_BY_ALIAS.get(value) ?? value;
}

/**
 * Every canonical value that may already exist in storage. This intentionally
 * includes retired/expired raids; use getRaidAutocompleteChoices() for new selections.
 */
export const RAIDS = RAID_CATALOG.map(({ value }) => value);

function isRaidSelectable(raid, now) {
  if (raid.selectable === false) return false;
  if (!raid.selectableUntil) return true;
  return new Date(now).getTime() < Date.parse(raid.selectableUntil);
}

function getSelectableRaids({ now = new Date() } = {}) {
  return RAID_CATALOG.filter((raid) => isRaidSelectable(raid, now));
}

/**
 * Values suitable for selectors that cannot separate option name from value
 * (for example Excel data validation dropdowns).
 * @param {{now?: Date|string|number}} [options]
 * @returns {string[]}
 */
export function getSelectableRaidValues(options = {}) {
  return getSelectableRaids(options).map(({ value }) => value);
}

/**
 * Build Discord autocomplete choices for /la-list add's raid option.
 * Watchlist entries may keep the caller's free-form label while every list
 * still receives the canonical raid suggestions.
 *
 * @param {string} focusedValue
 * @param {{allowCustom?: boolean, now?: Date|string|number}} [options]
 * @returns {Array<{name: string, value: string}>}
 */
export function getRaidAutocompleteChoices(
  focusedValue = '',
  { allowCustom = false, now = new Date() } = {},
) {
  const input = String(focusedValue ?? '').trim();
  const needle = input.toLocaleLowerCase();
  const matchingRaids = getSelectableRaids({ now }).filter((raid) => (
    raid.value.toLocaleLowerCase().includes(needle)
    || raid.choiceName?.toLocaleLowerCase().includes(needle)
  ));
  const hasCanonicalMatch = RAID_VALUE_BY_LABEL.has(needle);
  const choices = [];

  if (allowCustom && input && !hasCanonicalMatch) {
    choices.push({
      name: cutText(`Custom · ${input}`, 100),
      value: input,
    });
  }

  for (const raid of matchingRaids) {
    if (choices.length >= 25) break;
    choices.push({ name: raid.choiceName || raid.value, value: raid.value });
  }

  return choices;
}

/**
 * Normalize a raid submitted through an autocomplete string option.
 * Canonical raids are matched case-insensitively and stored with their
 * standard spelling. Only callers that explicitly opt in may retain a
 * custom label.
 *
 * @param {string} value
 * @param {{allowCustom?: boolean}} [options]
 * @returns {string|null} Empty string when omitted, null when unsupported.
 */
export function resolveRaidLabel(value = '', { allowCustom = false } = {}) {
  const input = String(value ?? '').trim();
  if (!input) return '';

  const canonical = RAID_VALUE_BY_LABEL.get(input.toLocaleLowerCase());
  if (canonical) return canonical;

  return allowCustom ? input : null;
}

/**
 * Apply /la-list add's list-specific rule: custom raid labels belong only to
 * watchlist entries.
 *
 * @param {'black'|'white'|'watch'} type
 * @param {string} value
 * @returns {string|null}
 */
export function resolveListAddRaidLabel(type, value = '') {
  return resolveRaidLabel(value, { allowCustom: type === 'watch' });
}
