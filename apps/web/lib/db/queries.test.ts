import { describe, expect, it } from 'vitest';

import { PB_JUMP_MIN_HISTORY } from '@zetalog/shared';
import { createSubmitPort } from '../games/port';
import type { Db } from '../supabase/database';

import {
  getLeaderboard,
  getOwnGames,
  getPersonalBests,
  OWN_HISTORY_LIMIT,
  getProfile,
  getQuarantineQueue,
  getUniversityBySlug,
  getUniversityOptions,
} from './queries';

interface Response {
  readonly data: unknown;
  readonly count?: number;
  readonly error: { readonly message: string } | null;
}
interface Call {
  readonly method: string;
  readonly args: readonly unknown[];
}
interface Builder extends PromiseLike<Response> {
  select(...args: unknown[]): Builder;
  eq(...args: unknown[]): Builder;
  gt(...args: unknown[]): Builder;
  not(...args: unknown[]): Builder;
  order(...args: unknown[]): Builder;
  limit(...args: unknown[]): Builder;
  maybeSingle(): PromiseLike<Response>;
}

function makeBuilder(response: Response, calls: Call[]): Builder {
  const promise = Promise.resolve(response);
  const record =
    (method: string) =>
    (...args: unknown[]): Builder => {
      calls.push({ method, args });
      return builder;
    };
  const builder: Builder = {
    select: record('select'),
    eq: record('eq'),
    gt: record('gt'),
    not: record('not'),
    order: record('order'),
    limit: record('limit'),
    maybeSingle: record('maybeSingle'),
    then: promise.then.bind(promise),
  };
  return builder;
}

function makeClient(responses: Record<string, Response>): { client: Db; calls: Call[] } {
  const calls: Call[] = [];
  const client = {
    from(table: string): Builder {
      calls.push({ method: 'from', args: [table] });
      return makeBuilder(responses[table] ?? { data: [], error: null }, calls);
    },
  };
  // Single localized cast: the stub implements exactly the query surface these
  // read functions use; the real Db type is far larger.
  return { client: client as unknown as Db, calls };
}

const entry = (over: Record<string, unknown>): Record<string, unknown> => ({
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'ada',
  duration: 120,
  best_score: 50,
  games_counted: 3,
  university_name: null,
  university_slug: null,
  leaderboard_badge: null,
  ...over,
});

describe('personal best review', () => {
  it('asks for the highest accepted scores before PostgREST limits the result', async () => {
    const { client, calls } = makeClient({ games: { data: [{ server_score: 98 }], error: null } });
    expect(await createSubmitPort(client).getAcceptedScores('player', 60)).toEqual([98]);
    expect(calls).toContainEqual({ method: 'eq', args: ['rankable_duration', 60] });
    expect(calls).toContainEqual({ method: 'eq', args: ['status', 'accepted'] });
    expect(calls).toContainEqual({ method: 'order', args: ['server_score', { ascending: false }] });
    expect(calls).toContainEqual({ method: 'limit', args: [PB_JUMP_MIN_HISTORY] });
  });
});

describe('getLeaderboard', () => {
  it('filters by duration and orders by best score then name', async () => {
    const { client, calls } = makeClient({
      leaderboard_entries: { data: [entry({ best_score: 90 })], error: null },
    });
    const result = await getLeaderboard(client, { duration: 120 });
    expect(result).toHaveLength(1);
    expect(result[0]?.best_score).toBe(90);
    expect(calls).toContainEqual({ method: 'eq', args: ['duration', 120] });
    expect(calls).toContainEqual({ method: 'order', args: ['best_score', { ascending: false }] });
    expect(calls).toContainEqual({ method: 'limit', args: [500] });
    // No university filter applied for the global board.
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'university_slug')).toBe(false);
  });

  it('adds a university filter when a slug is supplied', async () => {
    const { client, calls } = makeClient({
      leaderboard_entries: { data: [], error: null },
    });
    await getLeaderboard(client, { duration: 60, universitySlug: 'university-of-oxford' });
    expect(calls).toContainEqual({ method: 'eq', args: ['duration', 60] });
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['university_slug', 'university-of-oxford'],
    });
  });

  it('throws with context when PostgREST reports an error', async () => {
    const { client } = makeClient({
      leaderboard_entries: { data: null, error: { message: 'boom' } },
    });
    await expect(getLeaderboard(client, { duration: 30 })).rejects.toThrow(/getLeaderboard: boom/);
  });
});

