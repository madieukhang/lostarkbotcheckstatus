/**
 * models/SupportIcon.js
 * Game icons for the support buffs and support builds shown on the
 * auto-whitelist panel. Each key is the base name of a PNG in
 * `assets/support-icons/`; the emoji bootstrap uploads the files that exist
 * and fills the map, and a key without a file stays unmapped.
 */

// Brand art differs by class (Valkyrie reuses the Paladin art), Atk and
// Identity share one icon across every support class, and each support build
// has its own icon.
export const SUPPORT_ICON_KEYS = new Set([
  'brand_bard',
  'brand_paladin',
  'brand_artist',
  'buff_atk',
  'buff_identity',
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
