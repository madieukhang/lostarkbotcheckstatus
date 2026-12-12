import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection } from 'discord.js';

process.env.DISCORD_TOKEN = 'test';
process.env.CHANNEL_ID = 'test';
process.env.MONGODB_URI = 'mongodb://localhost:27017/test';

const {
  claimAutoCheckMessage,
  completeAutoCheckMessage,
  createAutoCheckMessageHandler: createAutoCheckHandler,
  isQuickAddCandidate,
  parseAutoCheckText,
  resetAutoCheckDedupeForTest,
} = await import('../bot/handlers/list/auto-check.js');

const createAutoCheckMessageHandler = (options) => createAutoCheckHandler({
  getUserOcrModeFn: async () => 'daily',
  ...options,
});

function attachmentsOf(...attachments) {
  return new Collection(attachments.map((attachment, index) => [
    attachment.id || `attachment-${index + 1}`,
    attachment,
  ]));
}

test('auto-check text parser requires the exact check prefix', () => {
  assert.equal(parseAutoCheckText('abcxyz'), null);
  assert.equal(parseAutoCheckText('checkmate abcxyz'), null);
  assert.equal(parseAutoCheckText('please check abcxyz'), null);
});

test('auto-check text parser accepts check/check: with one or many names', () => {
  assert.deepEqual(parseAutoCheckText('check abcxyz'), {
    names: ['Abcxyz'],
    invalidTokens: [],
  });
  assert.deepEqual(parseAutoCheckText('check abcxyz defuvw'), {
    names: ['Abcxyz', 'Defuvw'],
    invalidTokens: [],
  });
  assert.deepEqual(parseAutoCheckText('check abcxyz, defuvw'), {
    names: ['Abcxyz', 'Defuvw'],
    invalidTokens: [],
  });
  assert.deepEqual(parseAutoCheckText('CHECK: abcxyz, DÉFüvw\nabcxyz'), {
    names: ['Abcxyz', 'Défüvw'],
    invalidTokens: [],
  });
});

test('auto-check text parser rejects URLs, mentions, and empty payloads', () => {
  assert.deepEqual(parseAutoCheckText('check:'), {
    names: [],
    invalidTokens: [],
  });
  assert.deepEqual(parseAutoCheckText('check https://example.com <@123>'), {
    names: [],
    invalidTokens: ['https://example.com', '<@123>'],
  });
});

test('auto-check rejects duplicate in-flight message events', () => {
  resetAutoCheckDedupeForTest();

  assert.equal(claimAutoCheckMessage('message-1', 1000), true);
  assert.equal(claimAutoCheckMessage('message-1', 1001), false);

  completeAutoCheckMessage('message-1', { processed: true, now: 1002 });
});

test('auto-check remembers processed messages for the dedupe TTL', () => {
  resetAutoCheckDedupeForTest();

  assert.equal(claimAutoCheckMessage('message-2', 2000), true);
  completeAutoCheckMessage('message-2', { processed: true, now: 2001 });

  assert.equal(claimAutoCheckMessage('message-2', 3000), false);
  assert.equal(claimAutoCheckMessage('message-2', 2001 + 11 * 60 * 1000), true);

  completeAutoCheckMessage('message-2', { processed: true, now: 2001 + 11 * 60 * 1000 });
});

test('auto-check releases inactive-channel claims without marking processed', () => {
  resetAutoCheckDedupeForTest();

  assert.equal(claimAutoCheckMessage('message-3', 4000), true);
  completeAutoCheckMessage('message-3', { processed: false, now: 4001 });

  assert.equal(claimAutoCheckMessage('message-3', 4002), true);
  completeAutoCheckMessage('message-3', { processed: true, now: 4003 });
});

test('auto-check Quick Add requires a verified identity with no list hit', () => {
  assert.equal(isQuickAddCandidate({
    identityVerified: true,
    blackEntry: null,
    whiteEntry: null,
    watchEntry: null,
    trustedEntry: null,
  }), true);

  assert.equal(isQuickAddCandidate({
    identityVerified: false,
    blackEntry: null,
    whiteEntry: null,
    watchEntry: null,
    trustedEntry: null,
  }), false);

  assert.equal(isQuickAddCandidate({
    identityVerified: true,
    blackEntry: null,
    whiteEntry: null,
    watchEntry: null,
    trustedEntry: { name: 'Clauseduk' },
  }), false);
});

