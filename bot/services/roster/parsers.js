import { getClassName } from '../../models/Class.js';
import { isValidCharacterName, normalizeNameKey } from '../../utils/names.js';

export function parseItemLevelValue(value) {
  const parsed = parseFloat(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parse a comma-grouped stat such as an item level for display and storage.
 * Unlike parseItemLevelValue, missing or non-positive input becomes 0 so
 * snapshots and stat badges never hold null.
 * @param {unknown} value - raw value such as "1,712.5" or 1712.5
 * @returns {number} the positive number, or 0
 */
export function parsePositiveNumber(value) {
  const parsed = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Clean a raw combat score for storage and display. Trims whitespace and
 * drops zero and every text without a positive digit, such as the placeholder
 * '?', so every roster and card surface applies the same unknown-CP rule.
 * @param {unknown} value - raw combat score such as "≈4501.2", "4501.2", or "?"
 * @returns {string} cleaned score text, or '' when unavailable
 */
export function normalizeCombatScore(value) {
  const text = String(value ?? '').trim();
  return /[1-9]/.test(text) ? text : '';
}

/**
 * Format a Combat Power value with its unit, or return empty when there is no
 * positive number to print. Strips any trailing CP unit already present.
 * @param {unknown} combatScore - as scraped or stored, such as "≈6180.57" or "?"
 * @returns {string}
 */
export function formatCombatPower(combatScore) {
  const cleaned = normalizeCombatScore(combatScore);
  if (!cleaned) return '';
  return `${cleaned.replace(/\s*CP$/iu, '')} CP`;
}

const HEADER_BLOCK_MARKER = 'header:{';
const MAX_HEADER_BLOCK_CHARS = 65_536;
const BIBLE_TITLE_NAME_RE = /^(.+?)\s*\([A-Z]{2,3}\)\s*\|\s*lostark\.bible$/i;
const BIBLE_NOT_FOUND_HEADER_RE = /\bheader\s*:\s*(?:void\s+0|null)\b/;

/**
 * Whether a lostark.bible character or roster page explicitly reports that
 * the character does not exist. A hidden roster still carries a `header:{...}`
 * profile block, and an error/interstitial page carries neither.
 * @param {string} html
 * @returns {boolean}
 */
export function isCharacterNotFoundHtml(html) {
  if (typeof html !== 'string' || !html) return false;
  if (html.includes(HEADER_BLOCK_MARKER)) return false;
  return BIBLE_NOT_FOUND_HEADER_RE.test(html);
}

/**
 * Whether a 200 /roster HTML page lacks both a `header:{` profile block and
 * Bible's explicit not-found marker (`header: void 0` or `header: null`).
 * When no roster characters were parsed either, this marks a maintenance page,
 * soft block, or changed markup rather than an unknown character.
 * @param {string} html
 * @returns {boolean}
 */
export function isUnreadableRosterHtml(html) {
  if (typeof html !== 'string' || !html) return true;
  return !html.includes(HEADER_BLOCK_MARKER) && !BIBLE_NOT_FOUND_HEADER_RE.test(html);
}

// Slice the balanced `header:{...}` literal in linear time so header-only
// fields (ilvl, class, combatPower) never bleed across into `roster:[...]`.
function extractHeaderBlock(html) {
  const start = html.indexOf(HEADER_BLOCK_MARKER);
  if (start < 0) return '';
  const openBrace = start + HEADER_BLOCK_MARKER.length - 1;
  const limit = Math.min(html.length, openBrace + MAX_HEADER_BLOCK_CHARS);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBrace; i < limit; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}' && --depth === 0) return html.slice(openBrace, i + 1);
  }
  return '';
}

export function extractPageCharacterName(document) {
  const heading = document?.querySelector?.('h1');
  if (heading) {
    const h1Name = [...heading.childNodes]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent.trim())
      .find((text) => text.length > 0);
    if (h1Name) return h1Name;
  }
  const titleText = document?.querySelector?.('title')?.textContent?.trim() || '';
  const match = titleText.match(BIBLE_TITLE_NAME_RE);
  return match ? match[1].trim() : '';
}

export function extractCharacterItemLevelFromHtml(html) {
  const patterns = [
    /itemLevel:(\d+(?:\.\d+)?)/,
    /itemLevel:"([\d,.]+)"/,
    /"itemLevel":(\d+(?:\.\d+)?)/,
    /"itemLevel":"([\d,.]+)"/,
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (!match) continue;

    const itemLevel = parseItemLevelValue(match[1]);
    if (itemLevel !== null) return itemLevel;
  }

  const headerBlock = extractHeaderBlock(html);
  const headerIlvl = headerBlock.match(/\bilvl:(\d+(?:\.\d+)?)/);
  return headerIlvl ? parseItemLevelValue(headerIlvl[1]) : null;
}

