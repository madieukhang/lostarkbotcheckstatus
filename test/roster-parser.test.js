import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  extractCharacterItemLevelFromHtml,
  normalizeCombatScore,
  parseCharacterMetaFromHtml,
  parseRosterCharactersFromHtml,
  shapeCharacterMetaFromHeader,
} from '../bot/services/roster/parsers.js';

// lostark.bible renders a card only for characters it updated recently,
// while the page's data payload lists the whole roster.
function rosterPage({ cards, payload, heading = '', title = '', header = '' }) {
  const headHtml = title ? `<head><title>${title}</title></head>` : '';
  const headingHtml = heading ? `<h1>${heading}</h1>` : '';
  const cardHtml = cards.map(({ name, ilvl, cp }) =>
    `<a href="/character/NA/${name}"><div class="flex flex-row items-center gap-1 text-lg font-semibold">${name} `
    + `${ilvl ? `<span class="rounded-full">${ilvl}</span> <span class="inline-flex">${cp}</span>` : ''}</div></a>`).join('');
  const headerPart = header ? `header:${header},` : '';
  return `<html>${headHtml}<body>${headingHtml}${cardHtml}<script>data:{${headerPart}roster:[${payload.join(',')}]}</script></body></html>`;
}

async function parse(html) {
  return parseRosterCharactersFromHtml(html, new JSDOM(html).window.document);
}

const ALPHA = '{id:1,name:"Alpha",class:"blade",ilvl:1740.8334,combatPower:{id:1,score:3264.49},combatPowerIsEstimate:true,lastUpdate:1792166510}';
const BETA = '{id:2,name:"Beta",class:"devil_hunter_female",ilvl:1722.5,combatPower:{id:1,score:2741.46},combatPowerIsEstimate:true,lastUpdate:1790173822}';
const GAMMA = '{id:3,name:"Gamma",class:"holyknight",ilvl:1710.8334,combatPower:{id:1,score:1617.64},combatPowerIsEstimate:false,lastUpdate:1792166888}';
const DELTA = '{id:4,name:"Delta",class:"warlord",ilvl:1643.5,combatPower:null,combatPowerIsEstimate:true,lastUpdate:1753335714}';

test('a roster character bible shows no card for is still parsed, in item level order', async () => {
  const html = rosterPage({
    cards: [{ name: 'Alpha', ilvl: '1740.83', cp: '≈3264.49' }, { name: 'Gamma', ilvl: '1710.83', cp: '1617.64' }],
    payload: [ALPHA, BETA, GAMMA, DELTA],
  });

  const characters = await parse(html);

  assert.deepEqual(characters.map(c => c.name), ['Alpha', 'Beta', 'Gamma', 'Delta']);
  assert.deepEqual(characters[1], {
    name: 'Beta', itemLevel: '1722.5', combatScore: '≈2741.46', classId: 'devil_hunter_female', className: 'Gunslinger',
  });
  assert.equal(characters[3].className, 'Gunlancer');
  assert.equal(characters[3].combatScore, '?');
});

test('a payload-only character reads its item level and CP the way its card would print them', async () => {
  const html = rosterPage({
    cards: [{ name: 'Alpha', ilvl: '1740.83', cp: '≈3264.49' }],
    payload: [
      ALPHA,
      '{id:5,name:"Epsilon",class:"infighter_male",ilvl:1730.8334,combatPower:{id:1,score:2000.456},combatPowerIsEstimate:false,lastUpdate:1781034648}',
      '{id:6,name:"Zeta",class:"warlord",ilvl:1700,combatPower:{id:1,score:1500.1},combatPowerIsEstimate:true,lastUpdate:1781034648}',
    ],
  });

  const characters = await parse(html);

  assert.deepEqual(characters.slice(1).map(c => [c.name, c.itemLevel, c.combatScore]), [
    ['Epsilon', '1730.83', '2000.46'],
    ['Zeta', '1700', '≈1500.1'],
  ]);
});

test('a card without an item level keeps its place when a payload-only character is inserted', async () => {
  const html = rosterPage({
    cards: [{ name: 'Alpha', ilvl: '1740.83', cp: '≈3264.49' }, { name: 'Quiet' }, { name: 'Gamma', ilvl: '1710.83', cp: '1617.64' }],
    payload: [ALPHA, GAMMA, DELTA],
  });

  assert.deepEqual((await parse(html)).map(c => c.name), ['Alpha', 'Quiet', 'Gamma', 'Delta']);
});

test('a payload in a shape the parser does not know falls back to the cards and is logged', async t => {
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  const html = rosterPage({
    cards: [{ name: 'Alpha', ilvl: '1740.83', cp: '≈3264.49' }],
    payload: ['{"id":2,"name":"Beta","class":"devil_hunter_female","ilvl":1722.5}'],
  });

  assert.deepEqual((await parse(html)).map(c => c.name), ['Alpha']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /roster payload/);
});

test('a page with no character cards still reads as no roster', async () => {
  assert.deepEqual(await parse(rosterPage({ cards: [], payload: [ALPHA, BETA] })), []);
});

