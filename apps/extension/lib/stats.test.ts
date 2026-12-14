import { ZETAMAC_DEFAULT_SETTINGS as defaults, type GameEvent } from '@zetalog/shared';
import { expect, it } from 'vitest';

import { game } from '../test/fixtures.js';
import {
  FOCUS_MIN_SOLVED,
  FOCUS_WINDOW,
  fingerprintLabel,
  focusArea,
  graphMode,
  isNewPersonalBest,
  latestGame,
  mostPlayedFingerprint,
  personalBests,
  recentGames,
  trendSeries,
} from './stats.js';

it('compares verified scores within each ranked duration, even when games arrive out of order', () => {
  const latest = game({ savedAtMs: 3, score: 50, verifiedScore: 52 });
  const games = [
    game({ savedAtMs: 1, score: 70, rankableDuration: 60 }),
    latest,
    game({ savedAtMs: 2, score: 51 }),
  ];
  expect(latestGame(games)).toBe(latest);
  expect(personalBests(games)).toEqual({ 30: null, 60: 70, 120: 52 });
  expect(isNewPersonalBest(games)).toBe(true);
  expect(isNewPersonalBest([...games, game({ savedAtMs: 4, score: 52 })])).toBe(false);
});

it('shows a custom game as the latest without awarding a ranked best', () => {
  const custom = game({ rankableDuration: null });
  expect(latestGame([custom])).toBe(custom);
  expect(personalBests([custom])[120]).toBeNull();
  expect(isNewPersonalBest([custom])).toBe(false);
  expect(isNewPersonalBest([])).toBe(false);
});

it('keeps excluded games in recent history but out of rankings and trends', () => {
  const excluded = [
    game({ status: 'quarantined', savedAtMs: 1 }),
    game({ status: 'removed', savedAtMs: 2 }),
    game({ status: 'capture_failed', savedAtMs: 3 }),
    game({ sync: { state: 'uploaded', outcome: 'quarantined' }, savedAtMs: 4 }),
    game({ sync: { state: 'uploaded', outcome: 'rejected' }, savedAtMs: 5 }),
    game({ sync: { state: 'uploaded', outcome: 'user_removed' }, savedAtMs: 6 }),
  ];
  expect(recentGames(excluded, 2).map((g) => g.savedAtMs)).toEqual([6, 5]);
  expect(latestGame(excluded)).toBeNull();
  expect(personalBests(excluded)).toEqual({ 30: null, 60: null, 120: null });
  expect(mostPlayedFingerprint(excluded)).toBeNull();
  expect(trendSeries(excluded, game().fingerprint, 'all')).toEqual([]);
});

it('handles a history larger than the argument limit of Math.max', () => {
  const prior = game({ score: 60, savedAtMs: 1 });
  const games = new Array<typeof prior>(200_000).fill(prior);
  games.push(game({ score: 61, savedAtMs: 2 }));
  expect(personalBests(games)[120]).toBe(61);
  expect(isNewPersonalBest(games)).toBe(true);
});

it('windows each configuration by play time, even for a late upload', () => {
  const games = Array.from({ length: 11 }, (_, i) => {
    const entry = game({ fingerprint: 'A', savedAtMs: i === 0 ? 12 : i, verifiedScore: i + 5 });
    return { ...entry, record: { ...entry.record, startedAtMs: i } };
  });
  games.push(game({ fingerprint: 'B' }));
  const all = trendSeries(games, 'A', 'all');
  expect(all).toHaveLength(11);
  expect(all[0]).toEqual({ score: 5, at: 0 });
  expect(trendSeries(games, 'A', 10)).toEqual(all.slice(1));
});

it('uses recency to break a tie between equally common settings', () => {
  const a = game({ fingerprint: 'A', savedAtMs: 1 });
  const b = game({ fingerprint: 'B', savedAtMs: 2 });
  expect(mostPlayedFingerprint([a, b])).toBe('B');
  expect(mostPlayedFingerprint([a, b, game({ fingerprint: 'A', savedAtMs: 0 })])).toBe('A');
});

it('switches from list to sparkline at five games and to chart at twenty', () => {
  expect([4, 5, 19, 20].map(graphMode)).toEqual(['list', 'sparkline', 'sparkline', 'chart']);
});

it('recognises default settings independently of duration', () => {
  expect(fingerprintLabel({ ...defaults, durationSeconds: 60 })).toBe('Default · 60s');
  expect(fingerprintLabel({ ...defaults, addEnabled: false })).toBe('Custom · 120s');
});

function practice(text: string, answer: number, ms: number, count = FOCUS_MIN_SOLVED) {
  const events: GameEvent[] = [];
  for (let i = 0; i < count; i++) {
    const at = i * (ms + 200);
    events.push({ kind: 'problem', at, text });
    events.push({ kind: 'input', at: at + Math.max(0, ms - 20), value: String(answer) });
    events.push({ kind: 'accepted', at: at + ms, answer });
  }
  const entry = game({ score: count });
  return { ...entry, record: { ...entry.record, events } };
}

it('compares the slowest and fastest well-sampled skills', () => {
  const add = practice('2 + 3', 5, 1000);
  const divide = practice('63 ÷ 9', 7, 2000);
  const multiply = practice('3 × 5', 15, 3000);
  expect(focusArea([add, divide, multiply])).toEqual({
    label: '× by 2–6',
    medianSolveMs: 3000,
    ratio: 3,
  });
  expect(focusArea([add, practice('63 ÷ 9', 7, 3000, FOCUS_MIN_SOLVED - 1)])).toBeNull();
  expect(focusArea([practice('2 + 3', 5, 0), divide])?.ratio).toBe(1);
});

it('skips quarantined games and drops older skills outside the practice window', () => {
  const divide = practice('63 ÷ 9', 7, 3000);
  const recent = Array.from({ length: FOCUS_WINDOW }, () => practice('2 + 3', 5, 1000));
  expect(focusArea([{ ...divide, status: 'quarantined' }, ...recent])).toBeNull();
  expect(focusArea([{ ...divide, savedAtMs: 0 }, ...recent])).toBeNull();
});
