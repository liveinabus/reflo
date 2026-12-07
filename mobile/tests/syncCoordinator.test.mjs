import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createSyncCoordinator } from '../src/syncCoordinator.ts';

function clock(context) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  return async (ms) => {
    context.mock.timers.tick(ms);
    await setImmediate();
  };
}

test('coalesces overlapping triggers and follows an in-flight save', async (context) => {
  const advance = clock(context);
  let runs = 0;
  const initial = Promise.withResolvers();
  const sync = createSyncCoordinator(() => ++runs === 1 ? initial.promise : Promise.resolve(false), async () => true);

  sync.setActive(true);
  await advance(0);
  sync.syncNow();
  sync.saved();
  await advance(300);
  sync.saved();
  await advance(100);
  assert.equal(runs, 1);
  initial.resolve(false);
  await advance(0);
  await advance(299);
  assert.equal(runs, 1);
  await advance(1);
  assert.equal(runs, 2);
  sync.setActive(false);
});

test('a reconnect or Sync now bypasses retry delay', async (context) => {
  const advance = clock(context);
  let online = false;
  let runs = 0;
  const sync = createSyncCoordinator(async () => { runs++; return true; }, async () => online);

  sync.setActive(true);
  await advance(0);
  online = true;
  await advance(2000);
  await advance(0);
  assert.equal(runs, 2);
  sync.syncNow();
  sync.syncNow();
  await advance(0);
  assert.equal(runs, 3);
  sync.setActive(false);
  await advance(30000);
  assert.equal(runs, 3);
});

test('retries with a bounded delay and resumes immediately in foreground', async (context) => {
  const advance = clock(context);
  const runs = [];
  const sync = createSyncCoordinator(async () => { runs.push(Date.now()); return true; }, async () => true);
  sync.setActive(true);
  await advance(0);
  for (const delay of [5000, 10000, 20000, 30000, 30000]) await advance(delay);
  assert.deepEqual(runs, [0, 5000, 15000, 35000, 65000, 95000]);
  sync.setActive(false);
  await advance(90000);
  assert.equal(runs.length, 6);
  sync.setActive(true);
  await advance(0);
  assert.equal(runs.at(-1), 185000);
  sync.setActive(false);
});
