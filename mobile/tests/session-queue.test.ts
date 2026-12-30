import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionMutationQueue } from '../src/lib/session-queue.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test('a reauth delete queued during a pending save runs after it and clears the store', async () => {
  let stored: string | null = 'old';
  const gate = deferred();
  let writes = 0;
  let applied = 0;
  const queue = createSessionMutationQueue({
    write: async (value) => {
      writes += 1;
      await gate.promise;
      stored = value;
    },
    remove: async () => { stored = null; },
  });

  const save = queue.write('session-new', () => { applied += 1; });
  await Promise.resolve();
  const reauth = queue.removeIfCurrent();
  gate.resolve();
  await Promise.all([save, reauth]);
  assert.equal(writes, 1);
  assert.equal(stored, null, 'the queued delete is not lost behind the save');
  assert.equal(applied, 0, 'the superseded save does not restore in-memory session state');
});

test('a fresh save queued behind a pending reauth delete is not wiped by the stale delete', async () => {
  let stored: string | null = 'old';
  const gate = deferred();
  let applied = 0;
  const queue = createSessionMutationQueue({
    write: async (value) => { stored = value; },
    remove: async () => {
      await gate.promise;
      stored = null;
    },
  });

  const reauth = queue.removeIfCurrent();
  await Promise.resolve();
  await Promise.resolve();
  const save = queue.write('session-paired', () => { applied += 1; });
  gate.resolve();
  await Promise.all([reauth, save]);
  assert.equal(stored, 'session-paired', 'the newer pairing survives the stale fire-and-forget delete');
  assert.equal(applied, 1);
});

test('the newest write wins and a failed operation does not block the queue', async () => {
  const stored: string[] = [];
  let applied = 0;
  let failNext = false;
  const queue = createSessionMutationQueue({
    write: async (value) => {
      if (failNext) {
        failNext = false;
        throw new Error('storage unavailable');
      }
      stored.push(value);
    },
    remove: async () => { stored.length = 0; },
  });

  const first = queue.write('first', () => { applied += 1; });
  const second = queue.write('second', () => { applied += 1; });
  await Promise.all([first, second]);
  assert.deepEqual(stored, ['first', 'second']);
  assert.equal(applied, 1, 'only the newest save updates UI state');

  failNext = true;
  await assert.rejects(queue.write('failed'), /storage unavailable/);
  await queue.write('third', () => { applied += 1; });
  assert.deepEqual(stored, ['first', 'second', 'third']);
  assert.equal(applied, 2);
});

test('clear removes storage only while it is still the latest mutation', async () => {
  let stored: string | null = 'session';
  let applied = 0;
  const queue = createSessionMutationQueue({
    write: async (value) => { stored = value; },
    remove: async () => { stored = null; },
  });
  await queue.remove(() => { applied += 1; });
  assert.equal(stored, null);
  assert.equal(applied, 1);

  const clear = queue.remove(() => { applied += 1; });
  const save = queue.write('fresh', () => { applied += 1; });
  await Promise.all([clear, save]);
  assert.equal(stored, 'fresh');
  assert.equal(applied, 2, 'the superseded clear does not clear the fresh session UI');
});
