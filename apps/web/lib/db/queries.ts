import { RANKABLE_DURATIONS, type RankableDuration } from '@zetalog/shared';
import { z } from 'zod';

import {
  backfillGameRowSchema,
  gameRowSchema,
  leaderboardEntrySchema,
  profileRowSchema,
  universityRowSchema,
  type AdminGameRow,
  type GameRow,
  type GameStatus,
  type LeaderboardEntry,
  type ProfileRow,
  type UniversityRow,
} from './rows';
import { personalBests, type MeGame, type PersonalBest } from '../me';
import type { Db } from '../supabase/database';

/** The minimal PostgREST response shape both helpers rely on. */
interface Response {
  readonly data: unknown;
  readonly error: { readonly message: string } | null;
}

async function fetchList<T>(
  query: PromiseLike<Response>,
  schema: z.ZodType<T>,
  context: string,
): Promise<T[]> {
  const { data, error } = await query;
  if (error !== null) throw new Error(`${context}: ${error.message}`);
  return z.array(schema).parse(data ?? []);
}

async function fetchMaybe<T>(
  query: PromiseLike<Response>,
  schema: z.ZodType<T>,
  context: string,
): Promise<T | null> {
  const { data, error } = await query;
  if (error !== null) throw new Error(`${context}: ${error.message}`);
  return data === null || data === undefined ? null : schema.parse(data);
}

/** Options for a leaderboard read: a required duration and an optional university scope. */
export interface LeaderboardQuery {
  readonly duration: RankableDuration;
  readonly universitySlug?: string;
}

export const PUBLIC_BOARD_LIMIT = 500;
export const OWN_HISTORY_LIMIT = 1000;
export const ADMIN_QUEUE_LIMIT = 100;

export function getLeaderboard(client: Db, query: LeaderboardQuery): Promise<LeaderboardEntry[]> {
  let builder = client.from('leaderboard_entries').select('*').eq('duration', query.duration);
  if (query.universitySlug !== undefined) {
    builder = builder.eq('university_slug', query.universitySlug);
  }
  return fetchList(
    builder
      .order('best_score', { ascending: false })
      .order('display_name', { ascending: true })
      .limit(PUBLIC_BOARD_LIMIT),
    leaderboardEntrySchema,
    'getLeaderboard',
  );
}

const universityOptionSchema = z.object({
  university_slug: z.string(),
  university_name: z.string(),
});

/** A selectable university on the leaderboard filter: those with ranked entries. */
export interface UniversityOption {
  readonly slug: string;
  readonly name: string;
}

