import test from 'node:test';
import assert from 'node:assert/strict';

import { MIN_TRACKED_ITEM_LEVEL } from '../bot/config/itemLevelThreshold.js';
import { getSelectableRaidValues } from '../bot/models/Raid.js';
import { buildMultiaddTemplate } from '../bot/services/multiadd/template.js';

test('multiadd instructions sheet states the tracked item level gate', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildMultiaddTemplate());

  const gateRow = [];
  workbook.getWorksheet('Instructions').eachRow((row) => {
    if (row.getCell(1).value === 'ilvl gate') gateRow.push(String(row.getCell(2).value));
  });

  assert.equal(gateRow.length, 1);
  assert.ok(gateRow[0].includes(String(MIN_TRACKED_ITEM_LEVEL)));
});

test('multiadd instructions list raid among the required columns', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildMultiaddTemplate());

  const firstCells = [];
  workbook.getWorksheet('Instructions').eachRow((row) => firstCells.push(String(row.getCell(1).value ?? '')));
  const at = (match) => firstCells.findIndex((value) => value.includes(match));

  assert.ok(at('REQUIRED COLUMNS') < firstCells.indexOf('raid'));
  assert.ok(firstCells.indexOf('raid') < at('OPTIONAL COLUMNS'));
});

test('multiadd example rows name raids the dropdown still offers', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildMultiaddTemplate());

  const entries = workbook.getWorksheet('Entries');
  const exampleRaids = [5, 6, 7].map((row) => entries.getCell(`D${row}`).value);
  const offered = getSelectableRaidValues();
  assert.deepEqual(exampleRaids.filter((raid) => !offered.includes(raid)), []);
});
