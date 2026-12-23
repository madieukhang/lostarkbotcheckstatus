import test from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const { findRosterSnapshot, higherItemLevel, saveRosterSnapshotsBestEffort, upsertRosterSnapshots } = await import('../bot/services/roster/rosterSnapshots.js');

test('findRosterSnapshot resolves null on a failed read and leaves one warning', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const RosterSnapshotModel = {
    findOne: () => ({ collation() { return this; }, lean: async () => { throw new Error('db down'); } }),
  };

  assert.equal(await findRosterSnapshot('Main', { RosterSnapshotModel }), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments.join(' ')), /db down/);
});

test('upsertRosterSnapshots stores one normalized bulk update per roster character', async () => {
  let operations;
  const result = await upsertRosterSnapshots([
    { name: 'Main', classId: 'bard', itemLevel: '1,745.83', combatScore: '4501.2' },
    { name: 'Alt', classId: 'blade', itemLevel: 1710, combatScore: '?' },
    { name: '', classId: 'warlord', itemLevel: 1700 },
  ], 'Main', {
    RosterSnapshotModel: {
      async bulkWrite(received) { operations = received; return { ok: 1 }; },
    },
    now: new Date('2026-07-10T00:00:00.000Z'),
  });

  assert.equal(result.ok, 1);
  assert.equal(operations.length, 2);
  assert.deepEqual(operations[0], {
    updateOne: {
      filter: { name: 'Main' },
      update: { $set: {
        itemLevel: 1745.83,
        classId: 'bard',
        combatScore: '4501.2',
        rosterName: 'Main',
        updatedAt: new Date('2026-07-10T00:00:00.000Z'),
      } },
      upsert: true,
      collation: { locale: 'en', strength: 2 },
    },
  });
  assert.equal('combatScore' in operations[1].updateOne.update.$set, false);
});

test('upsertRosterSnapshots is a no-op for an empty roster', async () => {
  let called = false;
  const result = await upsertRosterSnapshots([], 'Main', {
    RosterSnapshotModel: { async bulkWrite() { called = true; } },
  });

  assert.equal(result, null);
  assert.equal(called, false);
});

test('saveRosterSnapshotsBestEffort saves through the upsert and logs a failure instead of throwing', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const calls = [];
  const roster = [{ name: 'Shawlion', itemLevel: 1755 }];
  await saveRosterSnapshotsBestEffort(roster, 'Shawlion', {
    label: '[test]',
    upsertFn: async (...args) => { calls.push(args); throw new Error('database down'); },
  });
  assert.deepEqual(calls, [[roster, 'Shawlion']]);
  assert.equal(warn.mock.callCount(), 1);
  const logged = warn.mock.calls[0].arguments.join(' ');
  assert.ok(logged.startsWith('[test] ') && logged.includes('database down'), logged);
});

test('higherItemLevel parses comma-formatted item levels from HTML roster records', () => {
  assert.equal(higherItemLevel(1725, '1,755.00'), 1755);
  assert.equal(higherItemLevel('1,745.83', 1710), 1745.83);
  assert.equal(higherItemLevel(null, undefined, 'invalid'), 0);
});

test('a snapshot save without class or item level keeps the stored ones', async () => {
  const { upsertRosterSnapshots } = await import('../bot/services/roster/rosterSnapshots.js');
  const operations = [];
  await upsertRosterSnapshots(
    [{ name: 'Partialname', itemLevel: 0, classId: '', combatScore: '', world: '' }],
    'Roster',
    { RosterSnapshotModel: { bulkWrite: async (ops) => { operations.push(...ops); return {}; } } },
  );
  const set = operations[0].updateOne.update.$set;
  assert.equal('itemLevel' in set, false);
  assert.equal('classId' in set, false);
  assert.equal(set.rosterName, 'Roster');
});

test('upsertRosterSnapshots honors per-record rosterName in mixed-roster batches', async () => {
  const operations = [];
  await upsertRosterSnapshots([
    { name: 'AltA', classId: 'bard', itemLevel: 1730, combatScore: '3200', rosterName: 'MainA' },
    { name: 'SoloB', classId: 'blade', itemLevel: 1740, combatScore: '3800' },
  ], '', {
    RosterSnapshotModel: { bulkWrite: async (ops) => { operations.push(...ops); return {}; } },
  });

  assert.equal(operations[0].updateOne.update.$set.rosterName, 'MainA');
  assert.equal(operations[1].updateOne.update.$set.rosterName, 'SoloB');
});
