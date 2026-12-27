import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAutoCheckWelcomeEmbed } from '../bot/services/setup/autoCheckWelcome.js';
import { buildListNotifyWelcomeEmbed } from '../bot/services/setup/listNotifyWelcome.js';

// The title of a board is how the bot finds a board it no longer tracks
// (isOwnedWelcome in pinnedWelcome.js). A new title is fine for tracked boards,
// but strands untracked ones, so it changes on purpose only.
const TITLES = {
  autoCheck: ['Drop a screenshot, Artist checks it for you', 'Thả ảnh vào đây, Artist soi giúp nhé', '画像をこちらへどうぞ、Artist がお調べしますわ'],
  listNotify: ['List changes show up here', 'Thay đổi của các list hiện ở đây', 'リストの変更はこちらに届きますわ'],
};

test('the titles that identify the boards are the known ones', () => {
  const titles = (build) => ['en', 'vi', 'jp'].map((lang) => build(lang).toJSON().title);
  assert.deepEqual(titles(buildAutoCheckWelcomeEmbed), TITLES.autoCheck);
  assert.deepEqual(titles(buildListNotifyWelcomeEmbed), TITLES.listNotify);
});
