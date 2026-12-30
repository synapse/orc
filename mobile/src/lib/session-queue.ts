/**
 * Serializes session writes/deletes and guards their UI callbacks by generation.
 *
 * SecureStore operations are async: a fire-and-forget reauth delete can otherwise land after a
 * newer pair/save write and wipe the freshly stored session. Every mutation joins one queue and
 * bumps the generation; callbacks only run when no newer mutation was requested.
 */
export interface SessionMutationPort {
  write(value: string): Promise<void>;
  remove(): Promise<void>;
}

export interface SessionMutationQueue {
  write(value: string, onApplied?: () => void): Promise<void>;
  remove(onApplied?: () => void): Promise<void>;
  /** Delete only when no newer mutation has been requested by the time the queue reaches it. */
  removeIfCurrent(): Promise<void>;
}

export function createSessionMutationQueue(port: SessionMutationPort): SessionMutationQueue {
  let latest = 0;
  let tail: Promise<void> = Promise.resolve();
  const enqueue = (operation: () => Promise<void>): Promise<void> => {
    const next = tail.then(operation, operation);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };

  return {
    write(value, onApplied) {
      const generation = ++latest;
      return enqueue(async () => {
        await port.write(value);
        if (generation === latest) onApplied?.();
      });
    },
    remove(onApplied) {
      const generation = ++latest;
      return enqueue(async () => {
        await port.remove();
        if (generation === latest) onApplied?.();
      });
    },
    removeIfCurrent() {
      const generation = ++latest;
      return enqueue(async () => {
        if (generation !== latest) return;
        await port.remove();
      });
    },
  };
}
