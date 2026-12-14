import {
  ZETAMAC_DEFAULT_SETTINGS,
  fingerprint,
  type GameRecord,
  type ZetamacSettings,
} from '@zetalog/shared';
import { assert, describe, expect, it } from 'vitest';

import {
  PRUNE_LIMIT,
  createStore,
  pruneStoredGames,
  type Store,
  type StorageArea,
  type StoredGame,
} from './store.js';
import { reconcileQueue } from './sync.js';

const GAMES_KEY = 'zl:v1:games';
const PREFS_KEY = 'zl:v1:prefs';

function fakeArea(seed: Record<string, unknown> = {}): StorageArea & {
  data: Record<string, unknown>;
} {
  const data: Record<string, unknown> = { ...seed };
  return {
    data,
    get: (key: string) => Promise.resolve(key in data ? { [key]: data[key] } : {}),
    set: (items: Record<string, unknown>) => {
      Object.assign(data, items);
      return Promise.resolve();
    },
  };
}

function testStore(seed: Record<string, unknown> = {}) {
  return createStore(fakeArea(seed), tickingClock());
}

function writeRejectingArea(seed: Record<string, unknown> = {}): StorageArea {
  return { ...fakeArea(seed), set: () => Promise.reject(new Error('quota exceeded')) };
}

function tickingClock(): () => number {
  let now = 1000;
  return () => now++;
}

function gameRecord(
  opts: {
    score?: number;
    playedMs?: number;
    settings?: ZetamacSettings;
    events?: GameRecord['events'];
  } = {},
): GameRecord {
  return {
    id: crypto.randomUUID(),
    startedAtMs: 1_700_000_000_000,
    playedMs: opts.playedMs ?? 120_000,
    settings: opts.settings ?? ZETAMAC_DEFAULT_SETTINGS,
    events: opts.events ?? [],
    claimedScore: opts.score ?? 50,
  };
}

function storedGame(overrides: Partial<StoredGame> = {}): StoredGame {
  return {
    record: gameRecord(),
    verifiedScore: 0,
    fingerprint: fingerprint(ZETAMAC_DEFAULT_SETTINGS),
    rankableDuration: 120,
    status: 'kept',
    savedAtMs: 1,
    ...overrides,
  };
}

function verifiedEvents(count: number): GameRecord['events'] {
  const events: GameRecord['events'] = [];
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    const left = 10 + i;
    const answer = left + 5;
    events.push({ kind: 'problem', at, text: `${String(left)} + 5` });
    at += 800;
    events.push({ kind: 'input', at, value: String(answer) });
    at += 200;
    events.push({ kind: 'accepted', at, answer });
    at += 1000;
  }
  return events;
}

const customSettings: ZetamacSettings = { ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: 45 };

