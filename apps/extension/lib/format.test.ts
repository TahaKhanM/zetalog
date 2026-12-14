import { expect, it } from 'vitest';
import { relativeTime } from './format.js';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const week = 7 * day;

it.each([
  [-hour, 'just now'],
  [0, 'just now'],
  [minute - 1, 'just now'],
  [minute, '1m ago'],
  [hour - 1, '59m ago'],
  [hour, '1h ago'],
  [day - 1, '23h ago'],
  [day, '1d ago'],
  [week - 1, '6d ago'],
  [week, '1w ago'],
  [3 * week, '3w ago'],
] as const)('formats an elapsed time of %i ms as "%s"', (age, label) => {
  const now = 1_700_000_000_000;
  expect(relativeTime(now - age, now)).toBe(label);
});
