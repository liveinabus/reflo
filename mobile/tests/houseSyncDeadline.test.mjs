import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createSyncCoordinator } from '../src/syncCoordinator.ts';

// Metro resolves extensionless imports in app code. Resolve this dependency for Node.
const loader = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === './locationAccess' ? './locationAccess.ts' : specifier, context);
  },
});
const { syncHouses, TransientSyncError } = await import('../src/houseSync.ts');
loader.deregister();

test('a stalled upload body ends the run and preserves its operation for retry', { timeout: 16000 }, async (t) => {
  const operationId = 'a'.repeat(32);
  const syncId = 'b'.repeat(32);
  const payload = JSON.stringify({ operationId, house: { syncId, revision: 0 } });
  const uploads = [];
  const stalled = Promise.withResolvers();
  const firstRun = Promise.withResolvers();
  const retried = Promise.withResolvers();
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE location_items (
      id INTEGER, syncId TEXT, revision INTEGER, pendingId TEXT, listId TEXT,
      longitude REAL, latitude REAL, name TEXT, listingUrl TEXT, notes TEXT, criterionValues TEXT, archived INTEGER
    );
    CREATE TABLE house_outbox (syncId TEXT, operationId TEXT, payload TEXT, conflict TEXT);
  `);
  sqlite.prepare('INSERT INTO location_items (syncId, revision, pendingId) VALUES (?, 0, ?)').run(syncId, operationId);
  sqlite.prepare('INSERT INTO house_outbox VALUES (?, ?, ?, NULL)').run(syncId, operationId, payload);
  const db = {
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args) ?? null,
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
    async withExclusiveTransactionAsync(action) {
      sqlite.exec('BEGIN');
      try {
        await action(db);
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.method !== 'POST') {
      response.end('[]');
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    uploads.push(JSON.parse(Buffer.concat(chunks).toString()));
    if (uploads.length === 1) {
      response.flushHeaders();
      response.write('{"revision":');
      stalled.resolve();
      return;
    }
    response.end('{"revision":1}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const url = `http://127.0.0.1:${server.address().port}`;
  let runs = 0;
  const scheduler = createSyncCoordinator(async () => {
    const outcome = ++runs === 1 ? firstRun : retried;
    try {
      await syncHouses(db, url, 'test-token');
      outcome.resolve(null);
      return false;
    } catch (error) {
      outcome.resolve(error);
      return error instanceof TransientSyncError;
    }
  }, async () => true);
  t.after(() => {
    scheduler.setActive(false);
    server.closeAllConnections();
    server.close();
    sqlite.close();
  });

  scheduler.setActive(true);
  await stalled.promise;
  const failure = await firstRun.promise;
  assert.ok(failure instanceof TransientSyncError);
  assert.match(failure.message, /timed out/);
  assert.equal(sqlite.prepare('SELECT operationId FROM house_outbox').get().operationId, operationId);

  await setImmediate();
  scheduler.syncNow();
  assert.equal(await retried.promise, null);
  assert.equal(runs, 2);
  assert.deepEqual(uploads, [JSON.parse(payload), JSON.parse(payload)]);
  assert.equal(sqlite.prepare('SELECT revision FROM location_items').get().revision, 1);
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM house_outbox').get().total, 0);
});
