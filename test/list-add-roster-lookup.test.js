import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DISCORD_TOKEN ||= 'test';
process.env.CHANNEL_ID ||= 'test';
process.env.MONGODB_URI ||= 'mongodb://localhost:27017/test';

const { buildUnusableRosterResult } = await import('../bot/handlers/list/services/addExecutor.js');
const { COLORS } = await import('../bot/utils/ui.js');

const noSuggestionLookup = () => assert.fail('a Bible failure must not look up name suggestions');

test('list add reports Bible as unavailable when the roster request failed', async () => {
  const result = await buildUnusableRosterResult(
    'Rateduk',
    { hasValidRoster: false, allCharacters: ['Rateduk'], failReason: 'HTTP 403' },
    'en',
    { fetchSuggestions: noSuggestionLookup }
  );

  assert.equal(result.ok, false);
  assert.match(result.content, /lostark\.bible did not answer/);
  const card = result.embeds[0].toJSON();
  assert.equal(card.title, '🚦  Bible is unavailable');
  assert.equal(card.color, COLORS.warning);
  assert.equal(card.footer.text, '💡 Try again in a few minutes');
});

test('list add keeps the missing-roster card when Bible answered with no roster', async () => {
  const result = await buildUnusableRosterResult(
    'Rateduk',
    { hasValidRoster: false, allCharacters: ['Rateduk'], failReason: null },
    'en',
    { fetchSuggestions: async () => [] }
  );

  assert.equal(result.ok, false);
  assert.doesNotMatch(result.embeds[0].toJSON().title, /Bible is unavailable/);
});

test('list add shows a missing roster as an empty result, not a failure, with or without suggestions', async () => {
  const { t } = await import('../bot/services/i18n/index.js');
  const missing = { hasValidRoster: false, allCharacters: ['Rateduk'], failReason: null };
  const title = `🔍  ${t('dialogue.listAdd.noRoster.title', 'en')}`;

  const bare = (await buildUnusableRosterResult('Rateduk', missing, 'en', { fetchSuggestions: async () => [] }))
    .embeds[0].toJSON();
  assert.equal(bare.title, title);
  assert.equal(bare.color, COLORS.info);
  assert.equal(bare.footer.text, t('dialogue.listAdd.noRoster.spellingFooter', 'en'));

  const suggestion = { name: 'Ratedux', itemLevel: 1700, cls: 'berserker' };
  const offered = (await buildUnusableRosterResult('Rateduk', missing, 'en', { fetchSuggestions: async () => [suggestion] }))
    .embeds[0].toJSON();
  assert.equal(offered.title, title);
  assert.equal(offered.color, COLORS.info);
  assert.match(offered.fields[0].value, /Ratedux/);
  assert.equal(offered.footer.text, t('dialogue.listAdd.noRoster.suggestionFooter', 'en'));
});

test('list add continues when the roster is usable', async () => {
  const result = await buildUnusableRosterResult(
    'Rateduk',
    { hasValidRoster: true, allCharacters: ['Rateduk'], failReason: null },
    'en',
    { fetchSuggestions: noSuggestionLookup }
  );

  assert.equal(result, null);
});