describe('createStore.saveGame — a normal game', () => {
  it('ignores a late checkpoint after final save or removal', async () => {
    const store = testStore();
    const game = gameRecord({ events: verifiedEvents(2) });
    const snapshot = { ...game, events: verifiedEvents(1), playedMs: 1200 };
    await store.saveGame(game);
    const kept = await store.checkpointGame(snapshot);
    expect(kept.ok && kept.value).toMatchObject({ status: 'kept', verifiedScore: 2 });
    await store.remove(game.id);
    const removed = await store.checkpointGame(snapshot);
    expect(removed.ok && removed.value.status).toBe('removed');
  });

  it('stores a kept game with fingerprint and rankable duration', async () => {
    const store = testStore();
    const result = await store.saveGame(gameRecord({ score: 42 }));

    assert(result.ok);
    expect(result.value.status).toBe('kept');
    expect(result.value.rankableDuration).toBe(120);
    expect(result.value.fingerprint).toBe(fingerprint(ZETAMAC_DEFAULT_SETTINGS));
    expect(result.value.quarantineReason).toBeUndefined();
  });

  it('marks a non-default configuration as not rankable', async () => {
    const store = testStore();
    const result = await store.saveGame(gameRecord({ settings: customSettings }));

    assert(result.ok);
    expect(result.value.rankableDuration).toBeNull();
  });

  it('appends without dropping earlier games', async () => {
    const store = testStore();
    await store.saveGame(gameRecord({ score: 10 }));
    await store.saveGame(gameRecord({ score: 20 }));

    const games = await store.listGames();
    assert(games.ok);
    expect(games.value).toHaveLength(2);
  });

  it('is idempotent when the same record is saved twice', async () => {
    const store = testStore();
    const record = gameRecord({ score: 10 });
    const first = await store.saveGame(record, 'owner-1');
    const second = await store.saveGame(record, 'owner-2');

    expect(second).toEqual(first);
    const games = await store.listGames();
    expect(games.ok && games.value).toHaveLength(1);
    expect(games.ok && games.value[0]?.ownerUserId).toBe('owner-1');
  });

  it('serializes concurrent saves so neither tab can overwrite the other', async () => {
    const store = testStore();
    const first = gameRecord({ score: 10 });
    const second = gameRecord({ score: 20 });

    await Promise.all([store.saveGame(first), store.saveGame(second)]);

    const games = await store.listGames();
    expect(games.ok && games.value.map((game) => game.record.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it('continues serial mutations after a storage read unexpectedly rejects', async () => {
    const area = fakeArea();
    let rejectNextRead = true;
    const flaky: StorageArea = {
      get: (key) => {
        if (rejectNextRead) {
          rejectNextRead = false;
          return Promise.reject(new Error('temporary read failure'));
        }
        return area.get(key);
      },
      set: (items) => area.set(items),
    };
    const store = createStore(flaky, tickingClock());

    await expect(store.saveGame(gameRecord({ score: 1 }))).rejects.toThrow(
      'temporary read failure',
    );
    expect((await store.saveGame(gameRecord({ score: 2 }))).ok).toBe(true);
  });

  it('persists the recomputed verifiedScore, not the claimed score', async () => {
    const store = testStore();
    const result = await store.saveGame(gameRecord({ score: 51, events: verifiedEvents(52) }));

    assert(result.ok);
    expect(result.value.verifiedScore).toBe(52);
    expect(result.value.record.claimedScore).toBe(51);
  });
});

describe('createStore.checkpointGame', () => {
  it('persists and updates a restart-quarantined partial before navigation', async () => {
    const store = testStore();
    const id = crypto.randomUUID();
    const first = { ...gameRecord({ playedMs: 0 }), id };
    const later = { ...gameRecord({ playedMs: 1000, events: verifiedEvents(1) }), id };

    await store.saveGame(gameRecord({ score: 99 }));
    const initial = await store.checkpointGame(first, 'owner-1');
    const updated = await store.checkpointGame(later, null);
    expect(initial.ok && initial.value.status).toBe('quarantined');
    expect(updated.ok && updated.value.quarantineReason).toBe('restart');
    expect(updated.ok && updated.value.ownerUserId).toBe('owner-1');
    expect(updated.ok && updated.value.verifiedScore).toBe(1);
    assert(initial.ok && updated.ok);
    expect(updated.value.savedAtMs).toBe(initial.value.savedAtMs);
  });

  it('ignores an older checkpoint and keeps the original account context', async () => {
    const store = testStore();
    const initial = gameRecord({ playedMs: 500 });
    const later = { ...initial, playedMs: 1500, events: verifiedEvents(1) };
    await store.checkpointGame(initial, null);
    await store.checkpointGame(later, 'new-owner');
    const stale = await store.checkpointGame(initial, 'new-owner');
    expect(stale.ok && stale.value).toMatchObject({ verifiedScore: 1, ownerUserId: null });
  });

  it('upgrades its checkpoint to the completed game instead of losing the finish', async () => {
    const store = testStore();
    const id = crypto.randomUUID();
    await store.saveGame(gameRecord({ score: 99 }));
    await store.checkpointGame({ ...gameRecord({ playedMs: 1000 }), id });
    const completed = await store.saveGame({
      ...gameRecord({ playedMs: 120_000, events: verifiedEvents(2) }),
      id,
    });

    expect(completed.ok && completed.value.status).toBe('kept');
    expect(completed.ok && completed.value.verifiedScore).toBe(2);
  });

  it.each(['owner-at-start', null])(
    'keeps checkpoint owner %s after an account change',
    async (owner) => {
      const store = testStore();
      const record = gameRecord({ playedMs: 1000 });
      await store.checkpointGame(record, owner);
      const completed = await store.saveGame(
        { ...record, playedMs: 120_000, events: verifiedEvents(2) },
        'owner-at-finish',
      );
      assert(completed.ok);
      expect(completed.value.ownerUserId).toBe(owner);
    },
  );

  it('does not overwrite a server-synchronised game with a late checkpoint', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ events: verifiedEvents(1) }));
    assert(saved.ok);
    await store.markSync(saved.value.record.id, {
      state: 'uploaded',
      outcome: 'accepted',
      serverScore: 1,
    });
    const checkpoint = await store.checkpointGame({
      ...saved.value.record,
      playedMs: 1000,
      events: [],
    });
    expect(checkpoint.ok && checkpoint.value.sync?.state).toBe('uploaded');
    expect(checkpoint.ok && checkpoint.value.verifiedScore).toBe(1);
  });
});

