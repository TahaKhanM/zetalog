import { assert, describe, expect, it } from 'vitest';

import {
  AUTH_STATE_KEY,
  SESSION_KEY,
  classifyIdentityFailure,
  createAuthController,
  requestRefresh,
  sessionSchema,
  type AuthStorageArea,
  type FetchLike,
  type IdentityApi,
  type Session,
} from './auth.js';
import { SUPABASE_URL } from './endpoints.js';

const CONFIG = { supabaseUrl: 'https://proj.supabase.co', anonKey: 'anon-key-123' };

const SESSION: Session = {
  accessToken: 'access-abc',
  refreshToken: 'refresh-xyz',
  userId: 'user-1',
};

const EXTENSION_SESSION: Session = { kind: 'extension', token: 'zlx_token', userId: 'user-7' };
const REFRESHED = { accessToken: 'access-NEW', refreshToken: 'refresh-NEW', userId: 'user-1' };

function fakeArea(
  initial: Record<string, unknown> = {},
): AuthStorageArea & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    data,
    get: (key) => Promise.resolve(data.has(key) ? { [key]: data.get(key) } : {}),
    set: (items) => {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
      return Promise.resolve();
    },
    remove: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
  };
}

const refreshResponse = {
  status: 200,
  body: { access_token: 'access-NEW', refresh_token: 'refresh-NEW', user: { id: 'user-1' } },
};
const supported = { status: 200, body: { supported: true } };

type FetchStep = { status: number; body?: unknown; malformed?: boolean } | Error;

function fetchSequence(steps: readonly FetchStep[]): FetchLike & {
  calls: string[];
  inits: RequestInit[];
} {
  const queue = [...steps];
  const calls: string[] = [];
  const inits: RequestInit[] = [];
  const fetchFn: FetchLike = (url, init) => {
    calls.push(url);
    inits.push(init);
    const next = queue.shift();
    if (next === undefined) return Promise.reject(new Error('no response queued'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: () =>
        next.malformed ? Promise.reject(new Error('not json')) : Promise.resolve(next.body ?? {}),
    });
  };
  return Object.assign(fetchFn, { calls, inits });
}

function fakeIdentity(
  complete: (authorizeUrl: string) => string | undefined | Promise<string | undefined>,
): IdentityApi & { authorizeUrls: string[] } {
  const authorizeUrls: string[] = [];
  return {
    authorizeUrls,
    getRedirectURL: (path = '') => `https://extension-id.chromiumapp.org/${path}`,
    launchWebAuthFlow: ({ url }) => {
      authorizeUrls.push(url);
      return Promise.resolve(complete(url));
    },
  };
}

function setup(session?: unknown, responses: readonly FetchStep[] = [], identity?: IdentityApi) {
  const area = fakeArea(session === undefined ? {} : { [SESSION_KEY]: session });
  const fetch = fetchSequence(responses);
  const controller = createAuthController(area, {
    fetch,
    config: CONFIG,
    apiBaseUrl: 'https://app.test',
    ...(identity && { identity }),
  });
  return { controller, data: area.data, fetch };
}

it('rejects a session missing a token', () => {
  expect(sessionSchema.safeParse({ ...SESSION, accessToken: '' }).success).toBe(false);
});

describe('classifyIdentityFailure', () => {
  it.each([
    ['The user did not approve access.', 'cancelled'],
    ['Authorization page could not be loaded.', 'network'],
    ['Did not redirect to the right URL.', 'invalid-callback'],
    ['Identity API is disabled in incognito windows.', 'identity-unavailable'],
    ['An unexpected browser failure occurred.', 'identity-failed'],
  ] as const)('maps Chrome Identity %s safely', (message, expected) => {
    expect(classifyIdentityFailure(new Error(message))).toBe(expected);
  });

  it('does not mistake an untyped rejection for a user cancellation', () => {
    expect(classifyIdentityFailure({ message: 'The user did not approve access.' })).toBe(
      'identity-failed',
    );
  });
});

describe('requestRefresh', () => {
  it('exchanges the refresh token for a new session', async () => {
    const fetch = fetchSequence([refreshResponse]);
    expect(await requestRefresh('refresh-xyz', fetch, CONFIG)).toEqual({
      ok: true,
      value: REFRESHED,
    });
    expect(fetch.calls).toEqual([
      'https://proj.supabase.co/auth/v1/token?grant_type=refresh_token',
    ]);
    expect(fetch.inits[0]).toMatchObject({
      method: 'POST',
      headers: { apikey: CONFIG.anonKey },
      body: JSON.stringify({ refresh_token: 'refresh-xyz' }),
    });
  });

  it('uses the bundled config when no override is supplied', async () => {
    const fetch = fetchSequence([refreshResponse]);
    expect((await requestRefresh('r', fetch)).ok).toBe(true);
    expect(fetch.calls).toEqual([`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`]);
  });

  it.each([
    ['network', new Error('secret-refresh')],
    ['400', { status: 400 }],
    ['malformed', { status: 200, malformed: true }],
    ['shape', { status: 200, body: { access_token: 'a' } }],
  ] as const)('reports %s errors without exposing the token', async (detail, response) => {
    const result = await requestRefresh('secret-refresh', fetchSequence([response]), CONFIG);
    assert(!result.ok);
    expect(result.error.reason).toBe('refresh-failed');
    expect(result.error.detail).toContain(detail);
    expect(result.error.detail).not.toContain('secret-refresh');
  });
});

