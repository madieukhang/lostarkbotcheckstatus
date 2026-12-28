import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const { buildDecidedApprovalPayload, buildListAddApprovalEmbed } = await import('../bot/handlers/list/helpers.js');
const { createApprovalServices } = await import('../bot/handlers/list/services/approvals.js');

const LINK_NAME = '[Free Gold](https://evil.example)';
const ESCAPED_LINK_NAME = '\\[Free Gold\\](https://evil.example)';

function assertNoLiveLink(text) {
  assert.ok(text.includes(ESCAPED_LINK_NAME), `escaped name missing in: ${text}`);
  assert.equal(text.includes(LINK_NAME), false, 'raw masked link must not survive');
  assert.equal(text.replaceAll('\\]', '').includes(']('), false, 'unescaped masked link must not survive');
}

const approvalPayload = {
  requestId: 'request-1',
  type: 'black',
  name: LINK_NAME,
  reason: 'reason',
  scope: 'global',
  requestedByDisplayName: 'Requester',
  requestedByUserId: 'requester-1',
};

test('approver approval card escapes a bracketed name in title and hero', () => {
  const embed = buildListAddApprovalEmbed({ name: 'Guild' }, approvalPayload);
  assert.ok(embed.toJSON().title.includes(ESCAPED_LINK_NAME));
  assert.ok(embed.toJSON().description.includes(ESCAPED_LINK_NAME));
  assert.equal(embed.toJSON().title.includes(LINK_NAME), false);
  assert.equal(embed.toJSON().description.includes(LINK_NAME), false);
});

test('requester approval card escapes a bracketed name in title and hero', () => {
  const embed = buildListAddApprovalEmbed({ name: 'Guild' }, approvalPayload, { forRequester: true });
  const { title, description } = embed.toJSON();
  assert.ok(title.includes(ESCAPED_LINK_NAME));
  assert.equal(title.includes(LINK_NAME), false);
  assert.equal(description.includes(LINK_NAME), false);
});

test('requester decision notice escapes a bracketed name in its title', async () => {
  const sent = [];
  const channel = { isTextBased: () => true, send: async (message) => sent.push(message) };
  const services = createApprovalServices({
    client: { guilds: { fetch: async () => ({ id: 'guild-1', channels: { fetch: async () => channel } }) } },
    getGuildLanguageFn: async () => 'en',
    RosterSnapshotModel: { findOne: () => ({ collation() { return this; }, lean: async () => null }) },
  });
  await services.notifyRequesterAboutDecision({
    ...approvalPayload,
    guildId: 'guild-1',
    channelId: 'channel-1',
    requestedByUserId: 'requester-1',
  }, { ok: true });
  assert.equal(sent.length, 1);
  assertNoLiveLink(sent[0].embeds[0].toJSON().title);
});

test('decided approval card escapes a bracketed name in its title', () => {
  const { embeds } = buildDecidedApprovalPayload({
    client: { guilds: { cache: new Map() } },
    payload: { ...approvalPayload, guildId: 'guild-1' },
    outcome: 'approved',
    approver: 'Senior',
    lang: 'en',
  });
  assertNoLiveLink(embeds[0].toJSON().title);
});