// PostgREST caps each response. Skip the rest of a repeated slug across page boundaries.
export async function getUniversityOptions(client: Db): Promise<UniversityOption[]> {
  const pageSize = 1000;
  const bySlug = new Map<string, UniversityOption>();
  let after: string | undefined;
  for (;;) {
    const query = client
      .from('leaderboard_entries')
      .select('university_slug, university_name')
      .not('university_slug', 'is', null)
      .order('university_slug')
      .limit(pageSize);
    const rows = await fetchList(
      after === undefined ? query : query.gt('university_slug', after),
      universityOptionSchema,
      'getUniversityOptions',
    );
    for (const row of rows) {
      bySlug.set(row.university_slug, { slug: row.university_slug, name: row.university_name });
    }
    if (rows.length < pageSize) break;
    after = rows.at(-1)?.university_slug;
  }
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A university by its slug, or null if the slug is unknown (drives the `/uni/[slug]` 404). */
export function getUniversityBySlug(client: Db, slug: string): Promise<UniversityRow | null> {
  return fetchMaybe(
    client.from('universities').select('*').eq('slug', slug).maybeSingle(),
    universityRowSchema,
    'getUniversityBySlug',
  );
}

/** A university by id — used to label the badge card on `/me`. */
export function getUniversityById(client: Db, id: string): Promise<UniversityRow | null> {
  return fetchMaybe(
    client.from('universities').select('*').eq('id', id).maybeSingle(),
    universityRowSchema,
    'getUniversityById',
  );
}

/** A user's own profile, or null if the row does not exist yet. */
export function getProfile(client: Db, userId: string): Promise<ProfileRow | null> {
  return fetchMaybe(
    client.from('profiles').select('*').eq('id', userId).maybeSingle(),
    profileRowSchema,
    'getProfile',
  );
}

export function getOwnGames(client: Db, userId: string): Promise<GameRow[]> {
  return fetchList(
    client
      .from('games')
      .select('*')
      .eq('user_id', userId)
      .order('received_at', { ascending: false })
      .limit(OWN_HISTORY_LIMIT),
    gameRowSchema,
    'getOwnGames',
  );
}

// A capped history cannot tell us a lifetime best. Fetch just the maximum
// and an exact count for each duration when the dashboard fills its window.
export async function getPersonalBests(
  client: Db,
  userId: string,
  games: readonly MeGame[],
): Promise<PersonalBest[]> {
  if (games.length < OWN_HISTORY_LIMIT) return personalBests(games);
  const results = await Promise.all(
    RANKABLE_DURATIONS.toReversed().map(async (duration) => {
      const { data, error, count } = await client
        .from('games')
        .select('server_score', { count: 'exact' })
        .eq('user_id', userId)
        .eq('rankable_duration', duration)
        .eq('status', 'accepted')
        .order('server_score', { ascending: false })
        .limit(1);
      if (error !== null) throw new Error(`getPersonalBests: ${error.message}`);
      if (!data.length) return null;
      const best = z.number().int().nonnegative().parse(data[0]?.server_score);
      return { duration, best, count: z.number().int().positive().parse(count) };
    }),
  );
  return results.filter((best) => best !== null);
}

/** A game as the extension backfills it (camelCase, no telemetry/validation). */
export interface BackfillGame {
  readonly clientGameId: string;
  readonly playedAt: string;
  readonly settingsFingerprint: string;
  readonly rankableDuration: RankableDuration | null;
  readonly claimedScore: number;
  readonly serverScore: number;
  readonly status: GameStatus;
}

// The extension reconstructs settings from the fingerprint, so omit the telemetry.
export async function getRecentGamesForUser(
  client: Db,
  userId: string,
  limit: number,
): Promise<BackfillGame[]> {
  const rows = await fetchList(
    client
      .from('games')
      .select(
        'client_game_id, played_at, settings_fingerprint, rankable_duration, claimed_score, server_score, status',
      )
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(limit),
    backfillGameRowSchema,
    'getRecentGamesForUser',
  );
  return rows.map((row) => ({
    clientGameId: row.client_game_id,
    playedAt: row.played_at,
    settingsFingerprint: row.settings_fingerprint,
    rankableDuration: row.rankable_duration,
    claimedScore: row.claimed_score,
    serverScore: row.server_score,
    status: row.status,
  }));
}

const aliasEmailSchema = z.object({ email: z.string() });

// Only the service role can read verified aliases.
export async function getVerifiedAliasEmail(service: Db, userId: string): Promise<string | null> {
  const row = await fetchMaybe(
    service
      .from('uni_verifications')
      .select('email')
      .eq('user_id', userId)
      .not('verified_at', 'is', null)
      .order('verified_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    aliasEmailSchema,
    'getVerifiedAliasEmail',
  );
  return row?.email ?? null;
}

const quarantineJoinSchema = gameRowSchema.extend({
  profile: z.object({ display_name: z.string().nullable() }).nullable(),
});

// Use the service role to include quarantined games across all users.
export async function getQuarantineQueue(service: Db): Promise<AdminGameRow[]> {
  const rows = await fetchList(
    service
      .from('games')
      .select('*, profile:profiles(display_name)')
      .eq('status', 'quarantined')
      .order('received_at', { ascending: true })
      .limit(ADMIN_QUEUE_LIMIT),
    quarantineJoinSchema,
    'getQuarantineQueue',
  );
  return rows.map(({ profile, ...game }) => ({
    ...game,
    display_name: profile?.display_name ?? null,
  }));
}
