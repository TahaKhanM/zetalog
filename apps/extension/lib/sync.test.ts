import { ZETAMAC_DEFAULT_SETTINGS, err, ok, type GameRecord, type Result } from '@zetalog/shared';
import { describe, expect, it } from 'vitest';

import type { ApiError, SubmitSuccess } from './api.js';
import { createSerialQueue } from './single-flight.js';
import { createStore, type StorageArea, type StoredGame } from './store.js';
import {
  BACKOFF_CAP_MS,
  SYNC_QUEUE_KEY,
  backoffDelayMs,
  createSyncQueueStore,
  drainSync,
  reconcileJobs,
  reconcileQueue,
  type SyncEntry,
  type SyncDeps,
} from './sync.js';

const GAMES_KEY = 'zl:v1:games';

// Valid UUIDs — the store validates record.id, so drain fixtures need real ones.
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const R = '33333333-3333-4333-8333-333333333333';

function fakeArea(
  seed: Record<string, unknown> = {},
): StorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = { ...seed };
  return {
    data,
    get: (key) => Promise.resolve(key in data ? { [key]: data[key] } : {}),
    set: (items) => {
      Object.assign(data, items);
      return Promise.resolve();
    },
  };
}

function record(id: string): GameRecord {
  return {
    id,
    startedAtMs: 1_700_000_000_000,
    playedMs: 120_000,
    settings: ZETAMAC_DEFAULT_SETTINGS,
    events: [],
    claimedScore: 30,
  };
}

function game(id: string, over: Partial<StoredGame> = {}): StoredGame {
  return {
    record: record(id),
    verifiedScore: 30,
    fingerprint: 'fp',
    rankableDuration: 120,
    status: 'kept',
    savedAtMs: 1000,
    ...over,
  };
}

/** A scriptable ApiClient double. */
function fakeApi(handlers: {
  submit?: (r: GameRecord) => Result<SubmitSuccess, ApiError>;
  revoke?: (id: string) => Result<null, ApiError>;
  restore?: (id: string) => Result<SubmitSuccess, ApiError>;
}): SyncDeps['api'] & { submitted: string[]; revoked: string[]; restored: string[] } {
  const submitted: string[] = [];
  const revoked: string[] = [];
  const restored: string[] = [];
  return {
    submitted,
    revoked,
    restored,
    submitGame: (r) => {
      submitted.push(r.id);
      return Promise.resolve(
        handlers.submit?.(r) ?? ok({ id: `srv-${r.id}`, outcome: 'accepted', serverScore: 30 }),
      );
    },
    revokeGame: (id) => {
      revoked.push(id);
      return Promise.resolve(handlers.revoke?.(id) ?? ok(null));
    },
    restoreGame: (id) => {
      restored.push(id);
      return Promise.resolve(
        handlers.restore?.(id) ?? ok({ id, outcome: 'accepted' as const, serverScore: 30 }),
      );
    },
  };
}

function deps(
  area: StorageArea,
  api: SyncDeps['api'],
  over: { now?: () => number; linked?: boolean } = {},
) {
  const store = createStore(area);
  return {
    api,
    store,
    queue: createSyncQueueStore(area),
    now: over.now ?? (() => 10_000),
    isLinked: () => Promise.resolve(over.linked ?? true),
  };
}

describe('backoffDelayMs', () => {
  it('grows geometrically from one minute and caps at two hours', () => {
    expect(backoffDelayMs(1)).toBe(60_000);
    expect(backoffDelayMs(2)).toBe(300_000);
    expect(backoffDelayMs(3)).toBe(1_500_000);
    expect(backoffDelayMs(4)).toBe(BACKOFF_CAP_MS);
    expect(backoffDelayMs(20)).toBe(BACKOFF_CAP_MS);
  });
});

