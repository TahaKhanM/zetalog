import { describe, expect, it } from 'vitest';

import { createSerialQueue, singleFlight } from './single-flight.js';

describe('singleFlight', () => {
  it('shares one in-flight invocation between concurrent callers', async () => {
    let calls = 0;
    const run = singleFlight(() => Promise.resolve(++calls));

    const first = run();
    const second = run();
    expect(await Promise.all([first, second])).toEqual([1, 1]);
    expect(calls).toBe(1);
  });

  it('invokes again once the previous flight has settled', async () => {
    let calls = 0;
    const run = singleFlight(() => {
      calls += 1;
      return Promise.resolve(calls);
    });

    expect(await run()).toBe(1);
    expect(await run()).toBe(2);
    expect(calls).toBe(2);
  });

  it('propagates a rejection to every concurrent caller and then resets', async () => {
    let calls = 0;
    const run = singleFlight(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve(1);
    });

    const first = run();
    const second = run();

    await expect(first).rejects.toThrow('boom');
    await expect(second).rejects.toThrow('boom');
    await expect(run()).resolves.toBe(1); // a fresh flight after failure
    expect(calls).toBe(2);
  });
});

it('runs a later operation even when its predecessor fails', async () => {
  const queue = createSerialQueue();
  const first = queue(() => Promise.reject(new Error('storage unavailable')));
  const next = queue(() => Promise.resolve(4));
  await expect(first).rejects.toThrow('storage unavailable');
  await expect(next).resolves.toBe(4);
});
