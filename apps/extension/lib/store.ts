import {
  evaluateQuarantine,
  fingerprint,
  gameRecordSchema,
  ok,
  err,
  rankableDuration,
  recomputeScore,
  type GameRecord,
  type QuarantineReason,
  type Result,
} from '@zetalog/shared';
import { z } from 'zod';

import { createSerialQueue } from './single-flight.js';
import { isKept } from './stats.js';

const GAMES_KEY = 'zl:v1:games';
const PREFS_KEY = 'zl:v1:prefs';

export const PRUNE_LIMIT = 400;

export type RemovableStatus = 'kept' | 'quarantined' | 'capture_failed';

// 'revoked' records a completed server removal. A local restore uses it to request PATCH.
export type SyncState = 'pending' | 'uploaded' | 'failed' | 'revoked';

export interface GameSync {
  readonly state: SyncState;
  readonly outcome?: 'accepted' | 'quarantined' | 'rejected' | 'user_removed' | undefined;
  readonly serverScore?: number | undefined;
}

export interface StoredGame {
  readonly record: GameRecord;
  /** Unowned games are assigned on the next link. */
  readonly ownerUserId?: string | null | undefined;
  readonly telemetryPruned?: boolean | undefined;
  /** Score from local replay or the server verdict for a backfilled game. */
  readonly verifiedScore: number;
  readonly fingerprint: string;
  readonly rankableDuration: 30 | 60 | 120 | null;
  readonly status: RemovableStatus | 'removed';
  readonly quarantineReason?: QuarantineReason | undefined;
  /** Restore defaults to kept only for legacy rows missing this field. */
  readonly removedFrom?: RemovableStatus | undefined;
  readonly savedAtMs: number;
  readonly sync?: GameSync | undefined;
}

export type TrendRange = 10 | 25 | 50 | 'all';

export interface Prefs {
  /** A null selection shows the most-played configuration. */
  readonly selectedFingerprint: string | null;
  readonly range: TrendRange;
}

export const DEFAULT_PREFS: Prefs = { selectedFingerprint: null, range: 'all' };

export interface StoreError {
  readonly reason: 'corrupt-games' | 'corrupt-prefs' | 'write-failed';
  readonly detail: string;
}

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const rankableDurationSchema = z.union([z.literal(30), z.literal(60), z.literal(120), z.null()]);

const gameSyncSchema = z.object({
  state: z.enum(['pending', 'uploaded', 'failed', 'revoked']),
  outcome: z.enum(['accepted', 'quarantined', 'rejected', 'user_removed']).optional(),
  serverScore: z.number().optional(),
});

const storedGameSchema = z.object({
  record: gameRecordSchema,
  ownerUserId: z.string().min(1).nullable().optional(),
  telemetryPruned: z.boolean().optional(),
  // Legacy rows are scored on read.
  verifiedScore: z.number().int().nonnegative().optional(),
  fingerprint: z.string(),
  rankableDuration: rankableDurationSchema,
  status: z.enum(['kept', 'quarantined', 'removed', 'capture_failed']),
  quarantineReason: z.enum(['restart', 'outlier']).optional(),
  removedFrom: z.enum(['kept', 'quarantined', 'capture_failed']).optional(),
  savedAtMs: z.number(),
  sync: gameSyncSchema.optional(),
});

const prefsSchema = z.object({
  selectedFingerprint: z.string().nullable(),
  range: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal('all')]),
});

// This is a soft limit. Unsynced rankable games need their events for later retries,
// including games that failed to upload.
export function pruneStoredGames(games: readonly StoredGame[], limit = PRUNE_LIMIT): StoredGame[] {
  if (games.length <= limit) return [...games];

  let withEvents = games.filter((game) => game.record.events.length > 0).length;
  const stripIds = new Set<string>();
  const oldestFirst = [...games].sort((a, b) => a.savedAtMs - b.savedAtMs);
  for (const game of oldestFirst) {
    if (withEvents <= limit) break;
    const safeToStrip =
      game.rankableDuration === null ||
      game.status === 'capture_failed' ||
      game.sync?.state === 'uploaded' ||
      game.sync?.state === 'revoked';
    if (safeToStrip && game.record.events.length > 0) {
      stripIds.add(game.record.id);
      withEvents -= 1;
    }
  }

  return games.map((game) =>
    stripIds.has(game.record.id)
      ? { ...game, telemetryPruned: true, record: { ...game.record, events: [] } }
      : game,
  );
}