describe('getUniversityOptions', () => {
  it('continues after a page of duplicate slugs and sorts by name', async () => {
    const oxford = { university_slug: 'oxford', university_name: 'University of Oxford' };
    const leeds = { university_slug: 'leeds', university_name: 'West Leeds' };
    const pages = [Array.from({ length: 1000 }, () => leeds), [oxford]];
    const calls: Call[] = [];
    const client = {
      from: () => makeBuilder({ data: pages.shift() ?? [], error: null }, calls),
    } as unknown as Db;
    expect(await getUniversityOptions(client)).toEqual([
      { slug: 'oxford', name: 'University of Oxford' },
      { slug: 'leeds', name: 'West Leeds' },
    ]);
    expect(calls).toContainEqual({ method: 'gt', args: ['university_slug', 'leeds'] });
  });
});

describe('getUniversityBySlug', () => {
  it('returns null when the slug is unknown', async () => {
    const { client } = makeClient({ universities: { data: null, error: null } });
    expect(await getUniversityBySlug(client, 'nope')).toBeNull();
  });

  it('parses a matching university row', async () => {
    const { client } = makeClient({
      universities: {
        data: {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'University of Oxford',
          slug: 'university-of-oxford',
          domains: ['ox.ac.uk'],
          country: 'GB',
        },
        error: null,
      },
    });
    const uni = await getUniversityBySlug(client, 'university-of-oxford');
    expect(uni?.name).toBe('University of Oxford');
  });
});

describe('getProfile', () => {
  it('returns null when the profile row is absent', async () => {
    const { client } = makeClient({ profiles: { data: null, error: null } });
    expect(await getProfile(client, '11111111-1111-4111-8111-111111111111')).toBeNull();
  });
});

describe('getOwnGames', () => {
  it('scopes to the user and orders by received_at desc', async () => {
    const { client, calls } = makeClient({ games: { data: [], error: null } });
    await getOwnGames(client, '11111111-1111-4111-8111-111111111111');
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['user_id', '11111111-1111-4111-8111-111111111111'],
    });
    expect(calls).toContainEqual({ method: 'order', args: ['received_at', { ascending: false }] });
    expect(calls).toContainEqual({ method: 'limit', args: [1000] });
  });

  it('avoids another query when history fits in one page', async () => {
    const { client, calls } = makeClient({});
    expect(await getPersonalBests(client, 'player', [])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('includes earlier records when the dashboard history is full', async () => {
    const { client, calls } = makeClient({
      games: { data: [{ server_score: 98 }], count: 1357, error: null },
    });
    const recent = Array.from({ length: OWN_HISTORY_LIMIT }, () => ({
      clientGameId: 'id',
      playedAt: '2026-07-20',
      fingerprint: 'fp',
      duration: 120 as const,
      score: 41,
      status: 'accepted' as const,
      reasons: [],
    }));
    expect(await getPersonalBests(client, 'player', recent)).toEqual(
      [120, 60, 30].map((duration) => ({ duration, best: 98, count: 1357 })),
    );
    expect(calls).toContainEqual({ method: 'select', args: ['server_score', { count: 'exact' }] });
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', 'player'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['status', 'accepted'] });
    expect(calls).toContainEqual({ method: 'order', args: ['server_score', { ascending: false }] });
    expect(calls).toContainEqual({ method: 'limit', args: [1] });
  });
});

describe('getQuarantineQueue', () => {
  const game = (over: Record<string, unknown>): Record<string, unknown> => ({
    id: '22222222-2222-4222-8222-222222222222',
    user_id: '11111111-1111-4111-8111-111111111111',
    client_game_id: '33333333-3333-4333-8333-333333333333',
    played_at: '2026-07-20T10:00:00.000Z',
    received_at: '2026-07-20T10:02:00.000Z',
    settings_fingerprint: 'add:2-100x2-100|sub:on|mul:2-12x2-100|div:on|t:120',
    rankable_duration: 120,
    claimed_score: 99,
    server_score: 71,
    status: 'quarantined',
    telemetry: [],
    validation: {
      outcome: 'quarantined',
      serverScore: 71,
      violations: [],
      flags: [],
      historyFlag: 'pb-jump',
    },
    ...over,
  });

  it('flattens the joined display name and only reads quarantined games', async () => {
    const { client, calls } = makeClient({
      games: {
        data: [game({ profile: { display_name: 'ada' } }), game({ profile: null })],
        error: null,
      },
    });
    const queue = await getQuarantineQueue(client);
    expect(queue).toHaveLength(2);
    expect(queue[0]?.display_name).toBe('ada');
    expect(queue[1]?.display_name).toBeNull();
    expect(queue[0]).not.toHaveProperty('profile');
    expect(calls).toContainEqual({ method: 'eq', args: ['status', 'quarantined'] });
    expect(calls).toContainEqual({ method: 'order', args: ['received_at', { ascending: true }] });
    expect(calls).toContainEqual({ method: 'limit', args: [100] });
  });
});
