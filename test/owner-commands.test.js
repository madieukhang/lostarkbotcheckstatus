import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCommands, buildOwnerCommands } from '../bot/commands/index.js';

test('/la-reset is registered only for the owner server', () => {
  assert.equal(buildCommands().some(({ name }) => name === 'la-reset'), false);
  assert.equal(buildOwnerCommands().some(({ name }) => name === 'la-reset'), true);
});

test('/la-remote offers leave with server suggestions', () => {
  const remote = buildOwnerCommands().find(({ name }) => name === 'la-remote');
  const action = remote.options.find(({ name }) => name === 'action');
  const guild = remote.options.find(({ name }) => name === 'guild');
  assert.equal(action.choices.some(({ value }) => value === 'leave'), true);
  assert.equal(guild.autocomplete, true);
});
