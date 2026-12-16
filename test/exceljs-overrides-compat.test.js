import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

test('ExcelJS remains compatible with the patched uuid and unzipper overrides', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Entries');
  sheet.addRows([['Alice', 1], ['Bob', 2]]);
  sheet.addConditionalFormatting({
    ref: 'B1:B2',
    rules: [{
      type: 'dataBar',
      cfvo: [{ type: 'min' }, { type: 'max' }],
      color: { argb: 'FF638EC6' },
    }],
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(buffer);

  assert.deepEqual([...buffer.subarray(0, 2)], [0x50, 0x4b]);
  assert.equal(reloaded.getWorksheet('Entries').conditionalFormattings.length, 1);

  // Also exercise WorkbookReader, which loads the overridden `unzipper` package.
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buffer]), {
    worksheets: 'emit',
  });
  const streamedRows = [];
  for await (const worksheetReader of reader) {
    for await (const row of worksheetReader) {
      streamedRows.push(row.values.slice(1));
    }
  }
  assert.deepEqual(streamedRows, [['Alice', 1], ['Bob', 2]]);
});
