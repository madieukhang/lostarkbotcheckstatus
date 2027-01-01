import test from 'node:test';
import assert from 'node:assert/strict';

import { formatCheckResults } from '../bot/services/list-check/format.js';
import { buildListCheckEmbed } from '../bot/utils/listCheckEmbed.js';

// Minimal result objects - buildListCheckEmbed only reads which *Entry is set.
const watch = () => ({ watchEntry: { name: 'A' } });
const trusted = () => ({ trustedEntry: { name: 'B' } });
const unlisted = () => ({});

test('auto text card uses the compact search author and omits redundant chrome', () => {
  const results = [watch(), trusted(), trusted(), unlisted(), unlisted(), unlisted(), unlisted(), unlisted()];
  const { embed } = buildListCheckEmbed({
    results,
    formattedLines: ['⚠️ **A** · `1730`', '🛡️ **B** · `1750`'],
  });
  const j = embed.toJSON();
  assert.equal(j.author.name, '🔎 Here is what I found for the names you sent.');
  assert.equal(j.title, undefined);
  assert.equal(j.footer, undefined);
  assert.equal(j.timestamp, undefined);
  assert.ok(!j.description.includes('Outcome:'));
  assert.ok(j.description.includes('⚠️ **A**'));
});

test('a typed /la-check answers with the same compact card as names typed in the check channel', () => {
  const { embed } = buildListCheckEmbed({
    results: [trusted(), unlisted()],
    formattedLines: ['🛡️ **B**', '❓ C'],
    elapsedMs: 1800,
  });
  const j = embed.toJSON();
  assert.equal(j.author.name, '🔎 Here is what I found for the names you sent.');
  assert.equal(j.title, undefined);
  // A name on no list is unknown, not cleared: the card never calls it safe.
  assert.doesNotMatch(JSON.stringify(j), /\/\/ |CLEAR|SRC/u);
  assert.match(j.footer.text, /^⏱️ .*1\.8s/u);
});

test('OCR image card uses the compact camera author and omits redundant chrome', () => {
  const sharedEntry = {
    _id: 'd'.repeat(24),
    name: 'Rosterprimary',
    reason: 'Shared report',
    allCharacters: ['Altone', 'Alttwo'],
  };
  const results = [
    {
      inputName: 'Altone',
      inputSource: 'ocr',
      name: 'Altone',
      blackEntry: sharedEntry,
      snapClassName: '',
      snapItemLevel: 1720,
    },
    {
      inputName: 'Alttwo',
      inputSource: 'ocr',
      name: 'Alttwo',
      blackEntry: sharedEntry,
      snapClassName: '',
      snapItemLevel: 1710,
    },
  ];
  const formattedLines = formatCheckResults(results, 'vi');
  const { embed, counts } = buildListCheckEmbed({
    results,
    formattedLines,
    lang: 'vi',
  });

  const rendered = embed.toJSON();
  assert.equal(counts.black, 1);
  assert.equal(rendered.author.name, '📸 Đây là kết quả check từ ảnh cậu gửi.');
  assert.equal(rendered.title, undefined);
  assert.equal(rendered.footer, undefined);
  assert.equal(rendered.timestamp, undefined);
  assert.match(rendered.description, /^⛔ \*\*\[Altone\]\(\S+\)\*\*/u);
  assert.match(rendered.description, /alts: \[Alttwo\]\(\S+\)/u);
  assert.doesNotMatch(rendered.description, /2 tên cùng roster|Trong ảnh:/u);
});

test('Vietnamese auto text card uses the compact name-based author', () => {
  const { embed } = buildListCheckEmbed({
    results: [{ inputName: 'Altchxr', inputSource: 'text', name: 'Altchar' }],
    formattedLines: ['❓ Altchar'],
    lang: 'vi',
  });

  const rendered = embed.toJSON();
  assert.equal(rendered.author.name, '🔎 Đây là kết quả check các tên cậu gửi.');
  assert.equal(rendered.title, undefined);
  assert.equal(rendered.footer, undefined);
  assert.equal(rendered.timestamp, undefined);
});

test('list-check card reports candidates rejected by identity verification', () => {
  const { embed } = buildListCheckEmbed({
    results: [{ name: 'Realname', identityVerified: true }],
    formattedLines: ['❓ Realname'],
    unverifiedCount: 1,
  });

  assert.match(embed.toJSON().description, /Skipped 1 unverified name;/u);
});

test('the card says how long the check took in one spoken line', () => {
  const { embed } = buildListCheckEmbed({ results: [unlisted()], formattedLines: ['x'], elapsedMs: 4237 });
  const j = embed.toJSON();

  assert.match(j.footer.text, /^⏱️ .*4\.2s/u);
  assert.equal(j.title, undefined);
  assert.equal(j.timestamp, undefined);
});

test('a card with no measurement has no footer', () => {
  for (const elapsedMs of [null, undefined, 0, -12]) {
    const { embed } = buildListCheckEmbed({
      results: [unlisted()],
      formattedLines: ['x'],
      elapsedMs,
    });
    // A clock that went backwards must print nothing, not "-0.0s".
    assert.equal(embed.toJSON().footer, undefined, String(elapsedMs));
  }
});

test('elapsed rounds to one decimal because the extra digits are noise', () => {
  const seconds = (ms) => {
    const { embed } = buildListCheckEmbed({
      results: [unlisted()], formattedLines: ['x'],
      elapsedMs: ms,
    });
    return embed.toJSON().footer.text;
  };

  assert.match(seconds(4237), /\b4\.2s/u);
  assert.match(seconds(4249), /\b4\.2s/u);
  assert.match(seconds(340), /\b0\.3s/u);
});

test('the spoken line changes tone with how long the wait was', async () => {
  // Same shape as the cleanup notice's volume buckets. One line for every
  // duration would either over-apologise for a 3s read or shrug at 40s.
  const { TRANSLATIONS } = await import('../bot/locales/index.js');
  const pool = (key, secs) => TRANSLATIONS.en.dialogue.check.embed[key].variants
    .map((line) => line.replace('{seconds}', secs));
  const line = (ms) => buildListCheckEmbed({
    results: [unlisted()], formattedLines: ['x'],
    elapsedMs: ms,
  }).embed.toJSON().footer.text;

  // Sampled repeatedly because the pool picks at random · a single draw
  // could pass while the bucket boundary is wrong.
  for (let i = 0; i < 20; i += 1) {
    assert.ok(pool('elapsedQuick', '3.2').includes(line(3200)), 'fast read');
    assert.ok(pool('elapsedSteady', '12.0').includes(line(12000)), 'steady read');
    assert.ok(pool('elapsedSlow', '30.2').includes(line(30200)), 'slow read');
  }

  // Boundaries: 6s is still quick, 20s is still steady.
  assert.ok(pool('elapsedQuick', '6.0').includes(line(6000)));
  assert.ok(pool('elapsedSteady', '20.0').includes(line(20000)));
  assert.ok(pool('elapsedSlow', '20.1').includes(line(20100)));
});
