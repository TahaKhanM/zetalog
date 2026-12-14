import {
  MAX_GAME_EVENTS,
  gameEvidenceSchema,
  err,
  ok,
  type GameRecord,
  type Result,
} from '@zetalog/shared';
import { z } from 'zod';

import { type AuthController, type FetchLike } from './auth.js';
import { WEB_APP_URL } from './endpoints.js';

/** The subset of `GET /api/profile` the extension reads (extra fields ignored). */
export const profileViewSchema = z.object({ leaderboardOptOut: z.boolean() });
export type ProfileView = z.infer<typeof profileViewSchema>;

export const submitOutcomeSchema = z.enum(['accepted', 'quarantined', 'rejected', 'user_removed']);
export type SubmitOutcome = z.infer<typeof submitOutcomeSchema>;

/** The 201 body of `POST /api/games`. */
export const submitSuccessSchema = z.object({
  id: z.string().min(1),
  outcome: submitOutcomeSchema,
  serverScore: z.number().int().nonnegative(),
});
export type SubmitSuccess = z.infer<typeof submitSuccessSchema>;

/** One game as `GET /api/games` returns it, for backfilling the popup history. */
export const remoteGameSchema = z.object({
  clientGameId: z.uuid(),
  playedAt: z.string().min(1),
  settingsFingerprint: z.string().min(1),
  rankableDuration: z.union([z.literal(30), z.literal(60), z.literal(120), z.null()]),
  claimedScore: z.number().int().nonnegative().max(MAX_GAME_EVENTS),
  serverScore: z.number().int().nonnegative(),
  status: submitOutcomeSchema,
});
export type RemoteGame = z.infer<typeof remoteGameSchema>;
export const gameChallengeSchema = gameEvidenceSchema;
export type GameChallenge = z.infer<typeof gameChallengeSchema>;

const listGamesResponseSchema = z
  .object({ games: z.array(remoteGameSchema) })
  .transform(({ games }) => games);

// The queue uses these categories to decide whether a retry can help.
export type ApiError =
  | { readonly kind: 'auth' }
  | { readonly kind: 'not-rankable' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'bad-request' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'server'; readonly status: number }
  | { readonly kind: 'network' };

export interface ApiAuth {
  accessToken(): Promise<string | null>;
  refresh(rejectedToken?: string): Promise<string | null>;
}

// A multi-game sync may outlive the account link that started it. Check
// ownership again after asynchronous credential migration or renewal.
export function authForAccount(
  auth: Pick<AuthController, 'storedUserId' | 'accessToken' | 'refresh'>,
  owner: string,
): ApiAuth {
  async function tokenFor(
    method: 'accessToken' | 'refresh',
    rejectedToken?: string,
  ): Promise<string | null> {
    if ((await auth.storedUserId()) !== owner) return null;
    const token = await auth[method](rejectedToken);
    return (await auth.storedUserId()) === owner ? token : null;
  }
  return {
    accessToken: () => tokenFor('accessToken'),
    refresh: (token) => tokenFor('refresh', token),
  };
}

export interface ApiDeps {
  readonly fetch: FetchLike;
  readonly auth: ApiAuth;
  readonly baseUrl?: string;
}

export interface ApiClient {
  submitGame(record: GameRecord): Promise<Result<SubmitSuccess, ApiError>>;
  revokeGame(clientGameId: string): Promise<Result<null, ApiError>>;
  restoreGame(clientGameId: string): Promise<Result<SubmitSuccess, ApiError>>;
  /** Transparent online binding; capture proceeds normally if this fails. */
  startChallenge(): Promise<Result<GameChallenge, ApiError>>;
  /** Revoke the active installation credential during an online unlink. */
  revokeSession(): Promise<Result<null, ApiError>>;
  /** Revoke a retained credential after local Unlink has already completed. */
  revokeCredential(token: string): Promise<Result<null, ApiError>>;
  /** The caller's own leaderboard-privacy state (defaults to visible if no row yet). */
  getProfile(): Promise<Result<ProfileView, ApiError>>;
  /** Set the leaderboard opt-out (true keeps the account off the public boards). */
  setLeaderboardOptOut(optOut: boolean): Promise<Result<null, ApiError>>;
  /** The account's recent games, to backfill the popup history after linking. */
  listGames(): Promise<Result<RemoteGame[], ApiError>>;
}

interface RawResponse {
  readonly status: number;
  readonly parsed: unknown;
}

