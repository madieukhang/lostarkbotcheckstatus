import test from 'node:test';
import assert from 'node:assert/strict';

import { SUPPORTED_LANGUAGES } from '../bot/locales/index.js';
import { t } from '../bot/services/i18n/index.js';

// /la-help renders each overview group as one embed field and slices it to
// Discord's 1024-character field cap, so a longer group loses its tail
// without any error.
const FIELD_VALUE_CAP = 1024;

test('every /la-help overview group fits one embed field in every language', () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    const groups = [...t('help.overview.groups', code), t('help.overview.ownerGroup', code)];
    for (const { name, lines } of groups) {
      const value = (Array.isArray(lines) ? lines : [lines]).join('\n');
      assert.ok(value.length <= FIELD_VALUE_CAP, `${code} ${name}: ${value.length} chars`);
    }
  }
});