describe('createStore.saveGame — quarantine', () => {
  it('quarantines a restart (played under 80% of the duration)', async () => {
    const store = testStore();
    const result = await store.saveGame(gameRecord({ score: 30, playedMs: 50_000 }));

    assert(result.ok);
    expect(result.value.status).toBe('quarantined');
    expect(result.value.quarantineReason).toBe('restart');
  });

  it('quarantines an outlier once enough kept history exists', async () => {
    const store = testStore();
    for (let n = 0; n < 5; n++)
      await store.saveGame(gameRecord({ score: 90, events: verifiedEvents(90) }));
    const result = await store.saveGame(gameRecord({ score: 20, events: verifiedEvents(20) }));

    assert(result.ok);
    expect(result.value.status).toBe('quarantined');
    expect(result.value.quarantineReason).toBe('outlier');
  });

  it('excludes moderated scores and other accounts from the outlier threshold', async () => {
    const store = testStore();
    for (let n = 0; n < 4; n++) await store.saveGame(gameRecord({ events: verifiedEvents(90) }));
    await store.saveGame(gameRecord({ events: verifiedEvents(90) }), 'previous-owner');
    const reviewed = gameRecord({ events: verifiedEvents(90) });
    await store.saveGame(reviewed);
    await store.markSync(reviewed.id, { state: 'uploaded', outcome: 'quarantined' });
    const result = await store.saveGame(gameRecord({ events: verifiedEvents(20) }));

    assert(result.ok);
    expect(result.value.status).toBe('kept');
  });
});

describe('createStore.saveCaptureFailed', () => {
  it('stores a capture_failed row with a zero verifiedScore (no events)', async () => {
    const store = testStore();
    const result = await store.saveCaptureFailed(gameRecord({ score: 0 }));

    assert(result.ok);
    expect(result.value.status).toBe('capture_failed');
    expect(result.value.verifiedScore).toBe(0);
  });

  it('returns the existing row for an idempotent repeated capture failure', async () => {
    const store = testStore();
    const record = gameRecord({ score: 0 });
    const first = await store.saveCaptureFailed(record, 'owner-1');
    const second = await store.saveCaptureFailed(record, 'owner-2');
    expect(second).toEqual(first);
  });
});

describe('createStore — default wall clock', () => {
  it('stamps savedAtMs from Date.now when no clock is injected', async () => {
    const store = createStore(fakeArea());
    const before = Date.now();
    const result = await store.saveGame(gameRecord({ score: 5 }));
    const after = Date.now();

    assert(result.ok);
    expect(result.value.savedAtMs).toBeGreaterThanOrEqual(before);
    expect(result.value.savedAtMs).toBeLessThanOrEqual(after);
  });
});

describe('createStore.remove and restore', () => {
  it('remove flips status to removed but keeps the row', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ score: 42 }));
    assert(saved.ok);

    const removed = await store.remove(saved.value.record.id);
    assert(removed.ok);
    expect(removed.value?.status).toBe('removed');

    const games = await store.listGames();
    assert(games.ok);
    expect(games.value).toHaveLength(1);
    expect(games.value[0]?.status).toBe('removed');
  });

  it('restore flips a quarantined game back to kept and clears the reason', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ score: 30, playedMs: 50_000 }));
    assert(saved.ok);
    expect(saved.value.status).toBe('quarantined');

    const restored = await store.restore(saved.value.record.id);
    assert(restored.ok);
    expect(restored.value?.status).toBe('kept');
    expect(restored.value?.quarantineReason).toBeUndefined();
  });

  it('returns null when the id is unknown', async () => {
    const store = testStore();
    const removed = await store.remove(crypto.randomUUID());
    assert(removed.ok);
    expect(removed.value).toBeNull();
  });

  it('leaves the other games untouched when removing one of several', async () => {
    const store = testStore();
    const first = await store.saveGame(gameRecord({ score: 10 }));
    await store.saveGame(gameRecord({ score: 20 }));
    assert(first.ok);

    await store.remove(first.value.record.id);
    const games = await store.listGames();
    assert(games.ok);
    const statuses = games.value.map((g) => g.status).sort();
    expect(statuses).toEqual(['kept', 'removed']);
  });
});

