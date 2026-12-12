/**
 * services/list-check/ocrRefinement.js
 * OCR name filtering/deduplication and second-pass diacritic ambiguity
 * refinement against Lost Ark Bible suggestions.
 */

import config from '../../config.js';
import {
  isValidCharacterName,
  normalizeCharacterName,
  normalizeNameKey,
  normalizeOcrCharacterName,
} from '../../utils/names.js';
import { mapWithConcurrency } from '../../utils/async.js';
import { fetchNameSuggestions } from '../roster/search.js';
import { stripDiacritics } from './nameRecovery.js';
import { requestGeminiObject } from './ocrGeminiClient.js';

/** Known Lost Ark server/world names to filter from OCR results */
const SERVER_NAMES = new Set([
  'azena', 'avesta', 'galatur', 'karta', 'ladon', 'kharmine',
  'una', 'regulus', 'sasha', 'vykas', 'elgacia', 'thaemine',
  'brelshaza', 'kazeros', 'arcturus', 'enviska', 'valtan', 'mari',
  'akkan', 'vairgrys', 'bergstrom', 'danube', 'mokoko',
]);

export function filterAndDeduplicateNames(parsed, normalizeName = normalizeOcrCharacterName) {
  const seen = new Set();
  const unique = [];
  for (const item of parsed || []) {
    if (typeof item !== 'string') continue;
    const name = normalizeName(item);
    const key = normalizeNameKey(name);
    if (SERVER_NAMES.has(key)) {
      // Logged because a real character named like a server is dropped here too.
      console.log(`[listcheck] OCR dropped server name "${name}"`);
      continue;
    }
    if (!isValidCharacterName(name) || seen.has(key)) continue;
    seen.add(key);
    unique.push(name);
  }

  return unique;
}

async function findAmbiguousOcrChoices(
  names,
  { suggestionCache, suggestionContext } = {},
) {
  const concurrency = config.listcheckRosterLookupConcurrency;
  const lookupTimeoutMs = config.listcheckRosterLookupTimeoutMs;
  // One absolute deadline bounds the whole candidate-discovery phase. Without
  // it, eight slow names at concurrency 3 could restart the timeout in three
  // waves, and each direct failure could restart it again through ScraperAPI.
  const lookupSignal = AbortSignal.timeout(lookupTimeoutMs);
  const choices = await mapWithConcurrency(names, concurrency, async (name) => {
    // Workers may still have queued names after the shared deadline expires.
    // Skip those locally instead of creating already-aborted HTTP requests.
    if (lookupSignal.aborted) return null;

    const suggestions = await fetchNameSuggestions(name, {
      timeoutMs: lookupTimeoutMs,
      signal: lookupSignal,
      suggestionCache,
      suggestionContext,
    });
    if (!Array.isArray(suggestions) || suggestions.length === 0) return null;

    // A wrong mark can be just as dangerous as a dropped mark: the OCR result
    // may exactly spell a different real character (ü -> ú/ù/ï). Collect every
    // Bible identity with the same ASCII base and let the second vision pass
    // decide from the glyphs, never from search ordering or item level.
    const base = stripDiacritics(name);
    const candidatesByKey = new Map();
    for (const suggestion of suggestions) {
      const candidate = normalizeCharacterName(suggestion?.name);
      if (!candidate || stripDiacritics(candidate) !== base) continue;
      candidatesByKey.set(normalizeNameKey(candidate), candidate);
    }
    if (candidatesByKey.size < 2) return null;

    const nameKey = normalizeNameKey(name);
    const alternatives = [...candidatesByKey.entries()]
      .filter(([candidateKey]) => candidateKey !== nameKey)
      .map(([, candidate]) => candidate);
    if (alternatives.length === 0) return null;
    return {
      original: name,
      // The original is always the safe fallback when the dots/accents are not
      // legible enough. It need not be a Bible result: a later verification
      // stage will reject it instead of forcing one of the alternatives.
      candidates: [name, ...alternatives],
    };
  });

  return choices.filter(Boolean);
}

export async function refineAmbiguousOcrNames(
  names,
  { imageBase64, mimeType, models, suggestionCache, suggestionContext } = {},
) {
  // Keep overflow names for the ignored-count UI, but avoid spending HTTP
  // calls on rows that cannot enter the bounded list-check pipeline.
  const refineLimit = config.listcheckMaxNames;
  const choices = await findAmbiguousOcrChoices(
    names.slice(0, refineLimit),
    { suggestionCache, suggestionContext },
  );
  if (choices.length === 0) return names;

  const choiceLines = choices
    .map((choice) => `- ${JSON.stringify(choice.original)}: ${choice.candidates.map((c) => JSON.stringify(c)).join(', ')}`)
    .join('\n');

  const prompt = [
    'This is a targeted correction pass for Lost Ark raid lobby OCR.',
    'The first OCR pass may have DROPPED, ADDED, or CONFUSED visible diacritics in character names.',
    'Inspect only the visible player-name text in the image. Do not choose by item level, class, roster popularity, or search ranking.',
    'For each key below, choose exactly one candidate from its candidate list. If the visible glyphs are unclear, keep the original key.',
    'Pay special attention to two-dot umlauts and distinguish ü/ö/ï/ë from plain, acute, and grave-accent forms.',
    'Return a JSON object only, mapping each original key to the chosen candidate.',
    'Candidates:',
    choiceLines,
  ].join('\n');

  const resolved = await requestGeminiObject(prompt, imageBase64, mimeType, models);
  if (!resolved) return names;

  const allowed = new Map(choices.map((choice) => [choice.original, new Set(choice.candidates)]));
  return names.map((name) => {
    const raw = typeof resolved[name] === 'string' ? normalizeCharacterName(resolved[name]) : '';
    if (!raw || !allowed.get(name)?.has(raw)) return name;
    if (raw !== name) {
      console.log(`[listcheck] OCR targeted diacritic correction: "${name}" -> "${raw}"`);
    }
    return raw;
  });
}
