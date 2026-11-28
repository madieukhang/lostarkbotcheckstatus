import mongoose from 'mongoose';

import { disconnectDB } from '../../bot/db.js';
import UserPreference from '../../bot/models/UserPreference.js';
import { clearUserLanguageCache } from '../../bot/services/i18n/index.js';

/**
 * Stub Mongo connection and UserPreference lookup to resolve an English viewer,
 * clearing the language cache and disconnecting cleanly after the test.
 * @param {import('node:test').TestContext} t
 * @param {{ silenceConsole?: boolean }} [options]
 */
export function stubEnglishViewer(t, { silenceConsole = false } = {}) {
  t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(UserPreference, 'findOne', () => ({ lean: async () => ({ language: 'en' }) }));
  if (silenceConsole) {
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});
  }
  clearUserLanguageCache();
  t.after(async () => {
    clearUserLanguageCache();
    await disconnectDB();
  });
}