describe('createStore — remove/restore provenance', () => {
  it.each([
    ['kept', gameRecord({ score: 42 }), undefined],
    ['quarantined', gameRecord({ score: 30, playedMs: 50_000 }), 'restart'],
    ['capture_failed', gameRecord({ score: 0 }), undefined],
  ] as const)(
    'restores a removed %s game to its original status',
    async (status, record, reason) => {
      const store = testStore();
      const saved =
        status === 'capture_failed'
          ? await store.saveCaptureFailed(record)
          : await store.saveGame(record);
      assert(saved.ok);
      expect(saved.value.status).toBe(status);
      const removed = await store.remove(record.id);
      assert(removed.ok);
      expect(removed.value?.removedFrom).toBe(status);
      const restored = await store.restore(record.id);
      assert(restored.ok);
      expect(restored.value?.status).toBe(status);
      expect(restored.value?.quarantineReason).toBe(reason);
    },
  );

  it('defaults a legacy removed row without provenance to kept on restore', async () => {
    const legacy = {
      record: gameRecord({ score: 42 }),
      fingerprint: fingerprint(ZETAMAC_DEFAULT_SETTINGS),
      rankableDuration: 120,
      status: 'removed',
      savedAtMs: 1,
    };
    const store = testStore({ [GAMES_KEY]: [legacy] });

    const restored = await store.restore(legacy.record.id);
    assert(restored.ok);
    expect(restored.value?.status).toBe('kept');
  });

  it('keeps the original provenance when remove is called twice', async () => {
    const store = testStore();
    const saved = await store.saveCaptureFailed(gameRecord({ score: 0 }));
    assert(saved.ok);

    await store.remove(saved.value.record.id);
    const again = await store.remove(saved.value.record.id);
    assert(again.ok);
    expect(again.value?.removedFrom).toBe('capture_failed');
  });

  it('leaves a kept or capture_failed row unchanged when restore targets it directly', async () => {
    const store = testStore();
    const kept = await store.saveGame(gameRecord({ score: 42 }));
    const failed = await store.saveCaptureFailed(gameRecord({ score: 0 }));
    assert(kept.ok && failed.ok);

    const restoredKept = await store.restore(kept.value.record.id);
    const restoredFailed = await store.restore(failed.value.record.id);
    assert(restoredKept.ok && restoredFailed.ok);
    expect(restoredKept.value?.status).toBe('kept');
    expect(restoredFailed.value?.status).toBe('capture_failed');
  });
});

describe('createStore — verifiedScore backfill for legacy rows', () => {
  it.each([
    ['replays available events', gameRecord({ score: 2, events: verifiedEvents(3) }), 120, 3],
    [
      'keeps the claimed score after pruning',
      gameRecord({ score: 42, settings: customSettings }),
      null,
      42,
    ],
  ] as const)('%s', async (_, record, rankableDuration, expected) => {
    const legacy = {
      record,
      fingerprint: fingerprint(record.settings),
      rankableDuration,
      status: 'kept',
      savedAtMs: 1,
    };
    const games = await testStore({ [GAMES_KEY]: [legacy] }).listGames();
    assert(games.ok);
    expect(games.value[0]?.verifiedScore).toBe(expected);
  });
});

describe('createStore prefs', () => {
  it('returns defaults when no prefs are stored', async () => {
    const store = testStore();
    const prefs = await store.getPrefs();
    assert(prefs.ok);
    expect(prefs.value).toEqual({ selectedFingerprint: null, range: 'all' });
  });

  it('round-trips selected fingerprint and range', async () => {
    const store = testStore();
    await store.setPrefs({
      selectedFingerprint: 'add:2-100x2-100|sub:on|mul:off|div:on|t:60',
      range: 25,
    });

    const prefs = await store.getPrefs();
    assert(prefs.ok);
    expect(prefs.value.range).toBe(25);
    expect(prefs.value.selectedFingerprint).toBe('add:2-100x2-100|sub:on|mul:off|div:on|t:60');
  });

  it('surfaces a rejected preference write', async () => {
    const store = createStore(writeRejectingArea(), tickingClock());
    const result = await store.setPrefs({ selectedFingerprint: null, range: 'all' });
    expect(result).toEqual({
      ok: false,
      error: {
        reason: 'write-failed',
        detail: 'Browser storage rejected the preference.',
      },
    });
  });
});

