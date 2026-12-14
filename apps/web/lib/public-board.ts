import type { RankableDuration } from '@zetalog/shared';
import { unstable_cache } from 'next/cache';

import {
  getLeaderboard,
  getUniversityBySlug,
  getUniversityOptions,
  type UniversityOption,
} from './db/queries';
import type { LeaderboardEntry, UniversityRow } from './db/rows';
import { createPublicClient } from './supabase/public';

// Use a cookieless client so cached boards never depend on the viewer.

const REVALIDATE_SECONDS = 30;

/** Best-per-user leaderboard for a duration, optionally scoped to a university. */
export const getCachedLeaderboard = unstable_cache(
  (duration: RankableDuration, universitySlug: string | null): Promise<LeaderboardEntry[]> =>
    getLeaderboard(
      createPublicClient(),
      universitySlug === null ? { duration } : { duration, universitySlug },
    ),
  ['public-leaderboard'],
  { revalidate: REVALIDATE_SECONDS, tags: ['leaderboard'] },
);

/** The universities that currently have ranked entries (the filter select). */
export const getCachedUniversityOptions = unstable_cache(
  (): Promise<UniversityOption[]> => getUniversityOptions(createPublicClient()),
  ['public-university-options'],
  { revalidate: REVALIDATE_SECONDS, tags: ['leaderboard'] },
);

/** A university by slug (drives the `/uni/[slug]` 404 + its title). */
export const getCachedUniversityBySlug = unstable_cache(
  (slug: string): Promise<UniversityRow | null> => getUniversityBySlug(createPublicClient(), slug),
  ['public-university-by-slug'],
  { revalidate: REVALIDATE_SECONDS, tags: ['leaderboard'] },
);
