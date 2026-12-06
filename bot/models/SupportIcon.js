/**
 * models/SupportIcon.js
 * Game icons for the support buffs and support builds shown on the
 * auto-whitelist panel. Each key is the base name of a PNG in
 * `assets/support-icons/`; the emoji bootstrap uploads the files that exist
 * and fills the map, and a key without a file stays unmapped.
 */

// One icon per buff column, shared by every support class, Bard's own Identity
// Z2 (Major Chord) icon, and one icon per support build.
export const SUPPORT_ICON_KEYS = new Set([
  'brand',
  'atk',
  'identity',
  'identity_z2',
  'build_bard',
  'build_paladin',
  'build_artist',
  'build_valkyrie',
]);

// Populated at runtime by the emoji bootstrap: key -> `<:name:id>`.
export const SUPPORT_ICON_EMOJI_MAP = {};

/**
 * The uploaded emoji for a support icon key.
 * @param {string} key - a SUPPORT_ICON_KEYS entry
 * @returns {string} `<:name:id>`, or '' when the icon is not uploaded
 */
export function getSupportIconEmoji(key) {
  return Object.hasOwn(SUPPORT_ICON_EMOJI_MAP, key) ? SUPPORT_ICON_EMOJI_MAP[key] : '';
}