export interface Store {
  checkpointGame(
    record: GameRecord,
    ownerUserId?: string | null,
  ): Promise<Result<StoredGame, StoreError>>;
  saveGame(
    record: GameRecord,
    ownerUserId?: string | null,
  ): Promise<Result<StoredGame, StoreError>>;
  saveCaptureFailed(
    record: GameRecord,
    ownerUserId?: string | null,
  ): Promise<Result<StoredGame, StoreError>>;
  restore(id: string): Promise<Result<StoredGame | null, StoreError>>;
  remove(id: string): Promise<Result<StoredGame | null, StoreError>>;
  markSync(id: string, sync: GameSync | undefined): Promise<Result<StoredGame | null, StoreError>>;
  assignUnownedGames(userId: string): Promise<Result<void, StoreError>>;
  /** Keep local telemetry while reconciling server moderation and removal. */
  importBackfill(remote: readonly StoredGame[]): Promise<Result<StoredGame[], StoreError>>;
  listGames(): Promise<Result<StoredGame[], StoreError>>;
  getPrefs(): Promise<Result<Prefs, StoreError>>;
  setPrefs(prefs: Prefs): Promise<Result<Prefs, StoreError>>;
}

export function createStore(area: StorageArea, now: () => number = () => Date.now()): Store {
  const serial = createSerialQueue();

  async function readGames(): Promise<Result<StoredGame[], StoreError>> {
    const raw = await area.get(GAMES_KEY);
    const value = raw[GAMES_KEY];
    if (value === undefined) return ok([]);
    const parsed = z.array(storedGameSchema).safeParse(value);
    if (!parsed.success) return err({ reason: 'corrupt-games', detail: parsed.error.message });
    // Legacy rows with pruned events have only the recorded page score.
    const games: StoredGame[] = parsed.data.map((game) => ({
      ...game,
      verifiedScore:
        game.verifiedScore ??
        (game.record.events.length === 0
          ? game.record.claimedScore
          : recomputeScore(game.record.events).score),
    }));
    return ok(games);
  }

  async function writeGames(games: readonly StoredGame[]): Promise<StoreError | null> {
    try {
      await area.set({ [GAMES_KEY]: pruneStoredGames(games) });
      return null;
    } catch {
      return { reason: 'write-failed', detail: 'Browser storage rejected the game update.' };
    }
  }

  function keptScoresFor(games: readonly StoredGame[], fp: string, owner: string | null): number[] {
    return games
      .filter(
        (game) => isKept(game) && game.fingerprint === fp && (game.ownerUserId ?? null) === owner,
      )
      .sort((a, b) => b.savedAtMs - a.savedAtMs)
      .map((game) => game.verifiedScore);
  }

  function isCheckpoint(game: StoredGame): boolean {
    return (
      game.status === 'quarantined' &&
      game.quarantineReason === 'restart' &&
      game.sync === undefined
    );
  }

  function update(
    id: string,
    transform: (game: StoredGame) => StoredGame,
  ): Promise<Result<StoredGame | null, StoreError>> {
    return serial(async () => {
      const games = await readGames();
      if (!games.ok) return games;
      const existing = games.value.find((game) => game.record.id === id);
      if (existing === undefined) return ok(null);
      const updated = transform(existing);
      const writeError = await writeGames(
        games.value.map((game) => (game === existing ? updated : game)),
      );
      if (writeError !== null) return err(writeError);
      return ok(updated);
    });
  }

  function storeCapture(
    phase: 'checkpoint' | 'complete' | 'failed',
    record: GameRecord,
    ownerUserId: string | null = null,
  ): Promise<Result<StoredGame, StoreError>> {
    return serial(async () => {
      const games = await readGames();
      if (!games.ok) return games;
      const existing = games.value.find((game) => game.record.id === record.id);
      if (existing !== undefined) {
        if (phase === 'failed' || !isCheckpoint(existing)) return ok(existing);
        if (phase === 'checkpoint' && existing.record.playedMs > record.playedMs)
          return ok(existing);
      }

      const base = {
        record,
        // Preserve the account at the first checkpoint, including an unlinked start.
        ownerUserId: existing === undefined ? ownerUserId : (existing.ownerUserId ?? null),
        verifiedScore: recomputeScore(record.events).score,
        fingerprint: fingerprint(record.settings),
        rankableDuration: rankableDuration(record.settings),
        savedAtMs: phase === 'checkpoint' ? (existing?.savedAtMs ?? now()) : now(),
      };
      let stored: StoredGame;
      if (phase === 'failed') {
        stored = { ...base, status: 'capture_failed' };
      } else {
        const reason =
          phase === 'checkpoint'
            ? 'restart'
            : evaluateQuarantine({
                score: base.verifiedScore,
                playedMs: record.playedMs,
                durationSeconds: record.settings.durationSeconds,
                recentKeptScores: keptScoresFor(games.value, base.fingerprint, base.ownerUserId),
              });
        stored =
          reason === null
            ? { ...base, status: 'kept' }
            : { ...base, status: 'quarantined', quarantineReason: reason };
      }

      const next =
        existing === undefined
          ? [...games.value, stored]
          : games.value.map((game) => (game === existing ? stored : game));
      const writeError = await writeGames(next);
      return writeError === null ? ok(stored) : err(writeError);
    });
  }

  return {
    checkpointGame: (record, owner) => storeCapture('checkpoint', record, owner),
    saveGame: (record, owner) => storeCapture('complete', record, owner),
    saveCaptureFailed: (record, owner) => storeCapture('failed', record, owner),

    restore(id) {
      return update(id, (game) => {
        // Preserve sync state so an undo can restore the existing server row.
        if (game.status === 'quarantined')
          return { ...game, status: 'kept', quarantineReason: undefined };
        if (game.status !== 'removed') return game;
        const status = game.removedFrom ?? 'kept';
        return {
          ...game,
          status,
          removedFrom: undefined,
          quarantineReason: status === 'quarantined' ? game.quarantineReason : undefined,
        };
      });
    },

    remove(id) {
      return update(id, (game) =>
        // A second removal must preserve the original status.
        game.status === 'removed' ? game : { ...game, status: 'removed', removedFrom: game.status },
      );
    },

    markSync(id, sync) {
      return update(id, (game) => ({
        ...game,
        verifiedScore: sync?.serverScore ?? game.verifiedScore,
        sync,
      }));
    },

    assignUnownedGames(userId) {
      return serial(async () => {
        const games = await readGames();
        if (!games.ok) return games;
        if (games.value.every((game) => game.ownerUserId != null)) return ok(undefined);
        const migrated = games.value.map((game) =>
          game.ownerUserId === undefined || game.ownerUserId === null
            ? { ...game, ownerUserId: userId }
            : game,
        );
        const writeError = await writeGames(migrated);
        if (writeError !== null) return err(writeError);
        return ok(undefined);
      });
    },

    importBackfill(remote) {
      return serial(async () => {
        const games = await readGames();
        if (!games.ok) return games;
        const remoteById = new Map(remote.map((game) => [game.record.id, game]));
        const localIds = new Set(games.value.map((game) => game.record.id));
        const reconciled = games.value.map((local) => {
          const server = remoteById.get(local.record.id);
          if (server === undefined) return local;
          // Game IDs are unique only within an account.
          if (local.ownerUserId && server.ownerUserId && local.ownerUserId !== server.ownerUserId)
            return local;
          // The previous server snapshot can arrive during an offline restore.
          if (
            local.status !== 'removed' &&
            local.sync?.state === 'revoked' &&
            server.status === 'removed'
          )
            return local;
          // Preserve a pending removal and its original status until the server catches up.
          if (
            local.status === 'removed' &&
            (local.sync?.state !== 'revoked' || server.status === 'removed')
          )
            return {
              ...local,
              ownerUserId: server.ownerUserId ?? local.ownerUserId,
              verifiedScore: server.verifiedScore,
              sync: server.sync,
            };
          return {
            ...local,
            ownerUserId: server.ownerUserId ?? local.ownerUserId,
            verifiedScore: server.verifiedScore,
            fingerprint: server.fingerprint,
            rankableDuration: server.rankableDuration,
            status: server.status,
            removedFrom: server.removedFrom,
            // The server omits local quarantine reasons such as a restart.
            quarantineReason:
              server.status === 'quarantined'
                ? (server.quarantineReason ?? local.quarantineReason)
                : server.quarantineReason,
            sync: server.sync,
          };
        });
        const additions = [...remoteById.values()].filter((game) => !localIds.has(game.record.id));
        const merged = [...reconciled, ...additions];
        if (additions.length === 0 && merged.every((game, index) => game === games.value[index]))
          return ok(games.value);
        const writeError = await writeGames(merged);
        if (writeError !== null) return err(writeError);
        return ok(merged);
      });
    },

    listGames() {
      return readGames();
    },

    async getPrefs() {
      const raw = await area.get(PREFS_KEY);
      const value = raw[PREFS_KEY];
      if (value === undefined) return ok(DEFAULT_PREFS);
      const parsed = prefsSchema.safeParse(value);
      if (!parsed.success) return err({ reason: 'corrupt-prefs', detail: parsed.error.message });
      return ok(parsed.data);
    },

    async setPrefs(prefs) {
      try {
        await area.set({ [PREFS_KEY]: prefs });
      } catch {
        return err({ reason: 'write-failed', detail: 'Browser storage rejected the preference.' });
      }
      return ok(prefs);
    },
  };
}
