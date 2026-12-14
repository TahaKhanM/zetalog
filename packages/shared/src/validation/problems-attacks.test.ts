import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GameEvent, GameRecord, ZetamacSettings } from '../schemas';
import { ZETAMAC_DEFAULT_SETTINGS } from '../zetamac';
import { judge } from './verdict';
import {
  mulberry32,
  simulateGame,
  recordFromTexts,
  easyOperandTexts,
} from './zetamac-generator.testkit';

const noHistory = { acceptedScores: [] as number[] };

describe('inconsistent problem streams', () => {
  it('flags a game of identical additions', () => {
    const record = recordFromTexts(Array.from({ length: 40 }, () => '2 + 2'));
    const verdict = judge(record, noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toEqual(
      expect.arrayContaining(['operation-mix', 'low-entropy']),
    );
  });

  it('"2 + 2" nineteen times — a plausible 30-second game — is quarantined', () => {
    const record = recordFromTexts(Array.from({ length: 19 }, () => '2 + 2'));
    const verdict = judge(record, noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('low-entropy');
  });

  it('flags biased operands despite a balanced operation mix', () => {
    const record = recordFromTexts(easyOperandTexts());
    const verdict = judge(record, noHistory);
    expect(verdict.serverScore).toBe(60);
    expect(verdict.problemViolations).toEqual([]);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('operand-marginal');
  });

  it('flags a repeated set of small products', () => {
    // "all 2×2..3×3, default settings claimed": in range, so caught
    // statistically (heavy repetition + only mul appears), never accepted.
    const cycle = ['2 × 2', '2 × 3', '3 × 2', '3 × 3'];
    const record = recordFromTexts(Array.from({ length: 40 }, (_u, i) => cycle[i % 4] ?? ''));
    const verdict = judge(record, noHistory);
    expect(verdict.outcome).not.toBe('accepted');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('low-entropy');
  });

  it.each(['50 × 50', '2 ÷ 2', '3 – 2'])('rejects %s under the default settings', (text) => {
    const verdict = judge(recordFromTexts([text]), noHistory);
    expect(verdict.outcome).toBe('rejected');
    expect(verdict.problemViolations.map((v) => v.rule)).toContain('range-nonconforming');
  });

  it('problem-switch: rewriting unsolved problems is flagged for review', () => {
    const events: GameEvent[] = [];
    let at = 0;
    for (let i = 0; i < 20; i += 1) {
      events.push({ kind: 'problem', at, text: '34 + 66' });
      at += 200;
      events.push({ kind: 'problem', at, text: '2 + 2' }); // rewritten before solving
      at += 800;
      events.push({ kind: 'input', at, value: '4' });
      at += 100;
      events.push({ kind: 'accepted', at, answer: 4 });
      at += 500;
    }
    const record: GameRecord = {
      id: '5f0f1f7a-3c1e-4b2f-9d4a-8a4a0f9b2c3d',
      startedAtMs: 1_750_000_000_000,
      playedMs: 120_000,
      settings: ZETAMAC_DEFAULT_SETTINGS,
      events,
      claimedScore: 20,
    };
    const verdict = judge(record, noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('problem-switch');
  });
});

describe('simulated games', () => {
  const configs: { name: string; settings: ZetamacSettings; count: number }[] = [
    {
      name: 'default 30s',
      settings: { ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: 30 },
      count: 22,
    },
    {
      name: 'default 60s',
      settings: { ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: 60 },
      count: 34,
    },
    { name: 'default 120s', settings: ZETAMAC_DEFAULT_SETTINGS, count: 55 },
    {
      name: 'mul-only 60s',
      settings: {
        ...ZETAMAC_DEFAULT_SETTINGS,
        addEnabled: false,
        subEnabled: false,
        divEnabled: false,
        durationSeconds: 60,
      },
      count: 34,
    },
    {
      name: 'add-only narrow 30s',
      settings: {
        ...ZETAMAC_DEFAULT_SETTINGS,
        subEnabled: false,
        mulEnabled: false,
        divEnabled: false,
        addLeft: { min: 2, max: 20 },
        addRight: { min: 2, max: 20 },
        durationSeconds: 30,
      },
      count: 22,
    },
  ];

  for (const { name, settings, count } of configs) {
    it(`accepts a legitimate ${name} game`, () => {
      const duration = settings.durationSeconds as 30 | 60 | 120;
      const record = simulateGame(settings, mulberry32(0xc0ffee + count), {
        count,
        durationSeconds: duration,
      });
      const verdict = judge(record, noHistory);
      expect(verdict.outcome).toBe('accepted');
      expect(verdict.serverScore).toBe(count);
    });
  }
});

describe('property: legitimate simulated games are never rejected', () => {
  const durations = [30, 60, 120] as const;

  it(
    'replays 10,000 simulated games without losing a point or rejecting one',
    { timeout: 30_000 },
    () => {
      let statisticallyFlagged = 0;

      fc.assert(
        fc.property(fc.integer({ min: 0, max: 2_000_000_000 }), (seed) => {
          const rng = mulberry32(seed);
          const duration = durations[seed % 3] ?? 120;
          // A spread of realistic configurations, all producing in-range streams.
          const variant = seed % 4;
          const base = { ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: duration };
          const settings: ZetamacSettings =
            variant === 0
              ? base
              : variant === 1
                ? { ...base, addEnabled: false, subEnabled: false, divEnabled: false }
                : variant === 2
                  ? { ...base, mulEnabled: false, divEnabled: false }
                  : {
                      ...base,
                      mulLeft: { min: 2, max: 12 },
                      mulRight: { min: 2, max: 12 },
                      addEnabled: false,
                      subEnabled: false,
                    };
          // A human problem count for the duration, so the synthetic timeline fits
          // the window (an overrun would trip consistency, not the new rules).
          const count = 12 + (seed % Math.max(1, Math.floor(duration / 2.2)));
          const record = simulateGame(settings, rng, {
            count,
            durationSeconds: duration,
          });

          const verdict = judge(record, noHistory);
          if (verdict.problemFlags.length > 0) statisticallyFlagged += 1;
          return verdict.outcome !== 'rejected' && verdict.serverScore === count;
        }),
        { numRuns: 10_000, seed: 20260721 },
      );

      // This bound only describes the fixed sample above.
      expect(statisticallyFlagged).toBeLessThan(10);
    },
  );
});