describe('createAuthController', () => {
  it('uses the bundled Supabase endpoint when no config is supplied', async () => {
    const fetch = fetchSequence([refreshResponse]);
    const controller = createAuthController(fakeArea({ [SESSION_KEY]: SESSION }), { fetch });
    expect(await controller.refresh()).toBe(REFRESHED.accessToken);
    expect(fetch.calls).toEqual([`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`]);
  });

  it.each([
    ['missing', undefined],
    ['corrupt', { accessToken: 123 }],
  ] as const)('exposes no credentials for a %s session', async (_, session) => {
    const { controller, fetch, data } = setup(session);
    const result = await controller.read();
    if (session === undefined) expect(result).toEqual({ ok: true, value: null });
    else expect(result).toMatchObject({ ok: false, error: { reason: 'corrupt-session' } });

    expect(await controller.storedUserId()).toBeNull();
    expect(await controller.extensionCredential()).toBeNull();
    expect(await controller.accessToken()).toBeNull();
    expect(await controller.userId()).toBeNull();
    expect(await controller.refresh()).toBeNull();
    expect(await controller.isLinked()).toBe(false);
    expect(data.has(SESSION_KEY)).toBe(false);
    expect(await controller.needsRelink()).toBe(session !== undefined);
    expect(fetch.calls).toEqual([]);
  });

  it('persists a session and clears it on unlink', async () => {
    const { controller, data } = setup(undefined, [{ status: 503 }]);
    await controller.save(SESSION);
    expect(data.get(SESSION_KEY)).toEqual(SESSION);
    expect(await controller.read()).toEqual({ ok: true, value: SESSION });
    expect(await controller.isLinked()).toBe(true);
    expect(await controller.needsRelink()).toBe(false);
    expect(await controller.accessToken()).toBe('access-abc');
    await controller.clear();
    expect(data.has(SESSION_KEY)).toBe(false);
  });

  it('reads an extension credential without a refresh or migration', async () => {
    const { controller, fetch } = setup(EXTENSION_SESSION);
    expect(await controller.extensionCredential()).toBe('zlx_token');
    expect(await controller.accessToken()).toBe('zlx_token');
    expect(await controller.storedUserId()).toBe('user-7');
    expect(await controller.userId()).toBe('user-7');
    expect(fetch.calls).toEqual([]);
  });

  it('reads the legacy owner during capture without exposing the JWT as a credential', async () => {
    const { controller, fetch } = setup(SESSION);
    expect(await controller.storedUserId()).toBe('user-1');
    expect(await controller.extensionCredential()).toBeNull();
    expect(fetch.calls).toEqual([]);
  });

  const migrate = 'https://app.test/api/extension/migrate';
  const refresh = 'https://proj.supabase.co/auth/v1/token?grant_type=refresh_token';
  it.each([
    { when: 'directly', prefix: [], calls: [migrate], token: SESSION.accessToken },
    {
      when: 'after one refresh',
      prefix: [{ status: 401 }, refreshResponse],
      calls: [migrate, refresh, migrate],
      token: REFRESHED.accessToken,
    },
  ])('migrates a legacy session $when', async ({ prefix, calls, token }) => {
    const credential = { token: 'zlx_migrated', userId: 'user-1' };
    const { controller, data, fetch } = setup(SESSION, [
      ...prefix,
      { status: 200, body: credential },
    ]);
    expect(await controller.accessToken()).toBe(credential.token);
    expect(data.get(SESSION_KEY)).toEqual({ kind: 'extension', ...credential });
    expect(await controller.needsRelink()).toBe(false);
    expect(fetch.calls).toEqual(calls);
    expect(fetch.inits.at(-1)?.headers).toMatchObject({ authorization: `Bearer ${token}` });
  });

  it.each([
    ['network failure', new Error('offline')],
    ['server failure', { status: 503 }],
    ['forbidden response', { status: 403 }],
    ['malformed JSON', { status: 200, malformed: true }],
    ['unexpected body', { status: 200, body: { token: '' } }],
  ] as const)('keeps the original token after a migration %s', async (_, response) => {
    const { controller, data } = setup(SESSION, [response]);
    expect(await controller.accessToken()).toBe(SESSION.accessToken);
    expect(data.get(SESSION_KEY)).toEqual(SESSION);
    expect(await controller.needsRelink()).toBe(false);
  });

  it('keeps the refreshed token if the second migration attempt hits an outage', async () => {
    const { controller, data } = setup(SESSION, [
      { status: 401 },
      refreshResponse,
      { status: 503 },
    ]);
    expect(await controller.accessToken()).toBe(REFRESHED.accessToken);
    expect(data.get(SESSION_KEY)).toEqual(REFRESHED);
  });

  it('keeps the legacy session during a temporary refresh outage', async () => {
    const { controller, data } = setup(SESSION, [{ status: 401 }, { status: 503 }]);
    expect(await controller.accessToken()).toBeNull();
    expect(data.get(SESSION_KEY)).toEqual(SESSION);
    expect(await controller.needsRelink()).toBe(false);
  });

  it.each([
    ['refresh token', [{ status: 400 }]],
    ['refreshed JWT', [refreshResponse, { status: 401 }]],
  ] as const)('requires relinking after the server rejects the %s', async (_, retry) => {
    const { controller, data } = setup(SESSION, [{ status: 401 }, ...retry]);
    expect(await controller.accessToken()).toBeNull();
    expect(data.has(SESSION_KEY)).toBe(false);
    expect(await controller.needsRelink()).toBe(true);
  });

  it('uses an explicit Chrome identity PKCE redirect and stores only the returned credential', async () => {
    const identity = fakeIdentity((authorizeUrl) => {
      const url = new URL(authorizeUrl);
      expect(url.pathname).toBe('/api/extension/link/authorize');
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://extension-id.chromiumapp.org/zetalog-link',
      );
      expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      const state = url.searchParams.get('state');
      expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
      return `https://extension-id.chromiumapp.org/zetalog-link?code=one-time-code&state=${state ?? ''}`;
    });
    const { controller, data, fetch } = setup(
      undefined,
      [supported, { status: 200, body: { credential: 'zlx_opaque', userId: 'user-7' } }],
      identity,
    );

    expect(await controller.beginLink()).toEqual({ ok: true });
    expect(identity.authorizeUrls).toHaveLength(1);
    expect(fetch.calls).toEqual([
      'https://app.test/api/extension/link/status?redirect_uri=https%3A%2F%2Fextension-id.chromiumapp.org%2Fzetalog-link',
      'https://app.test/api/extension/link/token',
    ]);
    const exchangeBody: unknown = JSON.parse(fetch.inits[1]?.body as string);
    expect(exchangeBody).toMatchObject({
      code: 'one-time-code',
      redirectUri: 'https://extension-id.chromiumapp.org/zetalog-link',
    });
    expect(exchangeBody).toHaveProperty(
      'codeVerifier',
      expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    );
    expect(data.get(SESSION_KEY)).toEqual({
      kind: 'extension',
      token: 'zlx_opaque',
      userId: 'user-7',
    });
  });

  it.each([
    [
      'invalid-callback',
      (): string => 'https://extension-id.chromiumapp.org/not-our-redirect?code=x&state=y',
    ],
    ['cancelled', () => Promise.reject(new Error('The user did not approve access.'))],
  ] as const)('stops before the code exchange on %s', async (error, complete) => {
    const { controller, fetch } = setup(undefined, [supported], fakeIdentity(complete));
    expect(await controller.beginLink()).toEqual({ ok: false, error });
    expect(fetch.calls).toHaveLength(1);
  });

  it('requires Chrome Identity to initiate linking', async () => {
    const { controller, fetch } = setup();
    expect(await controller.beginLink()).toEqual({ ok: false, error: 'identity-unavailable' });
    expect(fetch.calls).toEqual([]);
  });

  it.each([
    ['network failure', new Error('offline'), 'network'],
    ['unconfigured extension id', { status: 409, body: {} }, 'extension-not-enabled'],
    ['server failure', { status: 503, body: {} }, 'server'],
  ] as const)(
    'stops before Chrome Identity when the link preflight has a %s',
    async (_name, step, error) => {
      const identity = fakeIdentity(() => undefined);
      const { controller } = setup(undefined, [step], identity);
      expect(await controller.beginLink()).toEqual({ ok: false, error });
      expect(identity.authorizeUrls).toEqual([]);
    },
  );

  it.each([
    ['network failure', new Error('offline')],
    ['non-success response', { status: 429, body: {} }],
    ['malformed JSON', { status: 200, malformed: true }],
    ['unexpected response', { status: 200, body: { credential: 'missing-user' } }],
  ] as const)('keeps no credential when the token exchange has %s', async (_name, step) => {
    const identity = fakeIdentity((authorizeUrl) => {
      const state = new URL(authorizeUrl).searchParams.get('state');
      return `https://extension-id.chromiumapp.org/zetalog-link?code=one-time-code&state=${state ?? ''}`;
    });
    const { controller, data } = setup(undefined, [supported, step], identity);
    expect(await controller.beginLink()).toEqual({ ok: false, error: 'exchange-failed' });
    expect(data.has(SESSION_KEY)).toBe(false);
  });

  it('shares a single token exchange and persists the new session', async () => {
    const { controller, fetch, data } = setup(SESSION, [refreshResponse]);
    const tokens = await Promise.all([controller.refresh(), controller.refresh()]);
    expect(fetch.calls).toHaveLength(1);
    expect(tokens).toEqual(['access-NEW', 'access-NEW']);
    expect(data.get(SESSION_KEY)).toEqual(REFRESHED);
  });

  it.each([
    ['extension credential', EXTENSION_SESSION, []],
    ['legacy token', SESSION, [{ status: 401 }]],
  ] as const)('clears an invalid %s and requests relinking', async (_, session, responses) => {
    const { controller, data, fetch } = setup(session, responses);
    expect(await controller.refresh()).toBeNull();
    expect(data.has(SESSION_KEY)).toBe(false);
    expect(await controller.needsRelink()).toBe(true);
    expect(fetch.calls).toHaveLength(responses.length);
  });

  it.each([new Error('offline'), { status: 429 }])(
    'keeps the session on a transient refresh failure',
    async (response) => {
      const { controller, data } = setup(SESSION, [response]);
      expect(await controller.refresh()).toBeNull();
      expect(data.get(SESSION_KEY)).toEqual(SESSION);
      expect(await controller.needsRelink()).toBe(false);
    },
  );

  it('discards a stale storage read when a different account links', async () => {
    const { controller, fetch } = setup(SESSION);
    const token = controller.accessToken();
    await controller.save(EXTENSION_SESSION);
    expect(await token).toBe('zlx_token');
    expect(fetch.calls).toHaveLength(0);
  });

  it('keeps an explicit unlink when a previous link finishes late', async () => {
    const identity = fakeIdentity((url) => {
      const state = new URL(url).searchParams.get('state');
      return `https://extension-id.chromiumapp.org/zetalog-link?code=late&state=${state ?? ''}`;
    });
    const { controller, data } = setup(
      SESSION,
      [supported, { status: 200, body: { credential: 'zlx_late', userId: 'user-1' } }],
      identity,
    );
    const link = controller.beginLink();
    await controller.clear();
    expect(await link).toEqual({ ok: false, error: 'cancelled' });
    expect(data.has(SESSION_KEY)).toBe(false);
  });

  it('ignores a delayed 401 for a previous credential', async () => {
    const { controller, data } = setup(EXTENSION_SESSION);
    expect(await controller.refresh('zlx_old')).toBeNull();
    expect(data.get(SESSION_KEY)).toEqual(EXTENSION_SESSION);
  });

  it.each(['accessToken', 'refresh'] as const)(
    'cannot restore an unlinked session after %s',
    async (method) => {
      const area = fakeArea({ [SESSION_KEY]: SESSION });
      const controller = createAuthController(area, {
        fetch: async () => {
          await controller.clear();
          return {
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve(
                method === 'refresh'
                  ? refreshResponse.body
                  : { token: 'zlx_late', userId: 'user-1' },
              ),
          };
        },
      });
      expect(await controller[method]()).toBeNull();
      expect(await controller.read()).toEqual({ ok: true, value: null });
    },
  );

  it('userId fails closed if storage disappears between token and owner reads', async () => {
    let reads = 0;
    const area = fakeArea({ [SESSION_KEY]: EXTENSION_SESSION });
    const controller = createAuthController(
      {
        ...area,
        get: (key) => {
          reads += 1;
          return Promise.resolve(reads === 1 ? { [key]: EXTENSION_SESSION } : {});
        },
      },
      { fetch: fetchSequence([]), config: CONFIG },
    );
    expect(await controller.userId()).toBeNull();
  });

  it('needsRelink defaults to false for a missing or corrupt auth-state record', async () => {
    const missing = createAuthController(fakeArea(), { fetch: fetchSequence([]), config: CONFIG });
    const corrupt = createAuthController(fakeArea({ [AUTH_STATE_KEY]: { needsRelink: 'yes' } }), {
      fetch: fetchSequence([]),
      config: CONFIG,
    });
    expect(await missing.needsRelink()).toBe(false);
    expect(await corrupt.needsRelink()).toBe(false);
  });
});
