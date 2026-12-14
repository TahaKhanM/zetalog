import { z } from 'zod';

import type { ApiClient } from './api.js';
import type { GameSync, StorageArea, Store, StoredGame } from './store.js';

// Rebuild the pending operations from local history after every worker restart.
// Only the retry schedule needs to survive separately.

export const SYNC_QUEUE_KEY = 'zl:v1:syncQueue';

// Retry after 1, 5, 25 and then 120 minutes.
export const BACKOFF_BASE_MS = 60_000;
export const BACKOFF_FACTOR = 5;
export const BACKOFF_CAP_MS = 2 * 60 * 60 * 1000;

export type SyncKind = 'submit' | 'revoke' | 'restore';

export interface SyncEntry {
  readonly clientGameId: string;
  readonly kind: SyncKind;
  readonly attempts: number;
  readonly nextAttemptAtMs: number;
}

const syncEntrySchema = z.object({
  clientGameId: z.string(),
  kind: z.enum(['submit', 'revoke', 'restore']),
  attempts: z.number().int().nonnegative(),
  nextAttemptAtMs: z.number(),
});

// attempts counts failures, starting at one.
export function backoffDelayMs(attempts: number): number {
  const raw = BACKOFF_BASE_MS * BACKOFF_FACTOR ** (attempts - 1);
  return Math.min(raw, BACKOFF_CAP_MS);
}

function desiredKind(game: StoredGame, userId?: string): SyncKind | null {
  if (userId !== undefined && game.ownerUserId !== userId) return null;
  const state = game.sync?.state;
  // DELETE and PATCH use the game ID. Only the initial POST needs raw events.
  // A pending POST may have succeeded before its response was lost.
  if (game.status === 'removed' && (state === 'uploaded' || state === 'pending')) return 'revoke';
  if (state === 'revoked' && (game.status === 'kept' || game.status === 'quarantined'))
    return 'restore';
  if (game.status !== 'kept') return null;
  if (game.telemetryPruned || game.rankableDuration === null) return null;
  return state === undefined || state === 'pending' ? 'submit' : null;
}

export interface ReconcileJob {
  readonly entry: SyncEntry;
  readonly game: StoredGame;
}

// Preserve backoff only if the same operation still applies to this game.
export function reconcileJobs(
  games: readonly StoredGame[],
  queue: readonly SyncEntry[],
  nowMs: number,
  userId?: string,
): ReconcileJob[] {
  const existing = new Map<string, SyncEntry>();
  for (const entry of queue) existing.set(`${entry.kind}:${entry.clientGameId}`, entry);

  const jobs: ReconcileJob[] = [];
  for (const game of games) {
    const kind = desiredKind(game, userId);
    if (kind === null) continue;
    const id = game.record.id;
    const prior = existing.get(`${kind}:${id}`);
    jobs.push({
      entry: prior ?? { clientGameId: id, kind, attempts: 0, nextAttemptAtMs: nowMs },
      game,
    });
  }
  return jobs;
}

export function reconcileQueue(
  games: readonly StoredGame[],
  queue: readonly SyncEntry[],
  nowMs: number,
  userId?: string,
): SyncEntry[] {
  return reconcileJobs(games, queue, nowMs, userId).map((job) => job.entry);
}

export interface SyncQueueStore {
  read(): Promise<SyncEntry[]>;
  write(entries: readonly SyncEntry[]): Promise<void>;
}

export function createSyncQueueStore(area: StorageArea): SyncQueueStore {
  return {
    async read() {
      const raw = await area.get(SYNC_QUEUE_KEY);
      const value = raw[SYNC_QUEUE_KEY];
      if (value === undefined) return [];
      const parsed = z.array(syncEntrySchema).safeParse(value);
      return parsed.success ? parsed.data : [];
    },
    async write(entries) {
      await area.set({ [SYNC_QUEUE_KEY]: entries });
    },
  };
}

export interface DrainSummary {
  readonly processed: number;
  readonly uploaded: number;
  readonly revoked: number;
  readonly failed: number;
  readonly retryScheduled: number;
  readonly authFailed: boolean;
  readonly remaining: number;
}

