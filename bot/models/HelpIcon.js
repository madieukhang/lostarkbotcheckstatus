/**
 * models/HelpIcon.js
 * Icons of the channel boards and the /la-help pages, one per PNG in
 * `assets/help-icons/` (`help_<icon>.png`). The emoji bootstrap uploads the
 * files and fills the map; an icon that is not uploaded reads as '', and the
 * text stands without it.
 */

export const HELP_ICON_FILE = /^help_[a-z]+$/;

// Populated at runtime by the emoji bootstrap: file base -> `<:name:id>`.
export const HELP_ICON_EMOJI_MAP = {};

/**
 * @param {string} icon - icon name without the `help_` prefix
 * @returns {string} `<:name:id>`, or '' when the icon is not uploaded
 */
export function getHelpIcon(icon) {
  return HELP_ICON_EMOJI_MAP[`help_${icon}`] || '';
}

/**
 * Put an icon before a title or a name.
 * @param {string} icon
 * @param {string} text
 * @returns {string}
 */
export function withHelpIcon(icon, text) {
  return `${getHelpIcon(icon)} ${text}`.trim();
}

/**
 * Artist's face as an image address, for the corner of a board.
 * @returns {string|null} null until the picture is uploaded
 */
export function getArtistFaceUrl() {
  const id = getHelpIcon('artist').match(/:(\d+)>$/)?.[1];
  return id ? `https://cdn.discordapp.com/emojis/${id}.png?size=128` : null;
}
