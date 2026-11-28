import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { listJsFiles } from './helpers/list-js-files.js';

test('interactive component labels and placeholders are locale-routed', () => {
  const botDir = join(process.cwd(), 'bot');
  const offenders = [];

  for (const file of listJsFiles(botDir, { skipDirs: ['locales'] })) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = line.match(/\.(setLabel|setPlaceholder)\(\s*(['"`])/);
      if (!match) return;
      if (match[2] === '`' && line.includes('${')) return;
      offenders.push(`${relative(process.cwd(), file)}:${index + 1}: ${line.trim()}`);
    });
  }

  assert.deepEqual(offenders, []);
});
