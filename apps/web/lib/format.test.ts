import { ZETAMAC_DEFAULT_SETTINGS as defaults, fingerprint } from '@zetalog/shared';
import { expect, it } from 'vitest';

import { configLabel, formatRelativeTime, formatSolveMs, parseDurationSeconds } from './format';

it('uses a UTC date after a week and tolerates clock skew', () => {
  const now = Date.parse('2026-07-20T00:00:00Z');
  const ago = (minutes: number) =>
    formatRelativeTime(new Date(now - minutes * 60_000).toISOString(), now);
  expect(ago(-1)).toBe('just now');
  expect(ago(1)).toBe('1 minute ago');
  expect(ago(120)).toBe('2 hours ago');
  expect(ago(6 * 1440)).toBe('6 days ago');
  expect(ago(7 * 1440)).toBe('13 Jul 2026');
  expect(formatRelativeTime('invalid', now)).toBe('—');
});

it('rounds solve times to tenths below ten seconds, then whole seconds', () => {
  expect([900, 2450, 9950, 10_000, 12_800].map(formatSolveMs)).toEqual([
    '0.9s',
    '2.5s',
    '10s',
    '10s',
    '13s',
  ]);
});

it('distinguishes duration changes from custom operands and operations', () => {
  expect(configLabel(fingerprint({ ...defaults, durationSeconds: 30 }))).toBe('Default · 30s');
  expect(configLabel(fingerprint({ ...defaults, addLeft: { min: 1, max: 9 } }))).toBe(
    '+ − × ÷ · 120s',
  );
  expect(
    configLabel(
      fingerprint({
        ...defaults,
        subEnabled: false,
        mulEnabled: false,
        divEnabled: false,
        durationSeconds: 45,
      }),
    ),
  ).toBe('+ · 45s');
  expect(parseDurationSeconds('add:off|sub:off')).toBeNull();
  expect(parseDurationSeconds('t:')).toBeNull();
});
