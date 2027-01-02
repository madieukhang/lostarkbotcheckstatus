import test from 'node:test';
import assert from 'node:assert/strict';

import { parseServerStatuses, STATUS } from '../bot/monitor/serverStatus.js';

const silentLogger = { log() {}, error() {} };
const rowClass = 'ags-ServerStatus-content-responses-response-server';
const nameClass = 'ags-ServerStatus-content-responses-response-server-name';
const statusClass = 'ags-ServerStatus-content-responses-response-server-status';

function fixture({ ariaLabel = null, modifier = '' } = {}) {
  const aria = ariaLabel === null ? '' : ` aria-label="${ariaLabel}"`;
  return `
    <div class="${rowClass}">
      <div class="${statusClass}${modifier ? ` ${statusClass}--${modifier}` : ''}"></div>
      <div class="${nameClass}"${aria}>Thaemine</div>
    </div>
  `;
}

test('Thaemine busy/full aria labels are definitive online states', async () => {
  for (const ariaLabel of ['Thaemine is busy', 'Thaemine is full']) {
    const statuses = await parseServerStatuses(
      fixture({ ariaLabel }),
      ['Thaemine'],
      { logger: silentLogger },
    );
    assert.equal(statuses.get('Thaemine'), STATUS.ONLINE);
  }
});

test('unknown Thaemine aria text falls through to the CSS modifier', async () => {
  const statuses = await parseServerStatuses(
    fixture({ ariaLabel: 'Thaemine status unavailable', modifier: 'busy' }),
    ['Thaemine'],
    { logger: silentLogger },
  );
  assert.equal(statuses.get('Thaemine'), STATUS.ONLINE);
});

test('Thaemine base status class without a modifier means offline', async () => {
  const statuses = await parseServerStatuses(fixture(), ['Thaemine'], { logger: silentLogger });
  assert.equal(statuses.get('Thaemine'), STATUS.OFFLINE);
});

test('a maintenance class wins over an offline aria label, so the wrench is never read as offline', async () => {
  const lines = [];
  const statuses = await parseServerStatuses(
    fixture({ ariaLabel: 'Thaemine is offline', modifier: 'maintenance' }),
    ['Thaemine'],
    { logger: { log: (line) => lines.push(line), error() {} } },
  );
  assert.equal(statuses.get('Thaemine'), STATUS.MAINTENANCE);
  // Both signals reach the log, so a real maintenance shows how the page marks it.
  assert.ok(lines.some((line) => line.includes('"Thaemine is offline"') && line.includes('--maintenance')), lines.join('\n'));
});

test('an online aria label still wins over a stale offline class', async () => {
  const statuses = await parseServerStatuses(
    fixture({ ariaLabel: 'Thaemine is online' }),
    ['Thaemine'],
    { logger: silentLogger },
  );
  assert.equal(statuses.get('Thaemine'), STATUS.ONLINE);
});

test('aria-label fallback accepts standalone status labels for the server', async () => {
  const cases = [
    ['Thaemine is online', STATUS.ONLINE],
    ['Thaemine is busy', STATUS.ONLINE],
    ['Thaemine is full', STATUS.ONLINE],
    ['Thaemine is offline', STATUS.OFFLINE],
    ['Thaemine is in maintenance', STATUS.MAINTENANCE],
    ['Thaemine: online', STATUS.ONLINE],
  ];
  for (const [label, expected] of cases) {
    const statuses = await parseServerStatuses(
      `<div aria-label="${label}">Thaemine</div>`,
      ['Thaemine'],
      { logger: silentLogger },
    );
    assert.equal(statuses.get('Thaemine'), expected, label);
  }
});

test('aria-label fallback ignores labels that carry extra text or another server name', async () => {
  const labels = [
    'Thaemine server online news',
    'Thaemine is online news',
    'Thaemine full patch notes',
    'Thaemine is not online',
    'Thaemine will be online on Wednesday',
    'Thaemine2 is online',
  ];
  for (const label of labels) {
    const statuses = await parseServerStatuses(
      `<div aria-label="${label}">News</div>`,
      ['Thaemine'],
      { logger: silentLogger },
    );
    assert.equal(statuses.get('Thaemine'), STATUS.UNKNOWN, label);
  }
});
