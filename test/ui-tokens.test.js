import test from 'node:test';
import assert from 'node:assert/strict';

import { dateWithRelativeTime, relativeTime } from '../bot/utils/ui.js';

test('relativeTime renders Discord <t:UNIX:R> format', () => {
  assert.equal(relativeTime(new Date('2026-05-03T10:00:00Z')), '<t:1777802400:R>');
});

test('relativeTime accepts number, Date, and ISO string', () => {
  const ts = 1730000000000;
  const expected = '<t:1730000000:R>';
  assert.equal(relativeTime(ts), expected);
  assert.equal(relativeTime(new Date(ts)), expected);
  assert.equal(relativeTime(new Date(ts).toISOString()), expected);
});

test('relativeTime returns empty string for falsy or unparseable input', () => {
  assert.equal(relativeTime(null), '');
  assert.equal(relativeTime(undefined), '');
  assert.equal(relativeTime(''), '');
  assert.equal(relativeTime('not-a-date'), '');
});

test('dateWithRelativeTime pairs calendar date with relative time', () => {
  const date = new Date('2026-05-03T10:00:00Z');
  assert.equal(dateWithRelativeTime(date), '<t:1777802400:d> · <t:1777802400:R>');
  assert.equal(dateWithRelativeTime(date, { withTime: true }), '<t:1777802400:f> (<t:1777802400:R>)');
  assert.equal(dateWithRelativeTime(null), '');
  assert.equal(dateWithRelativeTime('not-a-date'), '');
});
