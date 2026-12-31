/**
 * Run async operations one at a time, in request order, even when callers do
 * not await them. A rejected operation does not poison the chain: the next
 * operation still runs, and each caller gets its own result or rejection.
 *
 * IPC handlers run concurrently, so stateful enable/disable sequences need
 * this to avoid interleavings where a later operation's side effects land
 * before an earlier one's cleanup finishes.
 */
export function createSerializedRunner(): <T>(operation: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return (operation) => {
    const run = tail.then(operation, operation);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}
