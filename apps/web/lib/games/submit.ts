import {
  fingerprint,
  judge,
  rankableDuration,
  type GameEvent,
  type GameRecord,
  type RankableDuration,
  type ValidationOutcome,
  type Verdict,
} from '@zetalog/shared';

import type { ApiErrorBody } from '../http';

export const RATE_WINDOW_MS = 60 * 60 * 1000;

export const RATE_LIMIT_MAX = 60;

/** Client wall clocks before this instant (2020-01-01T00:00:00Z) are treated as broken. */
export const MIN_PLAUSIBLE_STARTED_AT_MS = Date.parse('2020-01-01T00:00:00Z');

// Preserve offline play dates for display. The database uses receipt time for quotas.
export function playedAtIso(startedAtMs: number, nowMs: number): string {
  const plausible = startedAtMs >= MIN_PLAUSIBLE_STARTED_AT_MS && startedAtMs <= nowMs;
  return new Date(plausible ? startedAtMs : nowMs).toISOString();
}

/** A validated game row ready to persist. Column mapping happens in the port. */
export interface GameToInsert {
  readonly userId: string;
  readonly clientGameId: string;
  readonly playedAt: string;
  readonly settingsFingerprint: string;
  readonly rankableDuration: RankableDuration;
  readonly claimedScore: number;
  readonly serverScore: number;
  readonly status: ValidationOutcome;
  readonly telemetry: readonly GameEvent[];
  readonly validation: Verdict;
  readonly challengeId?: string | undefined;
}

// A retried submission can refer to a game the player has since removed.
export type PersistedOutcome = ValidationOutcome | 'user_removed';

/** The persisted outcome, whether freshly inserted or resolved from a conflict. */
export interface PersistedGame {
  readonly id: string;
  readonly outcome: PersistedOutcome;
  readonly serverScore: number;
}

/** The narrow database surface the submit pipeline needs. */
export interface SubmitPort {
  /** Existing idempotency key lookup must happen before rate limiting. */
  findExistingGame?: (userId: string, clientGameId: string) => Promise<PersistedGame | null>;
  countGamesReceivedSince(userId: string, sinceMs: number): Promise<number>;
  /** This user's accepted scores at `duration` — the history for the PB-jump rule. */
  getAcceptedScores(userId: string, duration: RankableDuration): Promise<number[]>;
  /** Validate optional online start evidence; null preserves the offline fallback. */
  resolveChallenge?: (
    userId: string,
    evidence: NonNullable<GameRecord['evidence']>,
    startedAtMs: number,
  ) => Promise<string | null>;
  /** Null means the atomic database-side rate check rejected this new id. */
  insertGame(
    game: GameToInsert,
    rateSinceMs: number,
    rateLimit: number,
  ): Promise<PersistedGame | null>;
}

export type SubmitResult =
  | { readonly status: 201; readonly body: PersistedGame }
  | { readonly status: 422 | 429; readonly body: ApiErrorBody };

const RATE_LIMITED: SubmitResult = {
  status: 429,
  body: {
    error: {
      code: 'rate-limited',
      message: 'Too many games submitted in the past hour. Please try again later.',
    },
  },
};

export async function submitGame(
  record: GameRecord,
  userId: string,
  nowMs: number,
  port: SubmitPort,
): Promise<SubmitResult> {
  const duration = rankableDuration(record.settings);
  if (duration === null) {
    return {
      status: 422,
      body: {
        error: {
          code: 'not-rankable',
          message: 'This game does not use the default Zetamac ranges at 30, 60, or 120 seconds.',
        },
      },
    };
  }

  const existing = await port.findExistingGame?.(userId, record.id);
  if (existing) return { status: 201, body: existing };

  const rateSinceMs = nowMs - RATE_WINDOW_MS;
  const recent = await port.countGamesReceivedSince(userId, rateSinceMs);
  if (recent >= RATE_LIMIT_MAX) {
    // A concurrent retry may have claimed the final slot since our first read.
    const concurrent = await port.findExistingGame?.(userId, record.id);
    return concurrent ? { status: 201, body: concurrent } : RATE_LIMITED;
  }

  const [acceptedScores, challengeId] = await Promise.all([
    port.getAcceptedScores(userId, duration),
    record.evidence && port.resolveChallenge?.(userId, record.evidence, record.startedAtMs),
  ]);
  const verdict = judge(record, { acceptedScores });

  const persisted = await port.insertGame(
    {
      userId,
      clientGameId: record.id,
      playedAt: playedAtIso(record.startedAtMs, nowMs),
      settingsFingerprint: fingerprint(record.settings),
      rankableDuration: duration,
      claimedScore: record.claimedScore,
      serverScore: verdict.serverScore,
      status: verdict.outcome,
      telemetry: record.events,
      validation: verdict,
      ...(challengeId ? { challengeId } : {}),
    },
    rateSinceMs,
    RATE_LIMIT_MAX,
  );

  return persisted === null ? RATE_LIMITED : { status: 201, body: persisted };
}
