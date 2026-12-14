import { ZETAMAC_DEFAULT_SETTINGS, type GameRecord } from '@zetalog/shared';
import { describe, expect, it } from 'vitest';

import { type FetchLike } from './auth.js';
import { authForAccount, createApiClient, type ApiAuth } from './api.js';

const RECORD: GameRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  startedAtMs: 1_700_000_000_000,
  playedMs: 120_000,
  settings: ZETAMAC_DEFAULT_SETTINGS,
  events: [],
  claimedScore: 42,
};

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** A fetch stub replaying a queue of responses and recording every request. */
function scriptedFetch(responses: ({ status: number; body?: unknown } | Error)[]): {
  fetch: FetchLike;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  const queue = [...responses];
  const fetchFn: FetchLike = (url, init) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: (init.headers as Record<string, string> | undefined) ?? {},
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    const next = queue.shift();
    if (next === undefined) throw new Error('scriptedFetch: no response queued');
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: () =>
        next.body === undefined ? Promise.reject(new Error('no body')) : Promise.resolve(next.body),
    });
  };
  return { fetch: fetchFn, calls };
}

/** An auth double: a fixed access token and a scripted refresh outcome. */
function fakeAuth(
  token: string | null,
  refreshTo: string | null = null,
): ApiAuth & { refreshes: number } {
  return {
    refreshes: 0,
    accessToken: () => Promise.resolve(token),
    refresh() {
      this.refreshes += 1;
      return Promise.resolve(refreshTo);
    },
  };
}

function setup(
  responses: Parameters<typeof scriptedFetch>[0],
  token: string | null = 't',
  refreshTo: string | null = null,
) {
  const { fetch, calls } = scriptedFetch(responses);
  const auth = fakeAuth(token, refreshTo);
  return { client: createApiClient({ fetch, auth, baseUrl: 'https://app.test' }), calls, auth };
}

const OK_SUBMIT = { status: 201, body: { id: 'server-id', outcome: 'accepted', serverScore: 42 } };

