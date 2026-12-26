import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';

import { buildCommands } from '../bot/commands/index.js';
import { buildMultiaddTemplate } from '../bot/services/multiadd/template.js';
import {
  getRaidAutocompleteChoices,
  getSelectableRaidValues,
  resolveListAddRaidLabel,
  resolveRaidLabel,
} from '../bot/models/Raid.js';

const { createAutocompleteRoutes } = await import('../bot/app/interaction-router.js');

function findListOption(subcommandName, optionName) {
  const list = buildCommands().find((command) => command.name === 'la-list');
  const subcommand = list.options.find((option) => option.name === subcommandName);
  return subcommand.options.find((option) => option.name === optionName);
}

test('/la-list add and edit raid options use dynamic autocomplete', () => {
  const addRaid = findListOption('add', 'raid');
  const editRaid = findListOption('edit', 'raid');

  assert.equal(addRaid.autocomplete, true);
  assert.equal(addRaid.max_length, 100);
  assert.equal(addRaid.choices, undefined);
  assert.equal(editRaid.autocomplete, true);
  assert.equal(editRaid.max_length, 100);
  assert.equal(editRaid.choices, undefined);
});

test('Guardian Raid is a canonical option for blacklist add and edit flows', () => {
  const choice = { name: 'Guardian Raid', value: 'Guardian Raid' };

  assert.deepEqual(
    getRaidAutocompleteChoices('').find(({ value }) => value === 'Guardian Raid'),
    choice,
  );
  assert.deepEqual(getRaidAutocompleteChoices('guardian'), [choice]);
  assert.equal(resolveListAddRaidLabel('black', 'guardian raid'), 'Guardian Raid');
  assert.equal(resolveRaidLabel('guardian raid'), 'Guardian Raid');
  assert.equal(getSelectableRaidValues().includes('Guardian Raid'), true);
});

test('limited Brel choice uses a durable value and expires at Vietnam midnight', () => {
  const beforeCutoff = { now: '2026-09-01T16:59:59.999Z' };
  const atCutoff = { now: '2026-09-01T17:00:00.000Z' };

  assert.deepEqual(
    getRaidAutocompleteChoices('', beforeCutoff).find(({ value }) => value === 'Brel Extreme (Limited)'),
    {
      name: 'Brel Extreme (Limited Time) Choose',
      value: 'Brel Extreme (Limited)',
    },
  );
  assert.equal(
    getRaidAutocompleteChoices('', atCutoff).some(({ value }) => value === 'Brel Extreme (Limited)'),
    false,
  );
  assert.equal(
    getSelectableRaidValues(atCutoff).includes('Brel Extreme (Limited)'),
    false,
  );
});

test('Mordum is hidden from new choices while historical raid values still normalize', () => {
  assert.equal(getRaidAutocompleteChoices('').some(({ value }) => value === 'Mordum Hard'), false);
  assert.deepEqual(getRaidAutocompleteChoices('Mordum'), []);
  assert.equal(resolveRaidLabel('Mordum Hard'), 'Mordum Hard');
  assert.equal(
    resolveRaidLabel('Brel Extreme (Limited Time) Choose'),
    'Brel Extreme (Limited)',
  );
  assert.equal(resolveRaidLabel('Brel Extreme (Limited)'), 'Brel Extreme (Limited)');
});

test('normal raids are hidden from selectors but remain valid historical values', () => {
  const normalRaids = ['Act4 Nor', 'Kazeros Nor', 'Serca Nor'];
  const selectableValues = getSelectableRaidValues();

  for (const raid of normalRaids) {
    assert.equal(selectableValues.includes(raid), false);
    assert.equal(resolveRaidLabel(raid), raid);
  }
  assert.deepEqual(getRaidAutocompleteChoices('Nor'), [
    { name: 'Belgardin Nor', value: 'Belgardin Nor' },
  ]);
  assert.equal(selectableValues.includes('Serca Hard'), true);
  assert.equal(selectableValues.includes('Serca NM'), true);
  assert.equal(selectableValues.some((raid) => raid.startsWith('Secra')), false);
  assert.deepEqual(
    selectableValues.filter((raid) => raid.startsWith('Horizon ')),
    ['Horizon Lv3'],
  );
});

test('Act4 Hard is hidden from new choices but remains a valid historical value', () => {
  assert.deepEqual(getRaidAutocompleteChoices('Act4'), []);
  assert.equal(getSelectableRaidValues().includes('Act4 Hard'), false);
  assert.equal(resolveRaidLabel('act4 hard'), 'Act4 Hard');
});

test('Horizon Lv1 and Lv2 are hidden from new choices but remain valid historical values', () => {
  assert.deepEqual(getRaidAutocompleteChoices('Horizon'), [
    { name: 'Horizon Lv3', value: 'Horizon Lv3' },
  ]);
  for (const raid of ['Horizon Lv1', 'Horizon Lv2']) {
    assert.equal(getSelectableRaidValues().includes(raid), false, raid);
    assert.equal(resolveRaidLabel(raid), raid);
  }
});