const VIBE_HEADER = '{id:154142614,sn:"200000078345568",rid:49956,ilvl:1770,combatPower:{id:2,score:4626.86},maxCombatPower:{id:2,score:4626.86},estimatedMaxCombatPower:{id:2,score:4626.86},combatPowerHistory:[],world:"Vairgrys",class:"yinyangshi",level:70,rosterLevel:318,stronghold:{badges:[101],level:70,name:"2312"}}';
const SONGKANG = '{id:264316128,name:"Songkäng",class:"dimension_master",ilvl:1700,combatPower:{id:1,score:1083.2},combatPowerIsEstimate:true,lastUpdate:1796491542}';

test('a queried character omitted from roster cards and payload is recovered from the page header', async () => {
  const html = rosterPage({
    heading: 'Vibeinfinita <!--[-1--><!--]-->',
    title: 'Vibeinfinita (NA) | lostark.bible',
    header: VIBE_HEADER,
    cards: [{ name: 'Songkäng', ilvl: '1700', cp: '≈1083.2' }],
    payload: [SONGKANG],
  });

  const characters = await parse(html);

  assert.deepEqual(characters.map(c => c.name), ['Vibeinfinita', 'Songkäng']);
  assert.deepEqual(characters[0], {
    name: 'Vibeinfinita',
    itemLevel: '1770',
    combatScore: '≈4626.86',
    classId: 'yinyangshi',
    className: 'Artist',
  });
});

test('a header character already present in the roster is not duplicated', async () => {
  const html = rosterPage({
    heading: 'Alpha',
    header: '{id:1,ilvl:1740.8334,combatPower:{id:1,score:3264.49},maxCombatPower:{id:1,score:3264.49},estimatedMaxCombatPower:{id:1,score:3264.49},world:"Vairgrys",class:"blade",rosterLevel:300,stronghold:{level:70,name:"Home"}}',
    cards: [{ name: 'Alpha', ilvl: '1740.83', cp: '≈3264.49' }],
    payload: [ALPHA],
  });

  const characters = await parse(html);
  assert.deepEqual(characters.map(c => c.name), ['Alpha']);
});

test('a hidden-roster page with a header but no character cards still reads as no roster', async () => {
  const html = rosterPage({
    heading: 'Vibeinfinita',
    title: 'Vibeinfinita (NA) | lostark.bible',
    header: VIBE_HEADER,
    cards: [],
    payload: [],
  });

  assert.deepEqual(await parse(html), []);
});

test('extractCharacterItemLevelFromHtml and parseCharacterMetaFromHtml read header ilvl without picking roster alts', () => {
  const html = rosterPage({
    heading: 'Vibeinfinita',
    header: VIBE_HEADER,
    cards: [{ name: 'Songkäng', ilvl: '1700', cp: '≈1083.2' }],
    payload: [SONGKANG],
  });

  assert.equal(extractCharacterItemLevelFromHtml(html), 1770);
  const meta = parseCharacterMetaFromHtml(html);
  assert.equal(meta?.itemLevel, 1770);
  assert.equal(meta?.classId, 'yinyangshi');
  assert.equal(meta?.world, 'Vairgrys');
  assert.equal(meta?.combatScore, '≈4626.86');
  // Without a header block, an alt's ilvl inside roster:[...] must not be misread.
  assert.equal(extractCharacterItemLevelFromHtml(`data:{roster:[${SONGKANG}]}`), null);
});

test('shapeCharacterMetaFromHeader reads exact and estimated combatScore from header payloads', () => {
  const base = {
    rosterLevel: 318,
    stronghold: { level: 70, name: '2312' },
    guild: { name: 'Nightwatch', grade: 'Member' },
    world: 'Vairgrys',
    class: 'yinyangshi',
    ilvl: 1770,
  };
  const estimated = shapeCharacterMetaFromHeader({
    ...base,
    maxCombatPower: { id: 2, score: 4626.86 },
    estimatedMaxCombatPower: { id: 2, score: 4626.86 },
  });
  const exact = shapeCharacterMetaFromHeader({
    ...base,
    combatPower: { id: 2, score: 5120.5 },
    estimatedMaxCombatPower: null,
  });
  const missing = shapeCharacterMetaFromHeader({ ...base, combatPower: null });

  assert.equal(estimated?.combatScore, '≈4626.86');
  assert.equal(exact?.combatScore, '5120.5');
  assert.equal(missing?.combatScore, '');
});

test('normalizeCombatScore drops empty placeholders and trims valid values', () => {
  for (const empty of [null, undefined, '', '   ', '?', ' ? ', 0, false]) {
    assert.equal(normalizeCombatScore(empty), '');
  }
  assert.equal(normalizeCombatScore('4501.2'), '4501.2');
  assert.equal(normalizeCombatScore('  ≈4501.2  '), '≈4501.2');
  assert.equal(normalizeCombatScore(4501.2), '4501.2');
});
