import type { Metadata } from 'next';

import { parseDuration } from '@/lib/leaderboard';
import { getCachedLeaderboard, getCachedUniversityOptions } from '@/lib/public-board';

import { LeaderboardView } from './_components/LeaderboardView';

// The board queries share a 30-second cache. Viewer data stays on the client.
export const revalidate = 30;
export const metadata: Metadata = { alternates: { canonical: '/' } };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<React.JSX.Element> {
  const duration = parseDuration((await searchParams).d);
  const [entries, uniOptions] = await Promise.all([
    getCachedLeaderboard(duration, null),
    getCachedUniversityOptions(),
  ]);

  return (
    <LeaderboardView
      title="Global leaderboard"
      entries={entries}
      duration={duration}
      uniOptions={uniOptions}
      currentSlug={null}
    />
  );
}