test('auto-check hides unresolved text candidates instead of rendering or Quick Adding them', async () => {
  resetAutoCheckDedupeForTest();
  const edits = [];
  const reactions = [];
  let formatterCalled = false;
  let cardBuilderCalled = false;
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: false,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    checkNamesAgainstListsFn: async (names) => names.map((name) => ({ name })),
    formatCheckResultsFn: () => {
      formatterCalled = true;
      return ['must-not-render'];
    },
    buildListCheckEmbedFn: () => {
      cardBuilderCalled = true;
      return { embed: { title: 'must-not-render' } };
    },
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'unverified-text-message',
    content: 'check ocrnoise',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'unverified-user', bot: false, tag: 'User#0003' },
    attachments: attachmentsOf(),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async (emoji) => reactions.push(emoji),
    reply: async () => ({
      edit: async (payload) => edits.push(payload),
    }),
  };

  await handler(message);

  assert.equal(formatterCalled, false);
  assert.equal(cardBuilderCalled, false);
  assert.equal(edits.length, 1);
  assert.match(edits[0].embeds[0].toJSON().description, /none matched lostark\.bible/u);
  assert.deepEqual(edits[0].components, []);
  assert.deepEqual(reactions, ['🔍', '⚠️']);
});

test('auto-check message handler sends prefixed text through the shared list-check card', async () => {
  resetAutoCheckDedupeForTest();
  const checked = [];
  const edits = [];
  const reactions = [];
  const languageGuilds = [];
  const renderedLangs = [];
  const inputSources = [];
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: false,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async (guildId) => {
      languageGuilds.push(guildId);
      return 'vi';
    },
    checkNamesAgainstListsFn: async (names, options) => {
      checked.push(names);
      inputSources.push(options.inputSource);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: (options) => {
      renderedLangs.push(options.lang);
      return { embed: { title: 'text-check' } };
    },
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'text-message-1',
    content: 'check abcxyz, defuvw',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'user-1', bot: false, tag: 'User#0001' },
    attachments: attachmentsOf(),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async (emoji) => reactions.push(emoji),
    reply: async () => ({
      edit: async (payload) => edits.push(payload),
    }),
  };

  await handler(message);

  assert.deepEqual(checked, [['Abcxyz', 'Defuvw']]);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].embeds[0].title, 'text-check');
  assert.equal(reactions.length, 2);
  assert.deepEqual(languageGuilds, ['guild-1']);
  assert.deepEqual(renderedLangs, ['vi']);
  assert.deepEqual(inputSources, ['text']);
});