test('Belgardin Nor, Hard and NM are offered right after Horizon', () => {
  const selectableValues = getSelectableRaidValues();
  const horizonEnd = selectableValues.indexOf('Horizon Lv3');
  assert.deepEqual(
    selectableValues.slice(horizonEnd + 1, horizonEnd + 4),
    ['Belgardin Nor', 'Belgardin Hard', 'Belgardin NM'],
  );
  assert.deepEqual(getRaidAutocompleteChoices('belg'), [
    { name: 'Belgardin Nor', value: 'Belgardin Nor' },
    { name: 'Belgardin Hard', value: 'Belgardin Hard' },
    { name: 'Belgardin NM', value: 'Belgardin NM' },
  ]);
  assert.equal(resolveRaidLabel('  belgardin nm  '), 'Belgardin NM');
});

test('Other is the last raid choice on every list and every add path', async () => {
  assert.equal(getSelectableRaidValues().at(-1), 'Other');
  assert.deepEqual(getRaidAutocompleteChoices('oth'), [{ name: 'Other', value: 'Other' }]);
  for (const type of ['black', 'white', 'watch']) {
    assert.equal(resolveListAddRaidLabel(type, '  other  '), 'Other', type);
  }

  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildMultiaddTemplate());
  const formula = workbook.getWorksheet('Entries').getCell('D9').dataValidation.formulae[0];
  assert.match(formula, /,Other"$/);
});

test('Brel autocomplete hides at the cutoff but keeps the selected storage label', () => {
  assert.deepEqual(
    getRaidAutocompleteChoices('Brel', { now: '2026-09-01T16:59:59.999Z' }),
    [{
      name: 'Brel Extreme (Limited Time) Choose',
      value: 'Brel Extreme (Limited)',
    }],
  );
  assert.deepEqual(
    getRaidAutocompleteChoices('Brel Extreme (Limited)', {
      allowCustom: true,
      now: '2026-09-01T17:00:00.000Z',
    }),
    [],
  );
});

test('multiadd raid dropdown follows the same retired and limited choice policy', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const readRaidFormula = async (now) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildMultiaddTemplate({ now }));
    return workbook.getWorksheet('Entries').getCell('D9').dataValidation.formulae[0];
  };

  const beforeCutoff = await readRaidFormula('2026-09-01T16:59:59.999Z');
  assert.match(beforeCutoff, /Guardian Raid/);
  assert.match(beforeCutoff, /Brel Extreme \(Limited\)/);
  assert.doesNotMatch(beforeCutoff, /Mordum Hard/);

  const atCutoff = await readRaidFormula('2026-09-01T17:00:00.000Z');
  assert.match(atCutoff, /Guardian Raid/);
  assert.doesNotMatch(atCutoff, /Brel Extreme \(Limited\)/);
  assert.doesNotMatch(atCutoff, /Mordum Hard/);
});

test('watchlist raid autocomplete offers the typed custom label plus canonical matches', () => {
  assert.deepEqual(getRaidAutocompleteChoices('Serca', { allowCustom: true }), [
    { name: 'Custom · Serca', value: 'Serca' },
    { name: 'Serca Hard', value: 'Serca Hard' },
    { name: 'Serca NM', value: 'Serca NM' },
  ]);
  assert.deepEqual(getRaidAutocompleteChoices('Custom Gate', { allowCustom: false }), []);
});

test('raid normalization accepts custom labels only when watchlist opts in', () => {
  assert.equal(resolveRaidLabel('  serca hard  '), 'Serca Hard');
  // The former spelling still resolves, and is stored with the right one.
  assert.equal(resolveRaidLabel('Secra Hard'), 'Serca Hard');
  assert.equal(resolveRaidLabel('secra nm'), 'Serca NM');
  assert.equal(resolveRaidLabel('Secra Nor'), 'Serca Nor');
  assert.equal(resolveRaidLabel('  Event Gate  ', { allowCustom: true }), 'Event Gate');
  assert.equal(resolveRaidLabel('Event Gate'), null);
  assert.equal(resolveRaidLabel('   ', { allowCustom: true }), '');
  assert.equal(resolveListAddRaidLabel('watch', 'Event Gate'), 'Event Gate');
  assert.equal(resolveListAddRaidLabel('black', 'Event Gate'), null);
  assert.equal(resolveListAddRaidLabel('white', 'Event Gate'), null);
});

test('la-list autocomplete route supports edit and custom add for type:watch', async () => {
  const route = createAutocompleteRoutes()['la-list'];
  const responses = [];
  let subcommand = 'add';
  const interaction = {
    options: {
      getFocused: () => ({ name: 'raid', value: 'Event Gate' }),
      getSubcommand: () => subcommand,
      getString: () => 'watch',
    },
    respond: async (choices) => responses.push(choices),
  };

  await route(interaction);
  assert.deepEqual(responses[0], [{ name: 'Custom · Event Gate', value: 'Event Gate' }]);

  interaction.options.getString = () => 'black';
  await route(interaction);
  assert.deepEqual(responses[1], []);

  subcommand = 'edit';
  interaction.options.getFocused = () => ({ name: 'raid', value: 'Serca Hard' });
  await route(interaction);
  assert.deepEqual(responses[2], [{ name: 'Serca Hard', value: 'Serca Hard' }]);
});

test('a long custom raid label never ends its choice name on half an emoji', () => {
  // "Custom · " is 9 units, so the emoji's two units sit at 99 and 100.
  const [custom] = getRaidAutocompleteChoices(`${'x'.repeat(90)}😀tail`, { allowCustom: true });
  assert.equal(custom.name, `Custom · ${'x'.repeat(90)}`);
});