function extractRosterClassMapFromHtml(html) {
  const rosterClassMap = new Map();
  const regex = /name:"([^"]+)",class:"([^"]+)"/g;

  let match;
  while ((match = regex.exec(html)) !== null) {
    const [, charName, clsId] = match;
    if (!charName || !clsId) continue;
    rosterClassMap.set(charName, clsId);
  }

  return rosterClassMap;
}

// One character of the page's `roster:[...]` data payload, in the key order
// lostark.bible serialises it. If that order changes, nothing matches and the
// parser falls back to the rendered cards alone.
const ROSTER_PAYLOAD_ENTRY = /\{id:\d+,name:"([^"]+)",class:"([^"]*)",ilvl:([\d.]+),combatPower:(?:null|\{id:\d+,score:([\d.]+)\}),combatPowerIsEstimate:(true|false)/g;

// The cards print item level and CP rounded to two decimals, trailing zeros
// dropped ("1722.5"); payload records are formatted the same way.
function formatPayloadNumber(value) {
  return String(Number(Number(value).toFixed(2)));
}

function extractRosterPayloadFromHtml(html) {
  const start = html.indexOf('roster:[');
  if (start < 0) return [];
  // Entries hold objects but no arrays, so the first ']' closes the list.
  const end = html.indexOf(']', start);
  const payload = html.slice(start, end < 0 ? html.length : end);
  const entries = [...payload.matchAll(ROSTER_PAYLOAD_ENTRY)];
  // A payload that lists characters but matches nothing means bible changed
  // its shape, and stale alts silently drop out again.
  if (entries.length === 0 && /\bname"?\s*:/.test(payload)) {
    console.warn('[roster] roster payload found but no character matched its expected shape');
  }
  return entries.map(([, name, classId, ilvl, score, estimate]) => ({
    name,
    itemLevel: formatPayloadNumber(ilvl),
    combatScore: score ? `${estimate === 'true' ? '≈' : ''}${formatPayloadNumber(score)}` : '?',
    classId,
    className: getClassName(classId),
  }));
}

function extractCombatScoreFromHeaderBlock(headerBlock) {
  if (!headerBlock) return '';
  const scoreMatch =
    headerBlock.match(/\bmaxCombatPower:\{id:\d+,score:([\d.]+)\}/) ||
    headerBlock.match(/\bcombatPower:\{id:\d+,score:([\d.]+)\}/) ||
    headerBlock.match(/\bestimatedMaxCombatPower:\{id:\d+,score:([\d.]+)\}/);
  if (!scoreMatch) return '';
  const isEstimate = /\bestimatedMaxCombatPower:\{/.test(headerBlock);
  return `${isEstimate ? '≈' : ''}${formatPayloadNumber(scoreMatch[1])}`;
}

function extractCombatScoreFromHeaderObject(header) {
  if (!header || typeof header !== 'object') return '';
  const score =
    parsePositiveNumber(header.maxCombatPower?.score) ||
    parsePositiveNumber(header.combatPower?.score) ||
    parsePositiveNumber(header.estimatedMaxCombatPower?.score);
  if (!(score > 0)) return '';
  const isEstimate =
    Boolean(header.estimatedMaxCombatPower && typeof header.estimatedMaxCombatPower === 'object') ||
    header.combatPowerIsEstimate === true;
  return `${isEstimate ? '≈' : ''}${formatPayloadNumber(score)}`;
}

// Recover the queried character from the page's own `header:{...}` payload when
// lostark.bible renders a visible roster that omits the queried character itself.
function extractPageHeaderCharacter(html, document) {
  const name = extractPageCharacterName(document);
  if (!isValidCharacterName(name)) return null;
  const headerBlock = extractHeaderBlock(html);
  if (!headerBlock) return null;

  const classId = headerBlock.match(/\bclass:"([^"]+)"/)?.[1] || '';
  const ilvlMatch = headerBlock.match(/\bilvl:([\d.]+)/);
  const ilvl = ilvlMatch ? parseItemLevelValue(ilvlMatch[1]) : null;
  if (!classId && !(ilvl > 0)) return null;

  const combatScore = extractCombatScoreFromHeaderBlock(headerBlock) || '?';

  return {
    name,
    itemLevel: ilvl > 0 ? formatPayloadNumber(ilvl) : '?',
    combatScore,
    classId,
    className: getClassName(classId),
  };
}

function insertCharacterByItemLevel(characters, listed, record) {
  const key = normalizeNameKey(record?.name);
  if (!key || listed.has(key) || !isValidCharacterName(record.name)) return;
  listed.add(key);
  const itemLevel = parseItemLevelValue(record.itemLevel);
  // A card without an item level keeps its place instead of reading as 0.
  const at = characters.findIndex((character) => {
    const cardItemLevel = parseItemLevelValue(character.itemLevel);
    return Number.isFinite(cardItemLevel) && Number.isFinite(itemLevel) && cardItemLevel < itemLevel;
  });
  characters.splice(at < 0 ? characters.length : at, 0, record);
}

/**
 * Read a roster page's characters: the rendered character cards, plus the
 * characters only the page's data payload lists, plus the page's own header
 * character if lostark.bible omitted it from the visible roster list. A page
 * with no cards (a hidden or missing roster) stays empty.
 * @param {string} html - the roster page
 * @param {Document} document - the same page parsed into a DOM
 * @returns {Promise<Array<{name: string, itemLevel: string, combatScore: string, classId: string, className: string}>>}
 *   characters in item level order, highest first
 */
export async function parseRosterCharactersFromHtml(html, document) {
  const rosterClassMap = extractRosterClassMapFromHtml(html);
  const characters = [];
  // The region is pinned to NA on purpose · every fetch path in the bot
  // requests /character/NA/, so the pages this ever sees are NA pages.
  // Worth knowing before changing it: on a page from another region this
  // selector matches nothing, the function returns an empty list, and the
  // caller reads that as "roster hidden" rather than an error. So a
  // non-NA character fails silently, and this line is where it starts.
  const links = document.querySelectorAll('a[href^="/character/NA/"]');

  for (const link of links) {
    const headerDiv = link.querySelector('.text-lg.font-semibold');
    if (!headerDiv) continue;

    const charName = [...headerDiv.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .find((t) => t.length > 0);

    const spans = headerDiv.querySelectorAll('span');
    const itemLevel = spans[0]?.textContent.trim() ?? '?';
    const combatScore = spans[1]?.textContent.trim() ?? '?';
    const classId = charName ? rosterClassMap.get(charName) ?? '' : '';
    const className = getClassName(classId);

    // Names are stored on list entries and shown in every server, so a card
    // whose text is not a character name is not one.
    if (isValidCharacterName(charName)) characters.push({ name: charName, itemLevel, combatScore, classId, className });
  }
  if (characters.length === 0) return characters;

  const listed = new Set(characters.map((character) => normalizeNameKey(character.name)));
  for (const record of extractRosterPayloadFromHtml(html)) {
    insertCharacterByItemLevel(characters, listed, record);
  }
  const headerCharacter = extractPageHeaderCharacter(html, document);
  if (headerCharacter) {
    insertCharacterByItemLevel(characters, listed, headerCharacter);
  }

  return characters;
}

export function parseCharacterMetaFromHtml(html) {
  const rlMatch = html.match(/rosterLevel:(\d+)/);
  // Bounded runs keep this linear on a page of unclosed `stronghold:{`.
  const shMatch = html.match(/stronghold:\{[^}]{0,200}level:(\d+),name:"([^"]{1,100})"\}/);
  const guildMatch = html.match(/guild:\{name:"([^"]+)",grade:"([^"]+)"\}/);
  // The in-game server. bible calls it `world` and puts it in the same
  // SSR payload as stronghold and guild, right before `class:` · the URL
  // only carries the region (NA / CE), which is a coarser thing.
  const worldMatch = html.match(/world:"([^"]+)"/);
  const itemLevel = extractCharacterItemLevelFromHtml(html);
  const headerBlock = extractHeaderBlock(html);
  let classId = headerBlock.match(/\bclass:"([^"]+)"/)?.[1] || '';
  if (!classId && rlMatch) {
    const beforeRL = html.substring(Math.max(0, rlMatch.index - 500), rlMatch.index);
    const classMatch = beforeRL.match(/class:"([^"]+)"/);
    if (classMatch) classId = classMatch[1];
  }
  if (!rlMatch || !shMatch) return null;
  return {
    rosterLevel: parseInt(rlMatch[1], 10),
    strongholdLevel: parseInt(shMatch[1], 10),
    strongholdName: shMatch[2],
    guildName: guildMatch ? guildMatch[1] : null,
    guildGrade: guildMatch ? guildMatch[2] : null,
    world: worldMatch ? worldMatch[1] : null,
    classId,
    itemLevel,
    combatScore: extractCombatScoreFromHeaderBlock(headerBlock),
  };
}

export function shapeCharacterMetaFromHeader(header) {
  if (!header || typeof header.rosterLevel !== 'number') return null;
  const stronghold = header.stronghold || {};
  const guild = header.guild || null;
  if (typeof stronghold.level !== 'number' || !stronghold.name) return null;
  return {
    rosterLevel: header.rosterLevel,
    strongholdLevel: stronghold.level,
    strongholdName: stronghold.name,
    guildName: guild?.name ?? null,
    guildGrade: guild?.grade ?? null,
    world: typeof header.world === 'string' ? header.world : null,
    classId: typeof header.class === 'string' ? header.class : '',
    itemLevel: typeof header.ilvl === 'number' ? header.ilvl : null,
    combatScore: extractCombatScoreFromHeaderObject(header),
  };
}

export function parseGuildMembersFromHtml(html) {
  const memberPattern = /\["([^"]+)","([^"]+)",([\d.]+),"([^"]+)"/g;
  const out = [];
  let m;
  while ((m = memberPattern.exec(html)) !== null) {
    out.push({ name: m[1], cls: m[2], ilvl: parseFloat(m[3]), rank: m[4] });
  }
  return out;
}
