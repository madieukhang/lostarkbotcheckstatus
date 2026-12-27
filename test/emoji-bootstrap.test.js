import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  bootstrapEmojiFolder,
  bootstrapHelpEmoji,
  bootstrapSupportEmoji,
  getEmojiAssetDirs,
} from '../bot/services/discord/emoji-bootstrap.js';
import { HELP_ICON_EMOJI_MAP, getHelpIcon } from '../bot/models/HelpIcon.js';
import { SUPPORT_ICON_EMOJI_MAP, SUPPORT_ICON_KEYS, getSupportIconEmoji } from '../bot/models/SupportIcon.js';

test('LoaLogs emoji bootstrap resolves class icons from the repo assets folder', () => {
  const { classIconsDir } = getEmojiAssetDirs();
  assert.ok(fs.existsSync(path.join(classIconsDir, 'bard.png')));
  assert.doesNotMatch(classIconsDir.replace(/\\/g, '/'), /\/bot\/assets\//);
});

test('LoaLogs emoji bootstrap uploads canonical art once and reuses it for aliases', async () => {
  const { classIconsDir } = getEmojiAssetDirs();
  const postedNames = [];
  const client = {
    application: { id: 'app-1' },
    rest: {
      get: async () => [],
      delete: async () => undefined,
      post: async (_route, { body }) => {
        postedNames.push(body.name);
        return { id: 'emoji-1', name: body.name };
      },
    },
  };
  const emojiMap = {};
  const result = await bootstrapEmojiFolder(client, {
    namespace: 'test-emoji',
    iconsDir: classIconsDir,
    emojiMap,
    resolveDisplayKey: (fileBase) => (
      ['soulmaster', 'force_master'].includes(fileBase) ? fileBase : null
    ),
    aliasGroups: [['soulmaster', 'force_master']],
    mutationDelayMs: 0,
  });

  assert.equal(postedNames.length, 1);
  assert.match(postedNames[0], /^soulmaster_[0-9a-f]{6}$/);
  assert.equal(result.uploaded, 1);
  assert.equal(result.aliasResolved, 1);
  assert.equal(result.total, 2);
  assert.equal(emojiMap.soulmaster, emojiMap.force_master);
});

test('every support icon file is a known support icon key', () => {
  for (const file of fs.readdirSync(getEmojiAssetDirs().supportIconsDir)) {
    const { name } = path.parse(file);
    assert.ok(SUPPORT_ICON_KEYS.has(name), `${name} is a known support icon key`);
  }
});

for (const { bootstrap, folder, map, read, known, unknown } of [
  { bootstrap: bootstrapSupportEmoji, folder: 'supportIconsDir', map: SUPPORT_ICON_EMOJI_MAP, read: getSupportIconEmoji, known: 'brand', unknown: 'brand_bard' },
  { bootstrap: bootstrapHelpEmoji, folder: 'helpIconsDir', map: HELP_ICON_EMOJI_MAP, read: getHelpIcon, known: 'home', unknown: 'nothing' },
]) {
  test(`${bootstrap.name} uploads every file of its folder and fills its map`, async () => {
    let nextId = 0;
    const client = {
      application: { id: 'app-1' },
      rest: {
        get: async () => [],
        delete: async () => undefined,
        post: async (_route, { body }) => ({ id: `${nextId += 1}`, name: body.name }),
      },
    };
    try {
      const result = await bootstrap(client, { mutationDelayMs: 0 });
      assert.equal(result.uploaded, fs.readdirSync(getEmojiAssetDirs()[folder]).length);
      assert.match(read(known), /^<:[a-z_]+_[0-9a-f]{6}:[0-9]+>$/);
      assert.equal(read(unknown), '');
    } finally {
      for (const key of Object.keys(map)) delete map[key];
    }
  });
}
