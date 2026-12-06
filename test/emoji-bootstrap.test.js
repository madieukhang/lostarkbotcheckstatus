import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  bootstrapEmojiFolder,
  bootstrapSupportEmoji,
  getEmojiAssetDirs,
} from '../bot/services/discord/emoji-bootstrap.js';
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

test('every support icon file is a known key and is uploaded into the support icon map', async () => {
  const { supportIconsDir } = getEmojiAssetDirs();
  const fileBases = fs.readdirSync(supportIconsDir).map((file) => path.parse(file).name);
  assert.ok(fileBases.includes('brand_bard'));
  for (const fileBase of fileBases) assert.ok(SUPPORT_ICON_KEYS.has(fileBase), `${fileBase} is a known support icon key`);

  let nextId = 0;
  const client = {
    application: { id: 'app-1' },
    rest: {
      get: async () => [],
      delete: async () => undefined,
      post: async (_route, { body }) => ({ id: `emoji-${nextId += 1}`, name: body.name }),
    },
  };
  try {
    const result = await bootstrapSupportEmoji(client, { mutationDelayMs: 0 });
    assert.equal(result.uploaded, fileBases.length);
    assert.match(getSupportIconEmoji('brand', 'Bard'), /^<:brand_bard_[0-9a-f]{6}:emoji-[0-9]+>$/);
    assert.equal(getSupportIconEmoji('brand', 'Sorceress'), '');
  } finally {
    for (const key of Object.keys(SUPPORT_ICON_EMOJI_MAP)) delete SUPPORT_ICON_EMOJI_MAP[key];
  }
});
