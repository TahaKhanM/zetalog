import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { LeaderboardView } from '@/app/_components/LeaderboardView';
import { parseDuration } from '@/lib/leaderboard';
import {
  getCachedLeaderboard,
  getCachedUniversityBySlug,
  getCachedUniversityOptions,
} from '@/lib/public-board';

export const revalidate = 30;

type SearchParams = Record<string, string | string[] | undefined>;
interface Params {
  slug: string;
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const university = await getCachedUniversityBySlug(slug);
  return university
    ? { title: university.name, alternates: { canonical: `/uni/${university.slug}` } }
    : { title: 'University leaderboard' };
}

export default async function UniversityPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<SearchParams>;
}): Promise<React.JSX.Element> {
  const { slug } = await params;
  const duration = parseDuration((await searchParams).d);

  const university = await getCachedUniversityBySlug(slug);
  if (university === null) notFound();

  const [entries, uniOptions] = await Promise.all([
    getCachedLeaderboard(duration, slug),
    getCachedUniversityOptions(),
  ]);

  return (
    <LeaderboardView
      title={university.name}
      entries={entries}
      duration={duration}
      uniOptions={uniOptions}
      currentSlug={slug}
    />
  );
}
