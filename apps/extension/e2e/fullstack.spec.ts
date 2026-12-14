import { createHash, randomBytes } from 'node:crypto';

import { ZETAMAC_DEFAULT_SETTINGS, type GameRecord } from '@zetalog/shared';
import { expect, test } from '@playwright/test';

import { createApiClient } from '../lib/api.js';

import {
  FULLSTACK,
  REDIRECT_URI,
  WEB_URL,
  readSupabaseEnv,
  type SupabaseEnv,
} from '../../web/e2e/local-stack.js';

test.describe('full-stack leaderboard smoke', () => {
  test.skip(!FULLSTACK, 'set ZL_FULLSTACK=1 with a local `supabase start` running');
  test.describe.configure({ timeout: 180_000 });

  let sb: SupabaseEnv;

  test.beforeAll(() => {
    sb = readSupabaseEnv();
  });

  test('links an independent session and exercises its complete game lifecycle', async ({
    browser,
  }) => {
    const api = sb.API_URL;
    const suffix = Math.random().toString(36).slice(2, 8);
    const email = `e2e_${suffix}@example.com`;
    const password = 'test-password-123';
    const displayName = `E2E_${suffix}`;

    const created = await fetch(`${api}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: sb.SERVICE_ROLE_KEY,
        authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    const user = (await created.json()) as { id: string };
    expect(created.status).toBe(200);

    const named = await fetch(`${api}/rest/v1/profiles?id=eq.${user.id}`, {
      method: 'PATCH',
      headers: {
        apikey: sb.SERVICE_ROLE_KEY,
        authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
        'content-type': 'application/json',
        prefer: 'return=minimal',
      },
      body: JSON.stringify({ display_name: displayName }),
    });
    expect(named.status).toBe(204);

    const reserveAlias = (codeHash: string) =>
      fetch(`${api}/rest/v1/rpc/reserve_uni_verification`, {
        method: 'POST',
        headers: {
          apikey: sb.SERVICE_ROLE_KEY,
          authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          p_user_id: user.id,
          p_email: `parallel_${suffix}@dur.ac.uk`,
          p_code_hash: codeHash,
          p_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
          p_per_email_limit: 1,
          p_global_limit: 100,
        }),
      });
    const reservations = await Promise.all([
      reserveAlias('parallel-code-one'),
      reserveAlias('parallel-code-two'),
    ]);
    expect(reservations.map((response) => response.status)).toEqual([200, 200]);
    const reservationResults = await Promise.all(
      reservations.map(async (response) => (await response.json()) as string),
    );
    expect(reservationResults.filter((value) => value === 'rate-limited')).toHaveLength(1);
    expect(
      reservationResults.filter((value) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value),
      ),
    ).toHaveLength(1);

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${WEB_URL}/signin`);
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(`${WEB_URL}/me`);

    const verifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(32).toString('base64url');
    const authorizeUrl = new URL('/api/extension/link/authorize', WEB_URL);
    authorizeUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('state', state);
    const authorized = await context.request.get(authorizeUrl.toString(), { maxRedirects: 0 });
    expect(authorized.status()).toBe(303);
    const callback = new URL(authorized.headers().location ?? '');
    expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
    expect(callback.searchParams.get('state')).toBe(state);
    const code = callback.searchParams.get('code');
    expect(code).toBeTruthy();

    const exchange = async () =>
      fetch(`${WEB_URL}/api/extension/link/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, codeVerifier: verifier, redirectUri: REDIRECT_URI }),
      });
    const exchanged = await exchange();
    expect(exchanged.status).toBe(200);
    const linked = (await exchanged.json()) as { credential: string; userId: string };
    expect(linked.credential).toMatch(/^zlx_[A-Za-z0-9_-]{43}$/);
    expect(linked.userId).toBe(user.id);
    expect((await exchange()).status).toBe(401); // authorization codes are single-use

    const client = createApiClient({
      fetch: (url, init) => fetch(url, init),
      auth: {
        accessToken: () => Promise.resolve(linked.credential),
        refresh: () => Promise.resolve(null),
      },
      baseUrl: WEB_URL,
    });
    const evidence = await client.startChallenge();
    expect(evidence.ok).toBe(true);
    if (!evidence.ok) return;
    const game = acceptedGame({ evidence: evidence.value });
    const result = await client.submitGame(game);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.outcome).toBe('accepted');
    expect(result.value.serverScore).toBe(3);

    const readLeaderboard = async (): Promise<{ duration: number; best_score: number }[]> => {
      const res = await fetch(
        `${api}/rest/v1/leaderboard_entries?user_id=eq.${user.id}&select=duration,best_score`,
        { headers: { apikey: sb.ANON_KEY, authorization: `Bearer ${sb.ANON_KEY}` } },
      );
      return (await res.json()) as { duration: number; best_score: number }[];
    };
    expect(await readLeaderboard()).toEqual([{ duration: 60, best_score: 3 }]);

    const concurrent = acceptedGame();
    const [left, right] = await Promise.all([
      client.submitGame(concurrent),
      client.submitGame(concurrent),
    ]);
    expect(left.ok && right.ok).toBe(true);
    if (!left.ok || !right.ok) return;
    expect(left.value.id).toBe(right.value.id);

    const replay = acceptedGame({ evidence: evidence.value });
    const replayed = await client.submitGame(replay);
    expect(replayed.ok).toBe(true);
    const replayRow = await fetch(
      `${api}/rest/v1/games?user_id=eq.${user.id}&client_game_id=eq.${replay.id}&select=challenge_id`,
      {
        headers: {
          apikey: sb.SERVICE_ROLE_KEY,
          authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
        },
      },
    );
    expect(await replayRow.json()).toEqual([{ challenge_id: null }]);

    const oversized = await fetch(`${WEB_URL}/api/games`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${linked.credential}`,
        'content-type': 'application/json',
      },
      body: `{"padding":"${'x'.repeat(2_000_000)}"}`,
    });
    expect(oversized.status).toBe(413);

    const revoked = await client.revokeGame(game.id);
    expect(revoked.ok).toBe(true);
    const restored = await client.restoreGame(game.id);
    expect(restored.ok).toBe(true);
    expect(await client.restoreGame(game.id)).toEqual(restored);
    expect(await client.restoreGame(crypto.randomUUID())).toEqual({
      ok: false,
      error: { kind: 'not-found' },
    });

    expect((await client.revokeSession()).ok).toBe(true);
    expect(await client.listGames()).toEqual({ ok: false, error: { kind: 'auth' } });
    await expect(page).toHaveURL(`${WEB_URL}/me`);

    const deleted = await context.request.delete(`${WEB_URL}/api/account`, {
      data: { confirmation: 'DELETE' },
    });
    expect(deleted.status()).toBe(200);
    const deletedUser = await fetch(`${api}/auth/v1/admin/users/${user.id}`, {
      headers: {
        apikey: sb.SERVICE_ROLE_KEY,
        authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
      },
    });
    expect(deletedUser.status).toBe(404);
    await context.close();
  });
});

function acceptedGame(over: Partial<GameRecord> = {}): GameRecord {
  return {
    id: crypto.randomUUID(),
    startedAtMs: Date.now() - 60_000,
    playedMs: 60_000,
    settings: { ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: 60 },
    claimedScore: 3,
    events: [
      { kind: 'problem', at: 0, text: '10 + 5' },
      { kind: 'input', at: 800, value: '1' },
      { kind: 'input', at: 1600, value: '15' },
      { kind: 'accepted', at: 2000, answer: 15 },
      { kind: 'problem', at: 2000, text: '20 + 4' },
      { kind: 'input', at: 2800, value: '2' },
      { kind: 'input', at: 3600, value: '24' },
      { kind: 'accepted', at: 4000, answer: 24 },
      { kind: 'problem', at: 4000, text: '30 + 3' },
      { kind: 'input', at: 4800, value: '3' },
      { kind: 'input', at: 5600, value: '33' },
      { kind: 'accepted', at: 6000, answer: 33 },
    ],
    ...over,
  };
}
