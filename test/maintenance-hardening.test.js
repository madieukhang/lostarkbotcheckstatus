import test from 'node:test';
import assert from 'node:assert/strict';

import { chooseCanonicalSuggestion } from '../bot/services/list-check/nameRecovery.js';
import { formatResultLine } from '../bot/services/list-check/format.js';
import { buildBroadcastEvidenceButton } from '../bot/handlers/list/evidence/broadcastButton.js';
import { buildNoteHistoryPayload } from '../bot/handlers/list/notes/historyView.js';
import { formatNoteDate } from '../bot/handlers/list/notes/entryNotes.js';
import { validateMultiaddRow } from '../bot/services/multiadd/parser.js';
import { normalizeNameKey } from '../bot/utils/names.js';
import { createApprovalServices } from '../bot/handlers/list/services/approvals.js';

test('chooseCanonicalSuggestion recovers bidirectional l/1<->i and 0<->o lookalikes and rejects collisions', () => {
  const fromMisreadI = chooseCanonicalSuggestion('Aiia', [{ name: 'Alia' }]);
  assert.equal(fromMisreadI?.reason, 'lookalike');
  assert.equal(fromMisreadI?.chosen.name, 'Alia');

  const fromMisreadO = chooseCanonicalSuggestion('Kora', [{ name: 'K0ra' }]);
  assert.equal(fromMisreadO?.reason, 'lookalike');
  assert.equal(fromMisreadO?.chosen.name, 'K0ra');

  const ambiguous = chooseCanonicalSuggestion('Aiia', [{ name: 'Alia' }, { name: 'A1ia' }]);
  assert.equal(ambiguous, null);
});

test('formatResultLine ignores Object.prototype keys when a character is named Constructor', () => {
  const { line } = formatResultLine({
    name: 'Constructor',
    blackEntry: {
      name: 'Constructor',
      reason: 'test',
      raid: 'Kazeros Hard',
      scope: 'global',
      allCharacters: ['Constructor'],
    },
    relatedClasses: { otherchar: 'Bard' },
    lang: 'en',
  });

  assert.doesNotMatch(line, /function Object/i);
  assert.match(line, /\[Constructor\]/);
});

test('buildBroadcastEvidenceButton returns null for invalid or >512-char direct URLs instead of throwing', () => {
  const overlong = `https://example.com/${'a'.repeat(510)}.png`;
  assert.equal(buildBroadcastEvidenceButton({ imageUrl: overlong }), null);
  assert.equal(buildBroadcastEvidenceButton({ imageUrl: 'https://example.com/bad url.png' }), null);
  assert.equal(buildBroadcastEvidenceButton({ imageUrl: 'https://example.com/<bad>.png' }), null);

  const valid = buildBroadcastEvidenceButton({ imageUrl: 'https://example.com/ok.png' });
  assert.equal(valid?.data?.url, 'https://example.com/ok.png');
});

test('buildNoteHistoryPayload clamps NaN page numbers safely to page 1', () => {
  const entry = {
    _id: 'entry-1',
    name: 'Testchar',
    reason: 'Initial note',
    raid: 'Kazeros Hard',
    scope: 'global',
    createdAt: new Date('2026-12-15T00:00:00Z'),
  };

  const payload = buildNoteHistoryPayload({ entry, type: 'black', page: Number.NaN, lang: 'en' });
  assert.equal(payload.embeds.length, 1);
  assert.ok(payload.embeds[0].data.fields.length >= 1);
});

test('formatNoteDate falls back safely on unknown language or invalid date values', () => {
  assert.equal(formatNoteDate('not-a-date', 'en'), 'N/A');
  const formatted = formatNoteDate(new Date('2026-12-15T12:00:00Z'), 'zz');
  assert.equal(typeof formatted, 'string');
  assert.notEqual(formatted, 'N/A');
});

test('validateMultiaddRow dedupes canonically equivalent Unicode character names', () => {
  const seenNames = new Set([normalizeNameKey('Zo\u00eb')]);
  const res = validateMultiaddRow(
    {
      rowNum: 3,
      name: 'Zoe\u0308',
      type: 'black',
      raid: 'Kazeros Hard',
      reason: 'duplicate unicode form',
      scope: 'global',
      image: '',
      logs: '',
    },
    { acceptedCount: 1, seenNames }
  );
  assert.match(res.error || '', /duplicate name/i);
});

test('sendListAddApprovalToApprovers invokes beforeDeliver strictly before sending DMs and sends zero DMs on DB error', async () => {
  const events = [];
  const makeService = () => createApprovalServices({
    client: {
      users: {
        fetch: async (id) => ({
          id,
          bot: false,
          send: async () => {
            events.push(`dm:${id}`);
            return { id: `msg-${id}`, channelId: `ch-${id}` };
          },
        }),
      },
    },
    getUserLanguageFn: async () => 'en',
    getApproverRecipientIdsFn: () => ['app-1', 'app-2'],
    RosterSnapshotModel: {
      findOne: () => ({ collation: () => ({ lean: async () => null }) }),
    },
    buildRosterCharactersFn: async () => ({ hasValidRoster: false }),
    upsertRosterSnapshotsFn: async () => {},
  });

  const payload = {
    requestId: 'req-1',
    type: 'black',
    name: 'Testchar',
    reason: 'reason',
    raid: 'Kazeros Hard',
    scope: 'global',
    requestedByUserId: 'u-1',
    requestedByDisplayName: 'Req',
  };

  const service = makeService();
  const res = await service.sendListAddApprovalToApprovers({ name: 'Guild' }, payload, {
    beforeDeliver: async ({ approverIds }) => {
      events.push(`before:${approverIds.join(',')}`);
    },
  });
  assert.equal(res.success, true);
  assert.equal(events[0], 'before:app-1,app-2');
  assert.equal(events.length, 3);

  events.length = 0;
  await assert.rejects(
    () => service.sendListAddApprovalToApprovers({ name: 'Guild' }, payload, {
      beforeDeliver: async () => {
        events.push('before-fail');
        throw new Error('mongo_unavailable');
      },
    }),
    /mongo_unavailable/,
  );
  assert.deepEqual(events, ['before-fail'], 'no approver DM may be sent when beforeDeliver fails');
});
