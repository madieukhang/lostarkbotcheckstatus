/**
 * models/SupportIcon.js
 * Game icons for the support buffs and support builds shown on the
 * auto-whitelist panel. Each key is the base name of a PNG in
 * `assets/support-icons/`, named `<kind>_<class>`; the emoji bootstrap
 * uploads the files that exist and fills the map, and a key without a file
 * stays unmapped.
 */

// Every class has its own art for each kind: the brand debuff, the attack
// power buff, the identity buff and the support build.
const ICON_KINDS = ['brand', 'atk', 'identity', 'build'];
const ICON_CLASSES = ['bard', 'paladin', 'artist', 'valkyrie'];

export const SUPPORT_ICON_KEYS = new Set(
  ICON_KINDS.flatMap((kind) => ICON_CLASSES.map((iconClass) => `${kind}_${iconClass}`)),
);

// Populated at runtime by the emoji bootstrap: key -> `<:name:id>`.
export const SUPPORT_ICON_EMOJI_MAP = {};

/**
 * The uploaded emoji of one icon kind for a support class.
 * @param {string} kind - 'brand', 'atk', 'identity' or 'build'
 * @param {string} className - class display name, such as 'Bard'
 * @returns {string} `<:name:id>`, or '' when the icon is not uploaded
 */
export function getSupportIconEmoji(kind, className) {
  const key = `${kind}_${String(className).toLowerCase()}`;
  return Object.hasOwn(SUPPORT_ICON_EMOJI_MAP, key) ? SUPPORT_ICON_EMOJI_MAP[key] : '';
}
