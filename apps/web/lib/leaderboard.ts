import { RANKABLE_DURATIONS, type RankableDuration } from '@zetalog/shared';

/** The default leaderboard duration when `?d=` is missing or invalid. */
export const DEFAULT_DURATION: RankableDuration = 120;

export function parseDuration(value: string | string[] | undefined): RankableDuration {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  return RANKABLE_DURATIONS.find((duration) => duration === parsed) ?? DEFAULT_DURATION;
}