export type SyncStore = Pick<Store, 'listGames' | 'markSync'>;

export interface SyncDeps {
  readonly api: Pick<ApiClient, 'submitGame' | 'revokeGame' | 'restoreGame'>;
  readonly store: SyncStore;
  readonly queue: SyncQueueStore;
  readonly now: () => number;
  readonly isLinked: () => Promise<boolean>;
  readonly userId?: () => Promise<string | null>;
}

type Completion = 'uploaded' | 'revoked' | 'failed';
type EntryAction = Completion | 'retry' | 'auth-stop';

async function runJob(
  { api, store }: SyncDeps,
  { entry, game }: ReconcileJob,
): Promise<EntryAction> {
  const { kind, clientGameId: id } = entry;

  // A job is complete only once its result survives a worker restart.
  async function commit(
    sync: (GameSync & { state: Completion }) | undefined,
  ): Promise<EntryAction> {
    const saved = await store.markSync(id, sync);
    if (!saved.ok || saved.value === null) return 'retry';
    return sync?.state ?? 'revoked';
  }

  if (kind === 'revoke') {
    const result = await api.revokeGame(id);
    if (result.ok) return commit({ state: 'revoked' });
    if (result.error.kind === 'not-found') {
      // An unconfirmed upload may never have reached the server. Keep its events for a later POST.
      return commit(game.sync?.state === 'pending' ? undefined : { state: 'revoked' });
    }
    return result.error.kind === 'auth' ? 'auth-stop' : 'retry';
  }

  // Leave a restore marked revoked until PATCH succeeds, so retries never POST it.
  if (kind === 'submit' && game.sync === undefined) {
    const pending = await store.markSync(id, { state: 'pending' });
    if (!pending.ok || pending.value?.status !== 'kept') return 'retry';
  }
  const request = kind === 'submit' ? api.submitGame(game.record) : api.restoreGame(id);
  const result = await request;
  if (result.ok) {
    const { outcome, serverScore } = result.value;
    return commit({ state: 'uploaded', outcome, serverScore });
  }
  const failure = result.error.kind;
  if (failure === 'auth') return 'auth-stop';
  if (failure === 'not-rankable' || failure === 'bad-request' || failure === 'not-found') {
    return commit({ state: 'failed' });
  }
  return 'retry';
}

const EMPTY: DrainSummary = {
  processed: 0,
  uploaded: 0,
  revoked: 0,
  failed: 0,
  retryScheduled: 0,
  authFailed: false,
  remaining: 0,
};

// Authentication failures pause the whole queue until the next sign-in.
export async function drainSync(deps: SyncDeps): Promise<DrainSummary> {
  if (!(await deps.isLinked())) return EMPTY;

  const listed = await deps.store.listGames();
  if (!listed.ok) return EMPTY;

  const userId = deps.userId === undefined ? undefined : await deps.userId();
  if (deps.userId !== undefined && userId === null) return { ...EMPTY, authFailed: true };

  const now = deps.now();
  const jobs = reconcileJobs(listed.value, await deps.queue.read(), now, userId ?? undefined);

  const counts = { uploaded: 0, revoked: 0, failed: 0, retryScheduled: 0, processed: 0 };
  let authFailed = false;
  const remaining: SyncEntry[] = [];

  for (const job of jobs) {
    const { entry } = job;
    if (authFailed || entry.nextAttemptAtMs > now) {
      remaining.push(entry);
      continue;
    }
    counts.processed += 1;
    const action = await runJob(deps, job);
    if (action === 'retry') {
      const attempts = entry.attempts + 1;
      remaining.push({
        ...entry,
        attempts,
        nextAttemptAtMs: deps.now() + backoffDelayMs(attempts),
      });
      counts.retryScheduled += 1;
    } else if (action === 'auth-stop') {
      remaining.push(entry);
      authFailed = true;
    } else {
      counts[action] += 1;
    }
  }

  await deps.queue.write(remaining);
  return { ...counts, authFailed, remaining: remaining.length };
}