describe('account-bound requests', () => {
  it('sends no authenticated requests while signed out', async () => {
    const { client, calls } = setup([], null);
    const responses = await Promise.all([
      client.submitGame(RECORD),
      client.revokeGame(RECORD.id),
      client.restoreGame(RECORD.id),
      client.startChallenge(),
      client.getProfile(),
      client.setLeaderboardOptOut(true),
      client.listGames(),
      client.revokeSession(),
    ]);
    for (const response of responses)
      expect(response).toEqual({ ok: false, error: { kind: 'auth' } });
    expect(calls).toHaveLength(0);
  });

  it('stops a batch after an account switch and leaves the new session alone', async () => {
    let account = 'first';
    const auth = fakeAuth('token-a', 'token-b');
    const scoped = authForAccount(
      Object.assign(auth, { storedUserId: () => Promise.resolve(account) }),
      'first',
    );
    const { fetch, calls } = scriptedFetch([OK_SUBMIT]);
    const client = createApiClient({ fetch, auth: scoped, baseUrl: 'https://app.test' });
    expect((await client.submitGame(RECORD)).ok).toBe(true);
    account = 'second';
    expect(await client.submitGame(RECORD)).toEqual({ ok: false, error: { kind: 'auth' } });
    expect(await scoped.refresh()).toBeNull();
    expect(auth.refreshes).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('discards a credential if ownership changes during renewal', async () => {
    let account = 'first';
    const scoped = authForAccount(
      {
        storedUserId: () => Promise.resolve(account),
        accessToken: () => Promise.resolve('old'),
        refresh: () => {
          account = 'second';
          return Promise.resolve('other');
        },
      },
      'first',
    );
    expect(await scoped.refresh()).toBeNull();
  });
});

describe('createApiClient.submitGame', () => {
  it('POSTs the record with a bearer token and parses the 201 body', async () => {
    const { client, calls } = setup([OK_SUBMIT], 'tok-1');

    const result = await client.submitGame(RECORD);

    expect(result).toEqual({
      ok: true,
      value: { id: 'server-id', outcome: 'accepted', serverScore: 42 },
    });
    expect(calls[0]?.url).toBe('https://app.test/api/games');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.authorization).toBe('Bearer tok-1');
    expect(JSON.parse(calls[0]?.body ?? '')).toMatchObject({ id: RECORD.id, claimedScore: 42 });
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const { client, calls, auth } = setup([{ status: 401 }, OK_SUBMIT], 'stale', 'fresh');

    const result = await client.submitGame(RECORD);

    expect(result.ok).toBe(true);
    expect(auth.refreshes).toBe(1);
    expect(calls[0]?.headers.authorization).toBe('Bearer stale');
    expect(calls[1]?.headers.authorization).toBe('Bearer fresh');
  });

  it.each([
    { refresh: null, retry: [], kind: 'auth' },
    { refresh: 'fresh', retry: [new Error('dropped')], kind: 'network' },
    { refresh: 'fresh', retry: [{ status: 401 }], kind: 'auth' },
  ])('refreshes at most once after a 401 ($kind)', async ({ refresh, retry, kind }) => {
    const { client, auth } = setup([{ status: 401 }, ...retry], 'stale', refresh);
    expect(await client.submitGame(RECORD)).toEqual({ ok: false, error: { kind } });
    expect(auth.refreshes).toBe(1);
  });

  it.each([
    [400, { kind: 'bad-request' }],
    [413, { kind: 'bad-request' }],
    [422, { kind: 'not-rankable' }],
    [429, { kind: 'rate-limited' }],
    [503, { kind: 'server', status: 503 }],
  ] as const)('classifies HTTP %i', async (status, error) => {
    const { client } = setup([{ status }]);
    expect(await client.submitGame(RECORD)).toEqual({ ok: false, error });
  });

  it.each([new Error('offline'), { status: 201, body: { id: 'x' } }])(
    'retries an unreadable submission response',
    async (response) => {
      expect(await setup([response]).client.submitGame(RECORD)).toEqual({
        ok: false,
        error: { kind: 'network' },
      });
    },
  );

  it('defaults the base URL to the bundled web app when none is injected', async () => {
    const { fetch, calls } = scriptedFetch([OK_SUBMIT]);
    const client = createApiClient({ fetch, auth: fakeAuth('t') });
    await client.submitGame(RECORD);
    expect(calls[0]?.url).toBe('https://www.zetalog.co.uk/api/games');
  });
});

describe('createApiClient.revokeGame', () => {
  it('DELETEs the game and resolves ok on 200', async () => {
    const { client, calls } = setup([{ status: 200, body: { ok: true } }]);
    const result = await client.revokeGame('game-9');
    expect(result).toEqual({ ok: true, value: null });
    expect(calls[0]?.url).toBe('https://app.test/api/games/game-9');
    expect(calls[0]?.method).toBe('DELETE');
    expect(calls[0]?.body).toBeUndefined();
  });

  it('maps 404 to not-found', async () => {
    const { client } = setup([{ status: 404, body: {} }]);
    expect(await client.revokeGame('game-9')).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('percent-encodes the client game id in the path', async () => {
    const { client, calls } = setup([{ status: 200, body: { ok: true } }]);
    await client.revokeGame('a/b c?d');
    expect(calls[0]?.url).toBe('https://app.test/api/games/a%2Fb%20c%3Fd');
  });

  it('refreshes and retries on 401', async () => {
    const { client, calls } = setup(
      [{ status: 401 }, { status: 200, body: { ok: true } }],
      'stale',
      'fresh',
    );
    expect(await client.revokeGame('g')).toEqual({ ok: true, value: null });
    expect(calls[1]?.headers.authorization).toBe('Bearer fresh');
  });

  it('maps an unexpected status to a server error', async () => {
    const { client } = setup([{ status: 500, body: {} }]);
    expect(await client.revokeGame('g')).toEqual({
      ok: false,
      error: { kind: 'server', status: 500 },
    });
  });
});

describe('createApiClient.restoreGame', () => {
  it('PATCHes the encoded game id and parses the restored server verdict', async () => {
    const { client, calls } = setup([
      { status: 200, body: { id: 'server-id', outcome: 'quarantined', serverScore: 41 } },
    ]);

    expect(await client.restoreGame('a/b c')).toEqual({
      ok: true,
      value: { id: 'server-id', outcome: 'quarantined', serverScore: 41 },
    });
    expect(calls[0]).toMatchObject({
      url: 'https://app.test/api/games/a%2Fb%20c',
      method: 'PATCH',
      body: undefined,
    });
  });

  it('rejects a malformed success body', async () => {
    const { client } = setup([{ status: 200, body: { id: 'server-id' } }]);
    expect(await client.restoreGame('g')).toEqual({ ok: false, error: { kind: 'network' } });
  });

  it.each([
    [404, { kind: 'not-found' }],
    [503, { kind: 'server', status: 503 }],
  ] as const)('classifies a restore failure (%i)', async (status, error) => {
    expect(await setup([{ status }]).client.restoreGame('g')).toEqual({ ok: false, error });
  });
});

describe('createApiClient.startChallenge', () => {
  const challenge = {
    challengeId: '44444444-4444-4444-8444-444444444444',
    nonce: 'zlc_nonce-123456789',
  };

  it('POSTs without a body and parses a challenge', async () => {
    const { client, calls } = setup([{ status: 201, body: challenge }]);
    expect(await client.startChallenge()).toEqual({ ok: true, value: challenge });
    expect(calls[0]).toMatchObject({
      url: 'https://app.test/api/games/challenge',
      method: 'POST',
      body: undefined,
    });
  });

  it('rejects a malformed challenge body', async () => {
    const { client } = setup([{ status: 201, body: { challengeId: 'bad', nonce: 'short' } }]);
    expect(await client.startChallenge()).toEqual({ ok: false, error: { kind: 'network' } });
  });

  it('maps a non-201 challenge response', async () => {
    const failed = setup([{ status: 503, body: {} }]);
    expect(await failed.client.startChallenge()).toEqual({
      ok: false,
      error: { kind: 'server', status: 503 },
    });
  });
});

describe('createApiClient.revokeCredential', () => {
  it.each([200, 401, 404])('treats status %s as a terminal success', async (status) => {
    const { client, calls } = setup([{ status, body: {} }], null);
    expect(await client.revokeCredential('zlx_pending')).toEqual({ ok: true, value: null });
    expect(calls[0]).toMatchObject({
      url: 'https://app.test/api/extension/session',
      method: 'DELETE',
      body: undefined,
    });
  });

  it('revokes a retained credential without reading or refreshing the active session', async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: {} }]);
    const auth: ApiAuth = {
      accessToken: () => Promise.reject(new Error('must not read active auth')),
      refresh: () => Promise.reject(new Error('must not refresh active auth')),
    };
    const client = createApiClient({ fetch, auth, baseUrl: 'https://app.test' });

    expect(await client.revokeCredential('zlx_pending')).toEqual({ ok: true, value: null });
    expect(calls[0]?.headers).toMatchObject({ authorization: 'Bearer zlx_pending' });
  });

  it('retains a credential when its direct revocation request cannot reach the server', async () => {
    const { client } = setup([new Error('offline')], null);
    expect(await client.revokeCredential('zlx_pending')).toEqual({
      ok: false,
      error: { kind: 'network' },
    });
  });

  it('maps an unexpected status to a retryable server failure', async () => {
    const failed = setup([{ status: 500, body: {} }]);
    expect(await failed.client.revokeCredential('zlx_pending')).toEqual({
      ok: false,
      error: { kind: 'server', status: 500 },
    });
  });

  it('revokes the active credential', async () => {
    const active = setup([{ status: 200, body: {} }], 'zlx_active');
    expect(await active.client.revokeSession()).toEqual({ ok: true, value: null });
  });
});