describe('reconcileJobs / reconcileQueue', () => {
  it('queues a submit for a kept rankable game not yet uploaded', () => {
    const jobs = reconcileJobs([game('a')], [], 500);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.entry).toEqual({
      clientGameId: 'a',
      kind: 'submit',
      attempts: 0,
      nextAttemptAtMs: 500,
    });
  });

  it('skips uploaded, failed, quarantined, non-rankable, and never-uploaded-removed games', () => {
    const games = [
      game('uploaded', { sync: { state: 'uploaded' } }),
      game('failed', { sync: { state: 'failed' } }),
      game('quarantined', { status: 'quarantined' }),
      game('custom', { rankableDuration: null }),
      game('removed-clean', { status: 'removed' }),
    ];
    expect(reconcileQueue(games, [], 0)).toEqual([]);
  });

  it('queues a revoke for an uploaded game the user removed', () => {
    const removed = game('r', { status: 'removed', sync: { state: 'uploaded' } });
    expect(reconcileQueue([removed], [], 0)).toEqual([
      { clientGameId: 'r', kind: 'revoke', attempts: 0, nextAttemptAtMs: 0 },
    ]);
  });

  it('derives NO job for a removed game already revoked (terminal — no re-fire)', () => {
    const revoked = game('r', { status: 'removed', sync: { state: 'revoked' } });
    expect(reconcileQueue([revoked], [], 0)).toEqual([]);
  });

  it('queues a server restore for a kept game whose upload was revoked', () => {
    const restored = game('r', { status: 'kept', sync: { state: 'revoked' } });
    expect(reconcileQueue([restored], [], 0)).toEqual([
      { clientGameId: 'r', kind: 'restore', attempts: 0, nextAttemptAtMs: 0 },
    ]);
  });

  it('preserves attempts and schedule of an entry that still applies', () => {
    const prior: SyncEntry = {
      clientGameId: 'a',
      kind: 'submit',
      attempts: 3,
      nextAttemptAtMs: 9_999,
    };
    expect(reconcileQueue([game('a')], [prior], 0)).toEqual([prior]);
  });

  it('syncs only games owned by the linked user and skips retired submit telemetry', () => {
    const games = [
      game('mine', { ownerUserId: 'user-1' }),
      game('theirs', { ownerUserId: 'user-2' }),
      game('retired', { ownerUserId: 'user-1', telemetryPruned: true }),
    ];
    expect(reconcileQueue(games, [], 0, 'user-1').map((entry) => entry.clientGameId)).toEqual([
      'mine',
    ]);
  });

  it('still restores a revoked server row after its uploaded telemetry was retired', () => {
    const restored = game('restored', {
      ownerUserId: 'user-1',
      telemetryPruned: true,
      sync: { state: 'revoked' },
    });
    expect(reconcileQueue([restored], [], 0, 'user-1')).toEqual([
      { clientGameId: 'restored', kind: 'restore', attempts: 0, nextAttemptAtMs: 0 },
    ]);
  });
});

describe('createSyncQueueStore', () => {
  it('reads an empty queue when nothing is stored', async () => {
    expect(await createSyncQueueStore(fakeArea()).read()).toEqual([]);
  });

  it('round-trips entries through storage', async () => {
    const area = fakeArea();
    const store = createSyncQueueStore(area);
    const entries: SyncEntry[] = [
      { clientGameId: 'a', kind: 'submit', attempts: 0, nextAttemptAtMs: 1 },
    ];
    await store.write(entries);
    expect(area.data[SYNC_QUEUE_KEY]).toEqual(entries);
    expect(await store.read()).toEqual(entries);
  });

  it('treats a corrupt persisted queue as empty (it is derivable)', async () => {
    const store = createSyncQueueStore(fakeArea({ [SYNC_QUEUE_KEY]: { not: 'an array' } }));
    expect(await store.read()).toEqual([]);
  });
});