function backfilled(id: string, score: number): StoredGame {
  return storedGame({
    record: { ...gameRecord({ score }), id },
    verifiedScore: score,
    savedAtMs: 500,
    sync: { state: 'uploaded', outcome: 'accepted', serverScore: score },
  });
}

describe('createStore storage errors', () => {
  const pending = storedGame({ sync: { state: 'pending' } });
  const id = pending.record.id;
  const mutations = [
    ['saveGame', (store: Store) => store.saveGame(gameRecord())],
    ['checkpointGame', (store: Store) => store.checkpointGame(gameRecord())],
    ['saveCaptureFailed', (store: Store) => store.saveCaptureFailed(gameRecord({ score: 0 }))],
    ['remove', (store: Store) => store.remove(id)],
    ['markSync', (store: Store) => store.markSync(id, { state: 'failed' })],
    ['assignUnownedGames', (store: Store) => store.assignUnownedGames('owner')],
    [
      'importBackfill',
      (store: Store) => store.importBackfill([backfilled(crypto.randomUUID(), 10)]),
    ],
  ] as const;

  it.each(mutations)('%s leaves corrupt history untouched', async (_, mutate) => {
    const area = fakeArea({ [GAMES_KEY]: 'invalid' });
    expect(await mutate(createStore(area))).toMatchObject({
      ok: false,
      error: { reason: 'corrupt-games' },
    });
    expect(area.data[GAMES_KEY]).toBe('invalid');
  });

  it.each(mutations)('%s reports rejected writes', async (_, mutate) => {
    const area = writeRejectingArea({ [GAMES_KEY]: [pending] });
    expect(await mutate(createStore(area))).toEqual({
      ok: false,
      error: { reason: 'write-failed', detail: 'Browser storage rejected the game update.' },
    });
  });

  it('returns a typed error instead of throwing when games are corrupt', async () => {
    const store = testStore({ [GAMES_KEY]: 'not an array' });
    const games = await store.listGames();
    assert(!games.ok);
    expect(games.error.reason).toBe('corrupt-games');
  });

  it('returns a typed error when prefs are corrupt', async () => {
    const store = testStore({ [PREFS_KEY]: { range: 'weird' } });
    const prefs = await store.getPrefs();
    assert(!prefs.ok);
    expect(prefs.error.reason).toBe('corrupt-prefs');
  });
});

describe('pruneStoredGames', () => {
  function gameWithEvents(savedAtMs: number, overrides: Partial<StoredGame> = {}) {
    return storedGame({
      record: gameRecord({ events: [{ kind: 'problem', at: 0, text: '1 + 1' }] }),
      savedAtMs,
      ...overrides,
    });
  }

  it('leaves games untouched at the limit', () => {
    const games = [gameWithEvents(1, { rankableDuration: null })];
    expect(pruneStoredGames(games, 1)).toEqual(games);
  });

  it('prunes the oldest eligible events while preserving scores, status and row order', () => {
    const oldest = gameWithEvents(1, { rankableDuration: null, status: 'quarantined' });
    const newer = gameWithEvents(2, { rankableDuration: null });
    const rankable = gameWithEvents(3);
    expect(pruneStoredGames([newer, oldest, rankable], 2)).toEqual([
      newer,
      { ...oldest, telemetryPruned: true, record: { ...oldest.record, events: [] } },
      rankable,
    ]);
  });

  it.each([
    ['unsynced', {}],
    ['failed upload', { sync: { state: 'failed' } }],
    ['local removal', { status: 'removed' }],
  ] as const)('retains evidence for a rankable game pending sync (%s)', (_, state) => {
    const game = gameWithEvents(1, state);
    expect(pruneStoredGames([game], 0)).toEqual([game]);
  });

  it.each(['uploaded', 'revoked'] as const)('can prune a rankable game once %s', (state) => {
    const game = gameWithEvents(1, { sync: { state } });
    const [pruned] = pruneStoredGames([game], 0);
    expect(pruned?.record.events).toEqual([]);
    expect(pruned?.telemetryPruned).toBe(true);
  });

  it('keeps unsynced rankable games even far above the soft limit', () => {
    expect(PRUNE_LIMIT).toBe(400);
    const games = Array.from({ length: 900 }, (_, index) => gameWithEvents(index));
    expect(pruneStoredGames(games)).toEqual(games);
  });
});