// A truncated or malformed success body leaves the request outcome unknown.
function parseResponse<T>(schema: z.ZodType<T>, data: unknown): Result<T, ApiError> {
  const body = schema.safeParse(data);
  return body.success ? ok(body.data) : err({ kind: 'network' });
}

export function createApiClient(deps: ApiDeps): ApiClient {
  const baseUrl = deps.baseUrl ?? WEB_APP_URL;

  async function send(
    method: string,
    path: string,
    token: string,
    body?: object,
  ): Promise<Result<RawResponse, ApiError>> {
    let response;
    try {
      response = await deps.fetch(`${baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return err({ kind: 'network' });
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      parsed = undefined;
    }
    return ok({ status: response.status, parsed });
  }

  /** Send with the stored token, refreshing + retrying once on a 401. */
  async function authed(
    method: string,
    path: string,
    body?: object,
  ): Promise<Result<RawResponse, ApiError>> {
    const token = await deps.auth.accessToken();
    if (token === null) return err({ kind: 'auth' });

    const first = await send(method, path, token, body);
    if (!first.ok || first.value.status !== 401) return first;

    const refreshed = await deps.auth.refresh(token);
    if (refreshed === null) return err({ kind: 'auth' });

    const second = await send(method, path, refreshed, body);
    if (second.ok && second.value.status === 401) return err({ kind: 'auth' });
    return second;
  }

  // Offline unlink retries use the retained credential even if another account is active.
  async function revokeCredential(token: string): Promise<Result<null, ApiError>> {
    const response = await send('DELETE', '/api/extension/session', token);
    if (!response.ok) return response;
    const { status } = response.value;
    if (status === 200 || status === 401 || status === 404) return ok(null);
    return err({ kind: 'server', status });
  }

  return {
    async submitGame(record) {
      const response = await authed('POST', '/api/games', record);
      if (!response.ok) return response;
      const { status, parsed } = response.value;
      switch (status) {
        case 201:
          return parseResponse(submitSuccessSchema, parsed);
        case 400:
        case 413:
          return err({ kind: 'bad-request' });
        case 422:
          return err({ kind: 'not-rankable' });
        case 429:
          return err({ kind: 'rate-limited' });
        default:
          return err({ kind: 'server', status });
      }
    },

    async revokeGame(clientGameId) {
      const response = await authed('DELETE', `/api/games/${encodeURIComponent(clientGameId)}`);
      if (!response.ok) return response;
      const { status } = response.value;
      switch (status) {
        case 200:
          return ok(null);
        case 404:
          return err({ kind: 'not-found' });
        default:
          return err({ kind: 'server', status });
      }
    },

    async restoreGame(clientGameId) {
      const response = await authed('PATCH', `/api/games/${encodeURIComponent(clientGameId)}`);
      if (!response.ok) return response;
      const { status, parsed } = response.value;
      if (status === 200) {
        return parseResponse(submitSuccessSchema, parsed);
      }
      if (status === 404) return err({ kind: 'not-found' });
      return err({ kind: 'server', status });
    },

    async startChallenge() {
      const response = await authed('POST', '/api/games/challenge');
      if (!response.ok) return response;
      const { status, parsed } = response.value;
      if (status !== 201) return err({ kind: 'server', status });
      return parseResponse(gameChallengeSchema, parsed);
    },

    revokeCredential,

    async revokeSession() {
      const token = await deps.auth.accessToken();
      if (token === null) return err({ kind: 'auth' });
      return revokeCredential(token);
    },

    async getProfile() {
      const response = await authed('GET', '/api/profile');
      if (!response.ok) return response;
      const { status, parsed } = response.value;
      switch (status) {
        case 200:
          return parseResponse(profileViewSchema, parsed);
        // No profile row yet: treat as visible (the default) rather than an error.
        case 404:
          return ok({ leaderboardOptOut: false });
        default:
          return err({ kind: 'server', status });
      }
    },

    async setLeaderboardOptOut(optOut) {
      const response = await authed('POST', '/api/profile', { leaderboardOptOut: optOut });
      if (!response.ok) return response;
      const { status } = response.value;
      switch (status) {
        case 200:
          return ok(null);
        case 400:
          return err({ kind: 'bad-request' });
        default:
          return err({ kind: 'server', status });
      }
    },

    async listGames() {
      const response = await authed('GET', '/api/games');
      if (!response.ok) return response;
      const { status, parsed } = response.value;
      if (status !== 200) return err({ kind: 'server', status });
      return parseResponse(listGamesResponseSchema, parsed);
    },
  };
}
