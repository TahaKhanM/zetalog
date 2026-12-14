// One result is enough for overlapping requests, e.g. concurrent token refreshes.
export function singleFlight<T, Args extends unknown[] = []>(
  operation: (...args: Args) => Promise<T>,
): (...args: Args) => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return (...args) => {
    inFlight ??= operation(...args).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

// Storage updates and sync passes each need a fresh read after earlier work settles.
export function createSerialQueue() {
  let tail = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