describe('createStore.markSync', () => {
  it('writes sync state onto an existing game', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ score: 42 }));
    assert(saved.ok);

    const marked = await store.markSync(saved.value.record.id, {
      state: 'uploaded',
      outcome: 'accepted',
      serverScore: 41,
    });

    assert(marked.ok && marked.value !== null);
    expect(marked.value.sync).toEqual({ state: 'uploaded', outcome: 'accepted', serverScore: 41 });

    const listed = await store.listGames();
    assert(listed.ok);
    expect(listed.value[0]?.sync?.state).toBe('uploaded');
  });

  it('returns null when the id is unknown', async () => {
    const store = testStore();
    expect(await store.markSync('missing', { state: 'pending' })).toEqual({
      ok: true,
      value: null,
    });
  });
});

describe('createStore.assignUnownedGames', () => {
  it('silently attributes only unowned legacy games to the linked account', async () => {
    const store = testStore({
      [GAMES_KEY]: [
        storedGame(),
        storedGame({ ownerUserId: null }),
        storedGame({ ownerUserId: 'other-user' }),
      ],
    });
    expect((await store.assignUnownedGames('current-user')).ok).toBe(true);
    expect((await store.assignUnownedGames('another-user')).ok).toBe(true);
    const games = await store.listGames();
    expect(games.ok && games.value.map((game) => game.ownerUserId)).toEqual([
      'current-user',
      'current-user',
      'other-user',
    ]);
  });
});

describe('createStore.restore — sync bookkeeping', () => {
  it('preserves the sync field across remove and restore', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ score: 42 }));
    assert(saved.ok);
    const id = saved.value.record.id;
    await store.markSync(id, { state: 'revoked' });
    await store.remove(id);

    const restored = await store.restore(id);

    assert(restored.ok && restored.value !== null);
    expect(restored.value.status).toBe('kept');
    expect(restored.value.sync).toEqual({ state: 'revoked' });
  });
});