describe('drainSync', () => {
  it('never uploads a stale-session capture after terminal auth failure and a different-account relink', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A, { ownerUserId: 'user-original' })] });
    const store = createStore(area);
    const expiredApi = fakeApi({ submit: () => err({ kind: 'auth' }) });

    const failed = await drainSync({
      ...deps(area, expiredApi),
      userId: () => Promise.resolve('user-original'),
    });
    expect(failed.authFailed).toBe(true);
    expect(expiredApi.submitted).toEqual([A]);

    const differentAccountApi = fakeApi({});
    const relinked = await drainSync({
      ...deps(area, differentAccountApi),
      userId: () => Promise.resolve('user-different'),
    });

    expect(relinked.processed).toBe(0);
    expect(differentAccountApi.submitted).toEqual([]);
    const listed = await store.listGames();
    expect(listed.ok && listed.value[0]?.ownerUserId).toBe('user-original');
  });

  it('does nothing when signed out', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A)] });
    const api = fakeApi({});
    const summary = await drainSync(deps(area, api, { linked: false }));
    expect(summary.processed).toBe(0);
    expect(api.submitted).toEqual([]);
  });

  it('returns early when history is unreadable', async () => {
    const area = fakeArea({ [GAMES_KEY]: 'corrupt' });
    const api = fakeApi({});
    const summary = await drainSync(deps(area, api));
    expect(summary.processed).toBe(0);
    expect(api.submitted).toEqual([]);
  });

  it('fails closed when a linked installation cannot resolve its owner id', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A)] });
    const api = fakeApi({});
    const d = { ...deps(area, api), userId: () => Promise.resolve(null) };
    const summary = await drainSync(d);

    expect(summary).toMatchObject({ processed: 0, authFailed: true, remaining: 0 });
    expect(api.submitted).toEqual([]);
  });

  it('passes the resolved owner through reconciliation', async () => {
    const area = fakeArea({
      [GAMES_KEY]: [game(A, { ownerUserId: 'user-1' }), game(B, { ownerUserId: 'user-2' })],
    });
    const api = fakeApi({});
    const d = { ...deps(area, api), userId: () => Promise.resolve('user-1') };
    await drainSync(d);
    expect(api.submitted).toEqual([A]);
  });

  it('backfills every kept rankable game on first drain and writes the verdict back', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A), game(B)] });
    const api = fakeApi({
      submit: (r) => ok({ id: `srv-${r.id}`, outcome: 'accepted', serverScore: 29 }),
    });

    const summary = await drainSync(deps(area, api));

    expect(api.submitted.sort()).toEqual([A, B]);
    expect(summary.uploaded).toBe(2);
    expect(summary.remaining).toBe(0);

    const games = area.data[GAMES_KEY] as StoredGame[];
    expect(games.every((g) => g.sync?.state === 'uploaded')).toBe(true);
    expect(games.every((g) => g.sync?.serverScore === 29)).toBe(true);
    expect(games.every((g) => g.verifiedScore === 29)).toBe(true);
    expect(area.data[SYNC_QUEUE_KEY]).toEqual([]);
  });

  it('marks a game pending and reschedules with backoff on a transient failure', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A)] });
    const api = fakeApi({ submit: () => err({ kind: 'network' }) });

    const summary = await drainSync(deps(area, api, { now: () => 10_000 }));

    expect(summary.retryScheduled).toBe(1);
    const games = area.data[GAMES_KEY] as StoredGame[];
    expect(games[0]?.sync?.state).toBe('pending');
    const queue = area.data[SYNC_QUEUE_KEY] as SyncEntry[];
    expect(queue[0]).toEqual({
      clientGameId: A,
      kind: 'submit',
      attempts: 1,
      nextAttemptAtMs: 10_000 + 60_000,
    });
  });

  it.each(['bad-request', 'not-rankable'] as const)(
    'drops a permanent %s rejection',
    async (kind) => {
      const area = fakeArea({ [GAMES_KEY]: [game(A)] });
      const api = fakeApi({ submit: () => err({ kind }) });
      expect((await drainSync(deps(area, api))).failed).toBe(1);
      expect((area.data[GAMES_KEY] as StoredGame[])[0]?.sync?.state).toBe('failed');
      expect(area.data[SYNC_QUEUE_KEY]).toEqual([]);
    },
  );

  it.each(['pending', 'uploaded'] as const)('retries a rejected %s write', async (state) => {
    const area = fakeArea({ [GAMES_KEY]: [game(A)] });
    const api = fakeApi({});
    const d = deps(area, api);
    const mark = d.store.markSync.bind(d.store);
    d.store.markSync = (id, sync) =>
      sync?.state === state
        ? Promise.resolve(err({ reason: 'write-failed', detail: 'quota' }))
        : mark(id, sync);
    expect(await drainSync(d)).toMatchObject({ uploaded: 0, retryScheduled: 1, remaining: 1 });
    expect(api.submitted).toEqual(state === 'pending' ? [] : [A]);
    expect(await d.queue.read()).toMatchObject([{ clientGameId: A, attempts: 1 }]);
  });

  it.each([
    ['pending', 404, 'submit'],
    ['pending', 200, 'restore'],
    ['uploaded', 404, 'restore'],
    ['uploaded', 200, 'restore'],
  ] as const)('uses %s and DELETE %i to choose %s on undo', async (state, status, operation) => {
    const removed = game(R, { status: 'removed', sync: { state } });
    const other = game(A, { sync: { state: 'uploaded' } });
    const area = fakeArea({ [GAMES_KEY]: [removed, other] });
    const api = fakeApi({ revoke: () => (status === 404 ? err({ kind: 'not-found' }) : ok(null)) });
    const d = deps(area, api);

    expect((await drainSync(d)).revoked).toBe(1);
    expect(await drainSync(d)).toMatchObject({ processed: 0, remaining: 0 });
    expect(api.revoked).toEqual([R]);
    const games = area.data[GAMES_KEY] as StoredGame[];
    expect(games[0]?.sync).toEqual(operation === 'submit' ? undefined : { state: 'revoked' });
    expect(games[1]).toEqual(other);

    await d.store.restore(R);
    expect((await drainSync(d)).uploaded).toBe(1);
    expect(api.submitted).toEqual(operation === 'submit' ? [R] : []);
    expect(api.restored).toEqual(operation === 'restore' ? [R] : []);
    expect((area.data[GAMES_KEY] as StoredGame[])[0]?.sync?.state).toBe('uploaded');
    expect(await d.queue.read()).toEqual([]);
  });

  it('preserves a reviewed game through removal, backfill and offline restore', async () => {
    const reviewed = game(R, {
      status: 'quarantined',
      sync: { state: 'uploaded', outcome: 'rejected' },
    });
    const removed = game(R, {
      status: 'removed',
      sync: { state: 'revoked', outcome: 'user_removed' },
    });
    const area = fakeArea({ [GAMES_KEY]: [reviewed] });
    const api = fakeApi({ restore: (id) => ok({ id, outcome: 'rejected', serverScore: 30 }) });
    const d = deps(area, api);
    await d.store.remove(R);
    expect((await drainSync(d)).revoked).toBe(1);
    await d.store.importBackfill([removed]);
    expect(await d.store.restore(R)).toMatchObject({ value: { status: 'quarantined' } });
    await d.store.importBackfill([removed]);
    expect((await drainSync(d)).uploaded).toBe(1);
    expect(api.restored).toEqual([R]);
    expect(api.submitted).toEqual([]);
  });

  it('stops on an auth failure during restore and keeps the job queued', async () => {
    const restored = game(R, { status: 'kept', sync: { state: 'revoked' } });
    const area = fakeArea({ [GAMES_KEY]: [restored] });
    const api = fakeApi({ restore: () => err({ kind: 'auth' }) });

    const summary = await drainSync(deps(area, api));

    expect(summary.authFailed).toBe(true);
    expect((area.data[SYNC_QUEUE_KEY] as SyncEntry[])[0]?.kind).toBe('restore');
  });

  it('marks a missing server row failed during restore', async () => {
    const restored = game(R, { status: 'kept', sync: { state: 'revoked' } });
    const area = fakeArea({ [GAMES_KEY]: [restored] });
    const api = fakeApi({ restore: () => err({ kind: 'not-found' }) });

    const d = deps(area, api);
    expect((await drainSync(d)).failed).toBe(1);
    expect((await drainSync(d)).processed).toBe(0);
    expect(api.restored).toEqual([R]);
    expect(api.submitted).toEqual([]);
    expect((area.data[GAMES_KEY] as StoredGame[])[0]?.sync).toEqual({ state: 'failed' });
    expect(area.data[SYNC_QUEUE_KEY]).toEqual([]);
  });

  it.each([true, false])(
    'retries the restore after backoff (pruned = %s)',
    async (telemetryPruned) => {
      const restored = game(R, { telemetryPruned, sync: { state: 'revoked' } });
      const area = fakeArea({ [GAMES_KEY]: [restored] });
      let now = 10_000;
      const api = fakeApi({
        restore: (id) =>
          now === 10_000
            ? err({ kind: 'network' })
            : ok({ id, outcome: 'accepted', serverScore: 30 }),
      });
      const d = deps(area, api, { now: () => now });

      expect((await drainSync(d)).retryScheduled).toBe(1);
      expect(await d.queue.read()).toMatchObject([{ kind: 'restore', attempts: 1 }]);
      expect((await drainSync(d)).processed).toBe(0);
      now += 60_000;
      expect((await drainSync(d)).uploaded).toBe(1);
      expect(api.restored).toEqual([R, R]);
      expect(api.submitted).toEqual([]);
      expect(await d.queue.read()).toEqual([]);
    },
  );

  it('can remove a server game after its local events have been pruned', async () => {
    const removed = game(R, {
      status: 'removed',
      sync: { state: 'uploaded' },
      telemetryPruned: true,
    });
    const area = fakeArea({ [GAMES_KEY]: [removed] });
    const api = fakeApi({});
    const d = deps(area, api);
    expect((await drainSync(d)).revoked).toBe(1);
    expect((await drainSync(d)).processed).toBe(0);
    expect(api.revoked).toEqual([R]);
  });

  it('reschedules a transient revoke failure', async () => {
    const removed = game(R, { status: 'removed', sync: { state: 'uploaded' } });
    const area = fakeArea({ [GAMES_KEY]: [removed] });
    const api = fakeApi({ revoke: () => err({ kind: 'server', status: 500 }) });
    const summary = await drainSync(deps(area, api));
    expect(summary.retryScheduled).toBe(1);
    expect((area.data[SYNC_QUEUE_KEY] as SyncEntry[])[0]?.kind).toBe('revoke');
  });

  it('stops the pass on an auth failure and leaves remaining entries intact', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A), game(B)] });
    const api = fakeApi({ submit: () => err({ kind: 'auth' }) });

    const summary = await drainSync(deps(area, api));

    expect(summary.authFailed).toBe(true);
    expect(summary.processed).toBe(1); // stopped after the first
    expect(api.submitted).toHaveLength(1);
    expect(area.data[SYNC_QUEUE_KEY]).toHaveLength(2); // both kept for later
  });

  it('stops on an auth failure during a revoke', async () => {
    const removed = game(R, { status: 'removed', sync: { state: 'uploaded' } });
    const area = fakeArea({ [GAMES_KEY]: [removed] });
    const api = fakeApi({ revoke: () => err({ kind: 'auth' }) });
    const summary = await drainSync(deps(area, api));
    expect(summary.authFailed).toBe(true);
    expect(area.data[SYNC_QUEUE_KEY]).toHaveLength(1);
  });

  it('leaves a not-yet-due entry untouched', async () => {
    const area = fakeArea({
      [GAMES_KEY]: [game(A)],
      [SYNC_QUEUE_KEY]: [
        { clientGameId: A, kind: 'submit', attempts: 2, nextAttemptAtMs: 999_999 },
      ],
    });
    const api = fakeApi({});

    const summary = await drainSync(deps(area, api, { now: () => 10_000 }));

    expect(summary.processed).toBe(0);
    expect(api.submitted).toEqual([]);
    expect((area.data[SYNC_QUEUE_KEY] as SyncEntry[])[0]?.attempts).toBe(2);
  });

  it('does not re-mark a game that already has a sync state', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A, { sync: { state: 'pending' } })] });
    const api = fakeApi({ submit: () => ok({ id: 's', outcome: 'quarantined', serverScore: 30 }) });
    await drainSync(deps(area, api));
    expect((area.data[GAMES_KEY] as StoredGame[])[0]?.sync?.outcome).toBe('quarantined');
  });

  it('processes a removal requested while its upload is in flight', async () => {
    const area = fakeArea({ [GAMES_KEY]: [game(A)] });
    const api = fakeApi({});
    const d = deps(area, api);
    const queue = createSerialQueue();
    const drain = () => queue(() => drainSync(d));
    let removal: ReturnType<typeof drain> | undefined;
    api.submitGame = async () => {
      await d.store.remove(A);
      removal = drain();
      return ok({ id: A, outcome: 'accepted', serverScore: 30 });
    };

    expect((await drain()).uploaded).toBe(1);
    expect(await removal).toMatchObject({ revoked: 1 });
    expect(api.revoked).toEqual([A]);
  });
});
