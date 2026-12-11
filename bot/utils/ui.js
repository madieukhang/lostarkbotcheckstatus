/**
 * ui.js
 *
 * Cross-handler UI tokens + small helpers. Centralises color hex codes,
 * status icons, and Discord-native timestamp helpers so every embed
 * builder pulls from the same source instead of inlining values.
 *
 * Ported from sister bot RaidManage's `src/raid/shared.js` so embed
 * styling reads consistent across the two bots. Domain-specific tokens
 * (e.g. blacklist/whitelist/watchlist icons) live with their handler
 * (`bot/handlers/list/helpers.js#getListContext`); this module only
 * carries cross-cutting concerns.
 */

/**
 * Severity colors. The `success`/`warning`/`info`/`danger`/`muted` set
 * matches Discord's brand palette to align embeds with the host UI; `trusted`
 * is a distinct shade used for the trusted-user block card.
 */
export const COLORS = Object.freeze({
  success:     0x57f287,   // Discord green     - operation completed
  warning:     0xfee75c,   // Discord yellow    - blocked but recoverable
  info:        0x5865f2,   // Discord blurple   - neutral info / picker UI
  danger:      0xed4245,   // Discord red       - error / blacklist
  muted:       0x99aab5,   // Discord grey      - expired / cancelled session
  trusted:     0x3b82f6,   // Tailwind blue     - trusted-user block card
  trustedSoft: 0x57d6a1,   // Soft teal-green   - trusted list view (informational, not alarming)
  gold:        0xf1c40f,   // Owner-special     - /la-remote view header for owner guild
  greyDark:    0x95a5a6,   // Inactive          - guilds with no config in /la-remote view
});

/**
 * Icon vocabulary. Three buckets:
 *   - severity : single-glyph indicators paired with COLORS above.
 *   - status   : state glyphs for "where is this entity?".
 *   - action   : verb glyphs used in titles/buttons.
 */
export const ICONS = Object.freeze({
  // severity
  done: '✅',
  warn: '⚠️',
  error: '❌',
  info: 'ℹ️',
  shield: '🛡️',
  // status
  locked: '🔒',
  // action
  search: '🔍',
  evidence: '📎',
  note: '📝',
  refresh: '🔄',
  prev: '◀',
  next: '▶',
});

/**
 * Zero-width-space field used to fill an inline row. Frozen so a caller
 * cannot mutate the shared object out from under every other card.
 */
const INLINE_SPACER = Object.freeze({ name: '​', value: '​', inline: true });

/**
 * Pad a run of inline fields out to whole three-column rows.
 *
 * Discord lays inline fields three to a line and divides each line
 * evenly between whatever it holds. That only looks wrong once a card
 * has more than one line: four fields render as a row of three plus a
 * single stretched banner, and five as three plus a half-and-half pair
 * that does not line up with the row above it.
 *
 * Three or fewer need no help · one field fills its row, two split it
 * evenly, three land on thirds. Padding those would shrink them to a
 * third each and leave visible gaps, so they are returned untouched.
 *
 * Cards here build their fields conditionally, so the count is only
 * known once they are assembled · pad by count, not at fixed positions.
 *
 * @param {Array<object>} inlineFields - fields already marked inline
 * @returns {Array<object>} the same fields plus any spacers needed
 */
export function padInlineRow(inlineFields) {
  const padded = [...inlineFields];
  if (padded.length > 3) {
    while (padded.length % 3 !== 0) padded.push(INLINE_SPACER);
  }
  return padded;
}

function toUnixSeconds(when) {
  if (!when) return null;
  const ts = typeof when === 'number' ? when : new Date(when).getTime();
  return Number.isNaN(ts) ? null : Math.floor(ts / 1000);
}

/**
 * Discord native relative timestamp (`<t:UNIX:R>`). Renders client-side
 * and ticks live without a message edit, so a "5 minutes ago" footer
 * stays accurate over the embed's lifetime. Returns `''` for falsy or
 * unparseable input so callers can blindly concatenate.
 *
 * @param {Date|number|string} when
 * @returns {string}
 */
export function relativeTime(when) {
  const unix = toUnixSeconds(when);
  return unix === null ? '' : `<t:${unix}:R>`;
}

/**
 * Discord native calendar date paired with a live relative timestamp:
 * `<t:UNIX:d> · <t:UNIX:R>` for compact inline fields, or
 * `<t:UNIX:f> (<t:UNIX:R>)` when `withTime` is true for full-width lines.
 * Returns `''` for falsy or unparseable input.
 *
 * @param {Date|number|string} when
 * @param {{ withTime?: boolean }} [options]
 * @returns {string}
 */
export function dateWithRelativeTime(when, { withTime = false } = {}) {
  const unix = toUnixSeconds(when);
  if (unix === null) return '';
  return withTime ? `<t:${unix}:f> (<t:${unix}:R>)` : `<t:${unix}:d> · <t:${unix}:R>`;
}

/**
 * Build a text-based progress bar of the form `█████░░░░░░░░░░░░░░░`.
 * Used in the long-running scan progress embeds (`/la-list enrich`,
 * `/la-roster deep:true`) so officers can see the worker is alive
 * without hitting a chart or spawning an animated GIF.
 *
 * @param {number} percent - 0..100
 * @param {number} [width=20] - Total bar character width
 * @returns {string}
 */
export function buildProgressBar(percent, width = 20) {
  const clamped = Math.max(0, Math.min(100, percent || 0));
  const filled = Math.max(0, Math.min(width, Math.round((clamped / 100) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}
