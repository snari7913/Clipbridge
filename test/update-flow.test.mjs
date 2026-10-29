import test from 'node:test';
import assert from 'node:assert/strict';
import { performUpdate } from '../src/update-flow.js';

test('retry obtains a fresh resource even when the previous resource no longer exists', async () => {
  let attempts = 0;
  const stages = [];
  let installed = 0;
  const run = () => performUpdate({
    previous: { close: async () => { throw 'resource no longer exists'; } },
    check: async () => ({
      download: async (_, options) => { assert.equal(options.timeout, 120_000); if (++attempts === 1) throw 'network timeout'; },
      install: async () => { installed++; },
    }),
    onUpdate() {}, onProgress() {}, onStage: stage => stages.push(stage), relaunch: async () => {},
  });
  await assert.rejects(run(), error => error.message === 'network timeout' && error.stage === 'download');
  assert.equal(await run(), true);
  assert.equal(installed, 1);
  assert.deepEqual(stages, ['check', 'download', 'check', 'download', 'install', 'restart']);
});

test('an installation failure retains its native message and stage', async () => {
  await assert.rejects(performUpdate({
    check: async () => ({ download: async () => {}, install: async () => { throw 'Access denied'; } }),
    onUpdate() {}, onStage() {}, onProgress() {}, relaunch: async () => {},
  }), error => error.message === 'Access denied' && error.stage === 'install');
});
