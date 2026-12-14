import {
  ZETAMAC_DEFAULT_SETTINGS,
  fingerprint,
  skillBuckets,
  solvedProblems,
  type RankableDuration,
  type ZetamacSettings,
} from '@zetalog/shared';

import type { StoredGame, TrendRange } from './store.js';

export type PersonalBests = Record<RankableDuration, number | null>;

export interface TrendPoint {
  readonly score: number;
  readonly at: number;
}

export type GraphMode = 'list' | 'sparkline' | 'chart';

export const isKept = (game: StoredGame): boolean =>
  game.status === 'kept' &&
  game.sync?.outcome !== 'quarantined' &&
  game.sync?.outcome !== 'rejected' &&
  game.sync?.outcome !== 'user_removed';

export function personalBests(games: readonly StoredGame[]): PersonalBests {
  const bests: PersonalBests = { 30: null, 60: null, 120: null };
  for (const game of games) {
    const duration = game.rankableDuration;
    if (duration === null || !isKept(game)) continue;
    const best = bests[duration];
    if (best === null || game.verifiedScore > best) bests[duration] = game.verifiedScore;
  }
  return bests;
}

export function latestGame(games: readonly StoredGame[]): StoredGame | null {
  let latest: StoredGame | null = null;
  for (const game of games) {
    if (isKept(game) && (latest === null || game.savedAtMs > latest.savedAtMs)) latest = game;
  }
  return latest;
}

// The first ranked game sets a best. A tie leaves it unchanged.
export function isNewPersonalBest(games: readonly StoredGame[]): boolean {
  const latest = latestGame(games);
  if (latest?.rankableDuration == null) return false;
  return !games.some(
    (game) =>
      game !== latest &&
      game.rankableDuration === latest.rankableDuration &&
      game.verifiedScore >= latest.verifiedScore &&
      isKept(game),
  );
}

export function trendSeries(
  games: readonly StoredGame[],
  fingerprintKey: string,
  range: TrendRange,
): TrendPoint[] {
  const ordered = games
    .filter((game) => isKept(game) && game.fingerprint === fingerprintKey)
    .sort((a, b) => a.record.startedAtMs - b.record.startedAtMs);
  const windowed = range === 'all' ? ordered : ordered.slice(-range);
  return windowed.map((game) => ({ score: game.verifiedScore, at: game.record.startedAtMs }));
}

export function graphMode(count: number): GraphMode {
  if (count < 5) return 'list';
  if (count < 20) return 'sparkline';
  return 'chart';
}

export function mostPlayedFingerprint(games: readonly StoredGame[]): string | null {
  const stats = new Map<string, { count: number; latest: number }>();
  for (const game of games) {
    if (!isKept(game)) continue;
    const current = stats.get(game.fingerprint) ?? { count: 0, latest: 0 };
    stats.set(game.fingerprint, {
      count: current.count + 1,
      latest: Math.max(current.latest, game.savedAtMs),
    });
  }
  let best: { fingerprint: string; count: number; latest: number } | null = null;
  for (const [fp, { count, latest }] of stats) {
    if (best === null || count > best.count || (count === best.count && latest > best.latest)) {
      best = { fingerprint: fp, count, latest };
    }
  }
  return best === null ? null : best.fingerprint;
}

export function fingerprintLabel(settings: ZetamacSettings): string {
  const atDefaultDuration = {
    ...settings,
    durationSeconds: ZETAMAC_DEFAULT_SETTINGS.durationSeconds,
  };
  const isDefault = fingerprint(atDefaultDuration) === fingerprint(ZETAMAC_DEFAULT_SETTINGS);
  return `${isDefault ? 'Default' : 'Custom'} · ${String(settings.durationSeconds)}s`;
}

export function recentGames(games: readonly StoredGame[], limit: number): StoredGame[] {
  return [...games].sort((a, b) => b.savedAtMs - a.savedAtMs).slice(0, limit);
}

export const FOCUS_MIN_SOLVED = 8;

export const FOCUS_WINDOW = 20;

export interface FocusArea {
  readonly label: string;
  readonly medianSolveMs: number;
  /** Median solve time relative to the fastest well-sampled skill. */
  readonly ratio: number;
}

export function focusArea(games: readonly StoredGame[]): FocusArea | null {
  const recent = games
    .filter(isKept)
    .sort((a, b) => b.savedAtMs - a.savedAtMs)
    .slice(0, FOCUS_WINDOW);
  const solved = recent.flatMap((game) => solvedProblems(game.record.events));
  const buckets = skillBuckets(solved);
  const sampled = buckets.filter((bucket) => bucket.solved >= FOCUS_MIN_SOLVED);
  if (sampled.length < 2) return null;
  const weakest = sampled.reduce((worst, bucket) =>
    bucket.medianSolveMs > worst.medianSolveMs ? bucket : worst,
  );
  const fastest = sampled.reduce(
    (best, bucket) => Math.min(best, bucket.medianSolveMs),
    Number.POSITIVE_INFINITY,
  );
  return {
    label: weakest.label,
    medianSolveMs: weakest.medianSolveMs,
    ratio: fastest > 0 ? weakest.medianSolveMs / fastest : 1,
  };
}