describe('createStore.importBackfill', () => {
  it('adds remote games not already stored locally', async () => {
    const store = testStore();
    await store.saveGame(gameRecord({ score: 30 }));
    const result = await store.importBackfill([
      backfilled(crypto.randomUUID(), 40),
      backfilled(crypto.randomUUID(), 50),
    ]);
    expect(result.ok).toBe(true);
    const list = await store.listGames();
    expect(list.ok && list.value).toHaveLength(3);
  });

  it('keeps local telemetry but reconciles the server score on an id clash', async () => {
    const store = testStore();
    const local = await store.saveGame(gameRecord({ score: 30 }));
    assert(local.ok);
    const id = local.value.record.id;
    await store.importBackfill([backfilled(id, 99)]);
    const list = await store.listGames();
    expect(list.ok && list.value).toHaveLength(1);
    expect(list.ok && list.value[0]?.record.claimedScore).toBe(30);
    expect(list.ok && list.value[0]?.verifiedScore).toBe(99);
  });

  it('keeps local ownership when a different account returns the same game id', async () => {
    const store = testStore();
    const game = gameRecord({ events: verifiedEvents(2) });
    const saved = await store.saveGame(game, 'owner-a');
    const merged = await store.importBackfill([
      { ...backfilled(game.id, 9), ownerUserId: 'owner-b' },
    ]);
    assert(saved.ok && merged.ok);
    expect(merged.value).toEqual([saved.value]);
  });

  it('reconciles a cross-device moderation decision without deleting local telemetry', async () => {
    const store = testStore();
    const localRecord = gameRecord({ events: verifiedEvents(2) });
    await store.saveGame(localRecord, 'owner-local');
    const server = {
      ...backfilled(localRecord.id, 2),
      ownerUserId: 'owner-local',
      status: 'quarantined' as const,
      sync: { state: 'uploaded' as const, outcome: 'rejected' as const, serverScore: 2 },
    };
    await store.importBackfill([server]);
    const list = await store.listGames();
    assert(list.ok);
    expect(list.value[0]?.status).toBe('quarantined');
    expect(list.value[0]?.sync?.outcome).toBe('rejected');
    expect(list.value[0]?.ownerUserId).toBe('owner-local');
    expect(list.value[0]?.record.events).toEqual(localRecord.events);
  });

  it('preserves a local quarantine reason while the server still has the game under review', async () => {
    const store = testStore();
    const local = await store.saveGame(gameRecord({ playedMs: 10_000 }));
    assert(local.ok);
    expect(local.value.quarantineReason).toBe('restart');

    await store.importBackfill([
      {
        ...backfilled(local.value.record.id, local.value.verifiedScore),
        status: 'quarantined',
        sync: {
          state: 'uploaded',
          outcome: 'quarantined',
          serverScore: local.value.verifiedScore,
        },
      },
    ]);

    const list = await store.listGames();
    expect(list.ok && list.value[0]?.quarantineReason).toBe('restart');
  });

  it('clears a local quarantine reason when the server accepts the game', async () => {
    const store = testStore();
    const local = await store.saveGame(gameRecord({ playedMs: 10_000 }));
    assert(local.ok);

    await store.importBackfill([backfilled(local.value.record.id, local.value.verifiedScore)]);

    const list = await store.listGames();
    expect(list.ok && list.value[0]?.status).toBe('kept');
    expect(list.ok && list.value[0]?.quarantineReason).toBeUndefined();
  });

  it('honours a restore from another device after a confirmed removal', async () => {
    const store = testStore();
    const accepted = backfilled(crypto.randomUUID(), 40);
    await store.importBackfill([
      {
        ...accepted,
        status: 'removed',
        sync: { state: 'revoked', outcome: 'user_removed' },
      },
    ]);

    const merged = await store.importBackfill([accepted]);
    assert(merged.ok);
    expect(merged.value[0]).toMatchObject({ status: 'kept', sync: { state: 'uploaded' } });
    expect(reconcileQueue(merged.value, [], 0)).toEqual([]);
  });

  it('retains a pending local restore when a backfill still reports removal', async () => {
    const store = testStore();
    const id = crypto.randomUUID();
    const removed: StoredGame = {
      ...backfilled(id, 40),
      status: 'removed',
      sync: { state: 'revoked', outcome: 'user_removed' },
    };
    await store.importBackfill([removed]);
    await store.restore(id);
    await store.importBackfill([removed]);
    const list = await store.listGames();
    expect(list.ok && list.value[0]).toMatchObject({ status: 'kept', sync: { state: 'revoked' } });
  });

  it('preserves a local removal while importing the server row so revoke remains queued', async () => {
    const store = testStore();
    const saved = await store.saveGame(gameRecord({ events: verifiedEvents(1) }), 'owner-local');
    assert(saved.ok);
    await store.remove(saved.value.record.id);
    await store.importBackfill([
      { ...backfilled(saved.value.record.id, 1), ownerUserId: 'owner-local' },
    ]);
    await store.importBackfill([backfilled(saved.value.record.id, 1)]);
    const list = await store.listGames();
    assert(list.ok);
    expect(list.value[0]?.status).toBe('removed');
    expect(list.value[0]?.sync?.state).toBe('uploaded');
    expect(list.value[0]?.ownerUserId).toBe('owner-local');
  });

  it.each(['kept', 'removed'])('applies server removal to a locally %s game', async (status) => {
    const store = testStore();
    const record = gameRecord({ events: verifiedEvents(1) });
    assert((await store.saveGame(record, 'owner-local')).ok);
    if (status === 'removed') await store.remove(record.id);
    await store.importBackfill([
      {
        ...backfilled(record.id, 1),
        status: 'removed',
        sync: { state: 'revoked', outcome: 'user_removed', serverScore: 1 },
      },
    ]);
    const list = await store.listGames();
    assert(list.ok);
    expect(list.value[0]).toMatchObject({
      status: 'removed',
      sync: { state: 'revoked', outcome: 'user_removed' },
    });
  });

  it('is a no-op when there is nothing new to add', async () => {
    const store = testStore();
    const result = await store.importBackfill([]);
    expect(result.ok && result.value).toEqual([]);
  });
});