describe('createApiClient.getProfile', () => {
  it('GETs the profile and parses the opt-out flag', async () => {
    const { client, calls } = setup([
      { status: 200, body: { displayName: 'ada', independent: false, leaderboardOptOut: true } },
    ]);
    expect(await client.getProfile()).toEqual({ ok: true, value: { leaderboardOptOut: true } });
    expect(calls[0]?.url).toBe('https://app.test/api/profile');
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.body).toBeUndefined();
  });

  it('treats a 404 (no profile row yet) as visible', async () => {
    const { client } = setup([{ status: 404, body: {} }]);
    expect(await client.getProfile()).toEqual({ ok: true, value: { leaderboardOptOut: false } });
  });

  it('reports a network error when the 200 body is malformed', async () => {
    const { client } = setup([{ status: 200, body: { displayName: 'ada' } }]);
    expect(await client.getProfile()).toEqual({ ok: false, error: { kind: 'network' } });
  });

  it('maps an unexpected status to a server error', async () => {
    const { client } = setup([{ status: 500, body: {} }]);
    expect(await client.getProfile()).toEqual({
      ok: false,
      error: { kind: 'server', status: 500 },
    });
  });

  it('reports a network error when fetch throws', async () => {
    const { client } = setup([new Error('offline')]);
    expect(await client.getProfile()).toEqual({ ok: false, error: { kind: 'network' } });
  });
});

