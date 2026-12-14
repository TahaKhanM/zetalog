import { expect, it } from 'vitest';
import { parseDuration } from './leaderboard';

it('uses the first duration query parameter and falls back to the two-minute board', () => {
  expect(parseDuration(['60', '30'])).toBe(60);
  expect(parseDuration('30')).toBe(30);
  expect(parseDuration('90')).toBe(120);
  expect(parseDuration(undefined)).toBe(120);
});
