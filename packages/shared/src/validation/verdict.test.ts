import { describe, expect, it } from 'vitest';

import type { GameEvent } from '../schemas';
import { judge } from './verdict';
import { recordFromTexts } from './zetamac-generator.testkit';

const cleanRecord = () => recordFromTexts(['3 + 4']);

const noHistory = { acceptedScores: [] as number[] };

describe('judge', () => {
  it('accepts a clean record and reports the recomputed score', () => {
    const verdict = judge(cleanRecord(), noHistory);
    expect(verdict.outcome).toBe('accepted');
    expect(verdict.serverScore).toBe(1);
    expect(verdict.violations).toEqual([]);
    expect(verdict.flags).toEqual([]);
    expect(verdict.historyFlag).toBeNull();
    expect(verdict.problemViolations).toEqual([]);
    expect(verdict.problemFlags).toEqual([]);
  });

  it('rejects a stream with an out-of-range problem (impossible under the generator)', () => {
    // Default settings claimed, but "50 × 50" is impossible: mul_left caps at 12.
    const record = recordFromTexts(['3 + 4', '50 × 50']);
    const verdict = judge(record, noHistory);
    expect(verdict.outcome).toBe('rejected');
    expect(verdict.problemViolations.map((v) => v.rule)).toContain('range-nonconforming');
  });

  it('quarantines a statistically implausible operation mix without rejecting', () => {
    // 30 distinct additions with all four ops enabled ⇒ operation-mix flag.
    const texts = Array.from({ length: 30 }, (_unused, i) => `${String(2 + i)} + 3`);
    const verdict = judge(recordFromTexts(texts), noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('operation-mix');
  });

  it('quarantines "2 + 2 forever" via the entropy rule', () => {
    const verdict = judge(recordFromTexts(Array.from({ length: 30 }, () => '2 + 2')), noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.problemFlags.map((f) => f.rule)).toContain('low-entropy');
  });

  it('rejects a record with non-monotonic timestamps', () => {
    const record = cleanRecord();
    const events: GameEvent[] = [
      { kind: 'problem', at: 1000, text: '3 + 4' },
      { kind: 'input', at: 100, value: '7' },
      { kind: 'accepted', at: 1500, answer: 7 },
    ];
    const verdict = judge({ ...record, events }, noHistory);
    expect(verdict.outcome).toBe('rejected');
  });

  it('quarantines superhuman solve times instead of rejecting', () => {
    const record = cleanRecord();
    const events: GameEvent[] = [
      { kind: 'problem', at: 0, text: '3 + 4' },
      { kind: 'input', at: 50, value: '7' },
      { kind: 'accepted', at: 60, answer: 7 },
    ];
    const verdict = judge({ ...record, events }, noHistory);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.flags.map((f) => f.rule)).toContain('answer-floor');
  });

  it('quarantines an implausible PB jump', () => {
    const history = { acceptedScores: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] };
    const record = recordFromTexts(Array.from({ length: 20 }, (_, i) => `${String(i + 2)} + 3`));
    const verdict = judge(record, history);
    expect(verdict.outcome).toBe('quarantined');
    expect(verdict.historyFlag).toBe('pb-jump');
  });

  it('uses the recomputed score even when the claim disagrees, without rejecting', () => {
    const record = { ...cleanRecord(), claimedScore: 50 };
    const verdict = judge(record, noHistory);
    expect(verdict.serverScore).toBe(1);
    expect(verdict.outcome).toBe('accepted');
    expect(verdict.violations.map((v) => v.rule)).toContain('claimed-score-mismatch');
  });

  it('quarantines an orphan acceptance even when every scored problem is plausible', () => {
    const record = cleanRecord();
    const verdict = judge(
      { ...record, events: [...record.events, { kind: 'accepted', at: 1500, answer: 7 }] },
      noHistory,
    );
    expect(verdict.serverScore).toBe(1);
    expect(verdict.violations.map((violation) => violation.rule)).toContain('event-anomalies');
    expect(verdict.outcome).toBe('quarantined');
  });

  it('quarantines a mismatched acceptance instead of ranking the remaining valid score', () => {
    const verdict = judge(
      {
        ...cleanRecord(),
        events: [
          ...cleanRecord().events,
          { kind: 'problem', at: 2000, text: '8 - 3' },
          { kind: 'input', at: 2900, value: '4' },
          { kind: 'accepted', at: 3000, answer: 5 },
        ],
      },
      noHistory,
    );
    expect(verdict.serverScore).toBe(1);
    expect(verdict.outcome).toBe('quarantined');
  });
});
