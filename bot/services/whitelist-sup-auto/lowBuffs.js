/**
 * services/whitelist-sup-auto/lowBuffs.js
 * The auto-blacklist rule for one stored gate: which buffs sit under their
 * bar, and whether enough of them do. The blacklist processor and the approval
 * card both read it, so a card names exactly the buffs that raised it.
 */

// Chosen with the owner: one low buff alone also happens to a good support.
const MIN_LOW_BUFFS = 2;

// Each buff with the stored values it is made of. Bard's Identity has two, and
// is low only when both are, so a Bard has no extra way to fail.
const BUFF_PARTS = Object.freeze([
  ['brand', [['brandTenths', 'brand']]],
  ['buffAtk', [['buffAtkTenths', 'buffAtk']]],
  ['identity', [['identityTenths', 'identity'], ['identityZ2Tenths', 'identityZ2']]],
]);

/**
 * The buffs of one stored gate that are under their bar.
 * @param {object|null|undefined} gate - a gate row with its values and
 *   `thresholdsTenths`, both in tenths of a percent
 * @returns {Array<'brand'|'buffAtk'|'identity'>} in table order; a buff with no
 *   value or no bar is left out
 */
export function lowBuffKeys(gate) {
  const bars = gate?.thresholdsTenths;
  if (!bars) return [];
  return BUFF_PARTS.filter(([, parts]) => {
    const measured = parts.filter(([valueKey, barKey]) => gate[valueKey] != null && bars[barKey] != null);
    return measured.length > 0 && measured.every(([valueKey, barKey]) => gate[valueKey] < bars[barKey]);
  }).map(([key]) => key);
}

/**
 * Whether a stored gate counts towards an auto-blacklist proposal.
 * @param {object|null|undefined} gate - as `lowBuffKeys` takes it
 * @returns {boolean}
 */
export function isLowGate(gate) {
  return lowBuffKeys(gate).length >= MIN_LOW_BUFFS;
}