describe('createApiClient.setLeaderboardOptOut', () => {
  it('POSTs the opt-out to /api/profile and resolves ok on 200', async () => {
    const { client, calls } = setup([{ status: 200, body: { ok: true } }]);
    expect(await client.setLeaderboardOptOut(true)).toEqual({ ok: true, value: null });
    expect(calls[0]?.url).toBe('https://app.test/api/profile');
    expect(calls[0]?.method).toBe('POST');
    expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ leaderboardOptOut: true });
  });

  it('maps 400 to bad-request', async () => {
    const { client } = setup([{ status: 400, body: {} }]);
    expect(await client.setLeaderboardOptOut(false)).toEqual({
      ok: false,
      error: { kind: 'bad-request' },
    });
  });

  it('maps an unexpected status to a server error', async () => {
    const { client } = setup([{ status: 500, body: {} }]);
    expect(await client.setLeaderboardOptOut(true)).toEqual({
      ok: false,
      error: { kind: 'server', status: 500 },
    });
  });
});

describe('createApiClient.listGames', () => {
  const remote = {
    clientGameId: '11111111-1111-4111-8111-111111111111',
    playedAt: '2026-07-01T00:00:00.000Z',
    settingsFingerprint: 'add:2-100x2-100|sub:on|mul:2-12x2-100|div:on|t:120',
    rankableDuration: 120 as const,
    claimedScore: 40,
    serverScore: 42,
    status: 'accepted' as const,
  };

  it.each([{ clientGameId: 'bad-id' }, { claimedScore: 20_001 }])(
    'rejects a row that would corrupt the local game history: %j',
    async (invalid) => {
      const { client } = setup([{ status: 200, body: { games: [{ ...remote, ...invalid }] } }]);
      expect(await client.listGames()).toEqual({ ok: false, error: { kind: 'network' } });
    },
  );

  it('GETs and parses the games array', async () => {
    const { client, calls } = setup([{ status: 200, body: { games: [remote] } }]);
    expect(await client.listGames()).toEqual({ ok: true, value: [remote] });
    expect(calls[0]?.url).toBe('https://app.test/api/games');
    expect(calls[0]?.method).toBe('GET');
  });

  it('reports a network error when the body is malformed', async () => {
    const { client } = setup([{ status: 200, body: { games: [{ clientGameId: 'x' }] } }]);
    expect(await client.listGames()).toEqual({ ok: false, error: { kind: 'network' } });
  });

  it('maps an unexpected status to a server error', async () => {
    const { client } = setup([{ status: 500, body: {} }]);
    expect(await client.listGames()).toEqual({ ok: false, error: { kind: 'server', status: 500 } });
  });
});