test('auto-check message handler keeps image OCR as the priority over a text caption', async () => {
  resetAutoCheckDedupeForTest();
  const checked = [];
  const replies = [];
  const edits = [];
  const inputSources = [];
  let extracted = 0;
  let extractionOptions = null;
  const image = { id: 'image-1', contentType: 'image/png' };
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async (input, options) => {
      extracted += 1;
      assert.equal(input, image);
      assert.equal(replies.length, 1, 'status card must exist before OCR starts');
      assert.match(replies[0].embeds[0].toJSON().description, /reading \*\*1\/1\*\*/i);
      extractionOptions = options;
      return ['FromImage'];
    },
    checkNamesAgainstListsFn: async (names, options) => {
      checked.push(names);
      inputSources.push(options.inputSource);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: () => ({ embed: { title: 'image-check' } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'image-message-1',
    content: 'check CaptionMustNotWin',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'user-2', bot: false, tag: 'User#0002' },
    attachments: attachmentsOf(image),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async () => {},
    reply: async (payload) => {
      replies.push(payload);
      return { edit: async (editPayload) => edits.push(editPayload) };
    },
  };

  await handler(message);

  assert.equal(extracted, 1);
  assert.equal(extractionOptions?.refineAmbiguousDiacritics, true);
  assert.ok(extractionOptions?.suggestionCache instanceof Map);
  assert.equal(extractionOptions?.suggestionContext?.cache, extractionOptions?.suggestionCache);
  assert.deepEqual(checked, [['FromImage']]);
  assert.deepEqual(inputSources, ['ocr']);
  assert.equal(replies.length, 1);
  assert.equal(edits.at(-1).embeds[0].title, 'image-check');
});

test('auto-check reads up to three attached images sequentially and deduplicates their names', async () => {
  resetAutoCheckDedupeForTest();
  const images = [1, 2, 3, 4].map((number) => ({
    id: `batch-image-${number}`,
    contentType: 'image/png',
  }));
  const extractedOrder = [];
  const replies = [];
  const edits = [];
  const checked = [];
  let activeExtractions = 0;
  let maxActiveExtractions = 0;
  const namesByImage = new Map([
    ['batch-image-1', ['Alpha', 'Shared']],
    ['batch-image-2', ['shared', 'Beta']],
    ['batch-image-3', ['Gamma']],
  ]);
  let preferredMode = 'analysis';
  let modeReads = 0;
  const modes = [];
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    getUserOcrModeFn: async (id) => {
      assert.equal(id, 'batch-user');
      modeReads += 1;
      return preferredMode;
    },
    extractNamesFromImageFn: async (image, options) => {
      modes.push(options.mode);
      preferredMode = 'daily';
      extractedOrder.push(image.id);
      activeExtractions += 1;
      maxActiveExtractions = Math.max(maxActiveExtractions, activeExtractions);
      await new Promise((resolve) => setImmediate(resolve));
      activeExtractions -= 1;
      return namesByImage.get(image.id) || [];
    },
    checkNamesAgainstListsFn: async (names) => {
      checked.push(names);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: () => ({ embed: { title: 'batch-check' } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'batch-image-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'batch-user', bot: false, tag: 'BatchUser#0001' },
    attachments: attachmentsOf(...images),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async () => {},
    reply: async (payload) => {
      replies.push(payload);
      return { edit: async (editPayload) => edits.push(editPayload) };
    },
  };

  await handler(message);

  assert.deepEqual(extractedOrder, ['batch-image-1', 'batch-image-2', 'batch-image-3']);
  assert.deepEqual(modes, ['analysis', 'analysis', 'analysis']);
  assert.equal(modeReads, 1, 'one batch snapshots its sender mode before processing');
  assert.equal(maxActiveExtractions, 1);
  assert.deepEqual(checked, [['Alpha', 'Shared', 'Beta', 'Gamma']]);
  assert.equal(replies.length, 1);
  assert.match(replies[0].embeds[0].toJSON().description, /reading \*\*1\/3\*\*/i);
  assert.match(replies[0].embeds[0].toJSON().description, /skipped \*\*1\*\* extra/i);
  assert.equal(edits.at(-1).embeds[0].title, 'batch-check');
});

test('auto-check waits once for Gemini cooldown and retries the current image before continuing', async () => {
  resetAutoCheckDedupeForTest();
  const images = [1, 2].map((number) => ({
    id: `cooldown-image-${number}`,
    contentType: 'image/png',
  }));
  const extractedOrder = [];
  const waits = [];
  const replies = [];
  const edits = [];
  const checked = [];
  let firstImageAttempts = 0;
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    waitFn: async (delayMs) => waits.push(delayMs),
    extractNamesFromImageFn: async (image) => {
      extractedOrder.push(image.id);
      if (image.id === 'cooldown-image-1' && firstImageAttempts++ === 0) {
        const error = new Error('Gemini request failed after all models cooled down');
        error.code = 'GEMINI_MODELS_COOLING_DOWN';
        error.retryAfterMs = 30_000;
        throw error;
      }
      return [image.id === 'cooldown-image-1' ? 'Recovered' : 'Second'];
    },
    checkNamesAgainstListsFn: async (names) => {
      checked.push(names);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: () => ({ embed: { title: 'cooldown-check' } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'cooldown-image-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'cooldown-user', bot: false, tag: 'CooldownUser#0001' },
    attachments: attachmentsOf(...images),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async () => {},
    reply: async (payload) => {
      replies.push(payload);
      return { edit: async (editPayload) => edits.push(editPayload) };
    },
  };

  await handler(message);

  assert.deepEqual(extractedOrder, [
    'cooldown-image-1',
    'cooldown-image-1',
    'cooldown-image-2',
  ]);
  assert.deepEqual(waits, [30_250]);
  assert.deepEqual(checked, [['Recovered', 'Second']]);
  assert.equal(replies.length, 1, 'cooldown retry must reuse the live status card');
  assert.ok(edits.some((payload) => (
    /retrying image \*\*1\/2\*\* in \*\*30s\*\*/i.test(payload.embeds[0].toJSON().description)
  )));
  assert.equal(edits.at(-1).embeds[0].title, 'cooldown-check');
});

test('auto-check waits at most once per message when Gemini cooldown persists', async () => {
  resetAutoCheckDedupeForTest();
  const waits = [];
  const edits = [];
  const reactions = [];
  let attempts = 0;
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    waitFn: async (delayMs) => waits.push(delayMs),
    extractNamesFromImageFn: async () => {
      attempts += 1;
      if (attempts > 3) throw new Error('unbounded cooldown retry loop');
      const error = new Error('All Gemini models are temporarily cooling down');
      error.code = 'GEMINI_MODELS_COOLING_DOWN';
      error.retryAfterMs = 15_000;
      throw error;
    },
    checkNamesAgainstListsFn: async () => {
      throw new Error('list check should not run when all images fail');
    },
    formatCheckResultsFn: () => [],
    buildListCheckEmbedFn: () => ({ embed: {} }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'cooldown-cap-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'cooldown-cap-user', bot: false, tag: 'CapUser#0001' },
    attachments: attachmentsOf({ id: 'cooldown-cap-image-1', contentType: 'image/png' }),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async (emoji) => reactions.push(emoji),
    reply: async () => ({ edit: async (payload) => edits.push(payload) }),
  };

  await handler(message);

  assert.equal(attempts, 2, 'must try once, wait once, retry once, then fail');
  assert.deepEqual(waits, [15_250]);
  assert.ok(reactions.includes('❌'));
  assert.ok(edits.length > 0);
});

test('auto-check scales the name cap across multiple attached images', async () => {
  resetAutoCheckDedupeForTest();
  const firstParty = [
    'Alphaone', 'Alphatwo', 'Alphathree', 'Alphafour',
    'Alphafive', 'Alphasix', 'Alphaseven', 'Alphaeight',
  ];
  const secondParty = ['Betaone', 'Betatwo', 'Betathree', 'Betafour', 'Betafive'];
  const checked = [];
  let renderOptions = null;
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async (image) => (
      image.id === 'scaled-image-1' ? firstParty : secondParty
    ),
    checkNamesAgainstListsFn: async (names) => {
      checked.push(names);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: (options) => {
      renderOptions = options;
      return { embed: { title: 'scaled-check' } };
    },
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'scaled-image-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'scaled-user', bot: false, tag: 'ScaledUser#0001' },
    attachments: attachmentsOf(
      { id: 'scaled-image-1', contentType: 'image/png' },
      { id: 'scaled-image-2', contentType: 'image/png' },
    ),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async () => {},
    reply: async () => ({ edit: async () => {} }),
  };

  await handler(message);

  assert.deepEqual(checked, [[...firstParty, ...secondParty]]);
  assert.equal(renderOptions.limitedNamesCount, 13);
  assert.equal(renderOptions.ignoredCount, 0);
  assert.equal(renderOptions.maxNames, 16);
});

test('auto-check queues rapid image messages instead of dropping them to cooldown', async () => {
  resetAutoCheckDedupeForTest();
  let releaseFirstCheck;
  let markFirstCheckStarted;
  const firstCheckGate = new Promise(resolve => { releaseFirstCheck = resolve; });
  const firstCheckStarted = new Promise(resolve => { markFirstCheckStarted = resolve; });
  let releaseFirstExtraction;
  let markFirstExtractionStarted;
  const firstExtractionGate = new Promise((resolve) => {
    releaseFirstExtraction = resolve;
  });
  const firstExtractionStarted = new Promise((resolve) => {
    markFirstExtractionStarted = resolve;
  });
  const extractedOrder = [];
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async (image) => {
      extractedOrder.push(image.id);
      if (image.id === 'queued-image-1') {
        markFirstExtractionStarted();
        await firstExtractionGate;
      }
      const number = image.id.split('-').at(-1);
      return [image.id === 'queued-image-1' ? 'First' : `Name${number}`];
    },
    checkNamesAgainstListsFn: async (names) => {
      if (names[0] === 'First') {
        markFirstCheckStarted();
        await firstCheckGate;
      }
      return names.map(name => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: ({ results }) => ({ embed: { title: results[0].name } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });

  // Three members post in turn, so the shared eight-request cap is reached
  // before any one member's own allowance.
  function createQueuedMessage(number) {
    const replies = [];
    const edits = [];
    return {
      replies,
      edits,
      message: {
        id: `queued-message-${number}`,
        content: '',
        channelId: 'channel-1',
        guild: { id: 'guild-1' },
        author: { id: `queue-user-${Math.ceil(number / 3)}`, bot: false, tag: 'QueueUser#0001' },
        attachments: attachmentsOf({
          id: `queued-image-${number}`,
          contentType: 'image/png',
        }),
        channel: { name: 'loa-check' },
        reactions: { cache: { get: () => null } },
        react: async () => {},
        reply: async (payload) => {
          replies.push(payload);
          return { edit: async (editPayload) => edits.push(editPayload) };
        },
      },
    };
  }

  const requests = Array.from({ length: 9 }, (_, index) => createQueuedMessage(index + 1));
  const accepted = requests.slice(0, 8);
  const rejected = requests.at(-1);
  const firstRun = handler(accepted[0].message);
  await firstExtractionStarted;
  const queuedRuns = accepted.slice(1).map(request => handler(request.message));
  const rejectedRun = handler(rejected.message);
  await new Promise((resolve) => setImmediate(resolve));
  await rejectedRun;

  assert.deepEqual(extractedOrder, ['queued-image-1']);
  assert.equal(accepted[1].replies.length, 1);
  assert.match(accepted[1].replies[0].embeds[0].toJSON().description, /queued/i);
  assert.match(accepted[1].replies[0].embeds[0].toJSON().description, /\*\*1\*\* image request/i);
  assert.equal(rejected.replies.length, 1);
  assert.match(rejected.replies[0].embeds[0].toJSON().title, /queue is full/i);
  assert.equal(claimAutoCheckMessage(rejected.message.id), true,
    'a queue-full request must be immediately retryable');
  completeAutoCheckMessage(rejected.message.id, { processed: false });

  releaseFirstExtraction();
  await firstCheckStarted;
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.deepEqual(extractedOrder, accepted.map((_, index) => `queued-image-${index + 1}`),
      'The bounded queue must drain while the first request is still checking lists');
  } finally {
    releaseFirstCheck();
  }
  await Promise.all([firstRun, ...queuedRuns]);

  assert.deepEqual(extractedOrder, accepted.map((_, index) => `queued-image-${index + 1}`));
  assert.equal(accepted[0].edits.at(-1).embeds[0].title, 'First');
  assert.equal(accepted[1].edits.at(-1).embeds[0].title, 'Name2');
});

test('auto-check keeps partial results when one image OCR attempt fails', async () => {
  resetAutoCheckDedupeForTest();
  const extractedOrder = [];
  const checked = [];
  const replies = [];
  const edits = [];
  const reactions = [];
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async (image) => {
      extractedOrder.push(image.id);
      if (image.id === 'partial-image-1') throw new Error('temporary Gemini failure');
      return ['Survivor'];
    },
    checkNamesAgainstListsFn: async (names) => {
      checked.push(names);
      return names.map((name) => ({ name, blackEntry: { name } }));
    },
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: () => ({ embed: { title: 'partial-check' } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'partial-image-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'partial-user', bot: false, tag: 'PartialUser#0001' },
    attachments: attachmentsOf(
      { id: 'partial-image-1', contentType: 'image/png' },
      { id: 'partial-image-2', contentType: 'image/png' },
    ),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async (emoji) => reactions.push(emoji),
    reply: async (payload) => {
      replies.push(payload);
      return { edit: async (editPayload) => edits.push(editPayload) };
    },
  };

  await handler(message);

  assert.deepEqual(extractedOrder, ['partial-image-1', 'partial-image-2']);
  assert.deepEqual(checked, [['Survivor']]);
  assert.equal(replies.length, 1);
  const finalEdit = edits.at(-1);
  assert.equal(finalEdit.embeds[0].title, 'partial-check');
  assert.match(finalEdit.embeds[1].toJSON().title, /some images could not be read/i);
  assert.match(finalEdit.embeds[1].toJSON().description, /\*\*1\/2\*\*/u);
  assert.deepEqual(reactions, ['🔍', '⚠️']);
});

test('auto-check replaces the live status card when image processing fails', async () => {
  resetAutoCheckDedupeForTest();
  const replies = [];
  const edits = [];
  const reactions = [];
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async () => {
      assert.equal(replies.length, 1);
      throw new Error('OCR timed out');
    },
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const message = {
    id: 'failed-image-message',
    content: '',
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'failed-image-user', bot: false, tag: 'FailedUser#0001' },
    attachments: attachmentsOf({ id: 'failed-image', contentType: 'image/png' }),
    channel: { name: 'loa-check' },
    reactions: { cache: { get: () => null } },
    react: async (emoji) => reactions.push(emoji),
    reply: async (payload) => {
      replies.push(payload);
      return { edit: async (editPayload) => edits.push(editPayload) };
    },
  };

  await handler(message);

  assert.equal(replies.length, 1, 'failure must reuse the existing status reply');
  assert.equal(edits.length, 1);
  assert.match(edits[0].embeds[0].toJSON().title, /could not finish/i);
  assert.deepEqual(reactions, ['🔍', '❌']);
});

test('one member can keep at most three screenshot checks waiting', async () => {
  resetAutoCheckDedupeForTest();
  let releaseFirst;
  let markFirstStarted;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const firstStarted = new Promise((resolve) => { markFirstStarted = resolve; });
  const handler = createAutoCheckMessageHandler({
    client: { user: { id: 'bot-user' } },
    imageChecksEnabled: true,
    isAutoCheckChannelFn: async () => true,
    getGuildLanguageFn: async () => 'en',
    extractNamesFromImageFn: async (image) => {
      if (image.id === 'own-image-1') {
        markFirstStarted();
        await firstGate;
      }
      return ['Name'];
    },
    checkNamesAgainstListsFn: async (names) => names.map((name) => ({ name, blackEntry: { name } })),
    formatCheckResultsFn: () => ['formatted'],
    buildListCheckEmbedFn: ({ results }) => ({ embed: { title: results[0].name } }),
    buildAutoCheckEvidenceRowFn: () => null,
  });
  const messages = Array.from({ length: 4 }, (_, index) => {
    const replies = [];
    return {
      replies,
      message: {
        id: `own-message-${index + 1}`,
        content: '',
        channelId: 'channel-1',
        guild: { id: 'guild-1' },
        author: { id: 'busy-user', bot: false, tag: 'Busy#0001' },
        attachments: attachmentsOf({ id: `own-image-${index + 1}`, contentType: 'image/png' }),
        channel: { name: 'loa-check' },
        reactions: { cache: { get: () => null } },
        react: async () => {},
        reply: async (payload) => {
          replies.push(payload);
          return { edit: async () => {} };
        },
      },
    };
  });

  const firstRun = handler(messages[0].message);
  await firstStarted;
  const runs = messages.slice(1).map(({ message }) => handler(message));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  // Read the fourth reply before the first check is released, so a fourth
  // request that queued instead of being refused shows up as a failure.
  const fourthTitle = messages[3].replies[0]?.embeds[0].toJSON().title || '';
  releaseFirst();
  await Promise.all([firstRun, ...runs]);

  assert.match(fourthTitle, /screenshots waiting/i);
  assert.equal(messages[1].replies.length > 0, true, 'the second request queued');
});
