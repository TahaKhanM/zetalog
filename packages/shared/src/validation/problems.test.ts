import { describe, expect, it } from 'vitest';

import type { GameEvent, GameRecord, ZetamacSettings } from '../schemas';
import { recomputeScore, type RecomputedScore } from '../score';
import { ZETAMAC_DEFAULT_SETTINGS } from '../zetamac';
import {
  checkProblems,
  producibleUnderSettings,
  ENTROPY_MIN_PROBLEMS,
  MARGINAL_MIN_PROBLEMS,
  MIX_MIN_PROBLEMS,
  type ProblemConformity,
} from './problems';
import {
  mulberry32,
  simulateGame,
  recordFromTexts,
  easyOperandTexts,
} from './zetamac-generator.testkit';

function gameFrom(
  texts: readonly string[],
  settings: ZetamacSettings = ZETAMAC_DEFAULT_SETTINGS,
): { record: GameRecord; recomputed: RecomputedScore } {
  const record = recordFromTexts(texts, settings);
  return { record, recomputed: recomputeScore(record.events) };
}

function judgeTexts(texts: readonly string[], settings?: ZetamacSettings): ProblemConformity {
  const { record, recomputed } = gameFrom(texts, settings);
  return checkProblems(record, recomputed);
}

/** `n` distinct, producible problems for one operation (all within default ranges). */
function opTexts(op: '+' | '-' | '*' | '/', n: number): string[] {
  return Array.from({ length: n }, (_unused, i) => {
    switch (op) {
      case '+':
        return `${String(2 + i)} + 3`; // left varies in [2,100] for i < 99
      case '-':
        return `${String(6 + i)} – 4`; // right = 4 (∈ addLeft), answer = 2 + i (∈ addRight)
      case '*':
        return `2 × ${String(2 + i)}`; // right varies in [2,100]
      case '/':
        return `${String(4 + 2 * i)} ÷ 2`; // divisor 2, quotient 2 + i (∈ mulRight)
    }
  });
}

/** `perOp` distinct problems for every operation, so all four op shares are equal. */
function balancedTexts(perOp: number): string[] {
  return [
    ...opTexts('+', perOp),
    ...opTexts('-', perOp),
    ...opTexts('*', perOp),
    ...opTexts('/', perOp),
  ];
}

function flagRules(result: ProblemConformity): string[] {
  return result.flags.map((flag) => flag.rule);
}

describe('producibleUnderSettings', () => {
  const settings = ZETAMAC_DEFAULT_SETTINGS;
  it.each([
    ['+', 34, 66, true],
    ['+', 2, 100, true],
    ['+', 1, 5, false],
    ['+', 5, 101, false],
    ['-', 91, 4, true],
    ['-', 4, 3, false],
    ['-', 2, 2, false],
    ['-', 200, 101, false],
    ['*', 12, 100, true],
    ['*', 2, 2, true],
    ['*', 13, 5, false],
    ['*', 50, 50, false],
    ['/', 96, 12, true],
    ['/', 2, 2, false],
    ['/', 7, 2, false],
    ['/', 26, 13, false],
    ['/', 0, 0, false],
  ] as const)('checks %s with operands %d and %d', (op, left, right, allowed) => {
    expect(producibleUnderSettings({ op, left, right }, settings)).toBe(allowed);
  });

  it.each([
    ['+', 'addEnabled', 3, 4],
    ['-', 'subEnabled', 91, 4],
    ['*', 'mulEnabled', 3, 4],
    ['/', 'divEnabled', 96, 12],
  ] as const)('rejects a disabled %s', (op, key, left, right) => {
    expect(producibleUnderSettings({ op, left, right }, { ...settings, [key]: false })).toBe(false);
  });
});

describe('checkProblems — range conformity is a hard violation', () => {
  it('reports no violation for an all-conforming game', () => {
    const result = judgeTexts(['34 + 66', '7 × 12', '96 ÷ 12', '91 – 4']);
    expect(result.violations).toEqual([]);
  });

  it('emits a range-nonconforming violation when a problem is out of range', () => {
    const result = judgeTexts(['34 + 66', '50 × 50']);
    expect(result.violations.map((v) => v.rule)).toContain('range-nonconforming');
  });

  it('counts every nonconforming problem in the violation detail', () => {
    const result = judgeTexts(['13 × 2', '14 × 2', '15 × 2']);
    const violation = result.violations[0];
    expect(violation?.rule).toBe('range-nonconforming');
    expect(violation?.detail).toContain('3');
  });

  it('ignores outcomes whose text cannot be parsed (handled upstream as anomalies)', () => {
    const { record, recomputed } = gameFrom(['not a problem']);
    expect(recomputed.anomalies[0]?.kind).toBe('unparseable-problem');
    expect(checkProblems(record, recomputed).violations).toEqual([]);
  });
});

describe('checkProblems — operation-mix plausibility', () => {
  it('flags a game where only one of four enabled operations ever appears', () => {
    const result = judgeTexts(opTexts('+', MIX_MIN_PROBLEMS));
    expect(flagRules(result)).toContain('operation-mix');
  });

  it('flags a long game missing one enabled operation entirely', () => {
    const texts = [...opTexts('+', 34), ...opTexts('-', 33), ...opTexts('*', 33)];
    const result = judgeTexts(texts);
    const flag = result.flags.find((f) => f.rule === 'operation-mix');
    expect(flag).toBeDefined();
    expect(flag?.detail).toContain('/ at 0%');
  });

  it('does not flag a balanced four-operation game', () => {
    const result = judgeTexts(balancedTexts(10)); // 40 problems, 25% each
    expect(flagRules(result)).not.toContain('operation-mix');
  });

  it('does not run below the minimum sample size', () => {
    const result = judgeTexts(opTexts('+', MIX_MIN_PROBLEMS - 1));
    expect(flagRules(result)).not.toContain('operation-mix');
  });

  it('does not flag a legitimate single-operation game (mul only)', () => {
    const mulOnly = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      divEnabled: false,
    };
    const result = judgeTexts(opTexts('*', 40), mulOnly);
    expect(flagRules(result)).not.toContain('operation-mix');
  });

  it('skips the mix test when the divisor range spans zero (generator re-rolls)', () => {
    const zeroDivisor = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      mulLeft: { min: 0, max: 5 },
    };
    const result = judgeTexts(opTexts('+', MIX_MIN_PROBLEMS), zeroDivisor);
    expect(flagRules(result)).not.toContain('operation-mix');
  });
});

describe('checkProblems — operand-marginal plausibility', () => {
  it('flags the all-easy attack: uniform mix, in range, every operand in the low half', () => {
    const result = judgeTexts(easyOperandTexts());
    expect(result.violations).toEqual([]);
    expect(flagRules(result)).not.toContain('operation-mix');
    expect(flagRules(result)).not.toContain('low-entropy');
    expect(flagRules(result)).toContain('operand-marginal');
  });

  it('flags a single pinned operand slot on a longer single-op game', () => {
    const mulOnly = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      divEnabled: false,
    };
    // Right factor sweeps its range near-uniformly; left factor is pinned at 2.
    const texts = Array.from({ length: 40 }, (_unused, i) => `2 × ${String(2 + ((i * 37) % 99))}`);
    const result = judgeTexts(texts, mulOnly);
    const flag = result.flags.find((f) => f.rule === 'operand-marginal');
    expect(flag).toBeDefined();
    expect(flag?.detail).toContain('* left');
  });

  it('does not run below the minimum sample size', () => {
    const result = judgeTexts(easyOperandTexts().slice(0, MARGINAL_MIN_PROBLEMS - 1));
    expect(flagRules(result)).not.toContain('operand-marginal');
  });

  it('abstains when the divisor range spans zero (generator re-rolls)', () => {
    const zeroDivisor = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      mulLeft: { min: 0, max: 5 },
    };
    const result = judgeTexts(easyOperandTexts(), zeroDivisor);
    expect(flagRules(result)).not.toContain('operand-marginal');
  });

  it('abstains when no enabled operation matches the observed problems', () => {
    const mulOnly = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      divEnabled: false,
    };
    const result = judgeTexts(opTexts('+', 30), mulOnly);
    expect(flagRules(result)).not.toContain('operand-marginal');
    expect(result.violations.map((v) => v.rule)).toContain('range-nonconforming');
  });

  it('abstains when no operation is enabled at all', () => {
    const noneEnabled = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      mulEnabled: false,
      divEnabled: false,
    };
    const result = judgeTexts(
      Array.from({ length: 30 }, () => '2 + 2'),
      noneEnabled,
    );
    expect(flagRules(result)).not.toContain('operand-marginal');
  });

  it('skips a zero divisor rather than observing an infinite quotient', () => {
    const result = judgeTexts([...balancedTexts(8), '5 ÷ 0']);
    expect(result.violations.map((v) => v.rule)).toContain('range-nonconforming');
    for (const flag of result.flags) {
      expect(flag.detail).not.toContain('NaN');
      expect(flag.detail).not.toContain('Infinity');
    }
  });
});

describe('checkProblems — repetition / entropy', () => {
  it('flags "2 + 2 forever" against the wide default operand space', () => {
    const result = judgeTexts(Array.from({ length: 30 }, () => '2 + 2'));
    expect(flagRules(result)).toContain('low-entropy');
  });

  it('flags "2 + 2" over a plausible 19-problem 30-second game', () => {
    const result = judgeTexts(Array.from({ length: 19 }, () => '2 + 2'));
    expect(flagRules(result)).toContain('low-entropy');
  });

  it('abstains when the divisor range spans zero (generator re-rolls)', () => {
    const zeroDivisor = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      mulLeft: { min: 0, max: 5 },
    };
    const result = judgeTexts(
      Array.from({ length: 20 }, () => '2 + 2'),
      zeroDivisor,
    );
    expect(flagRules(result)).not.toContain('low-entropy');
  });

  it('abstains on a degenerate zero-only divisor space instead of a NaN bound', () => {
    const divOnly = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      mulEnabled: false,
      mulLeft: { min: 0, max: 0 },
    };
    const result = judgeTexts(
      Array.from({ length: 20 }, () => '4 ÷ 2'),
      divOnly,
    );
    expect(flagRules(result)).not.toContain('low-entropy');
    expect(result.violations.map((v) => v.rule)).toContain('range-nonconforming');
  });

  it('moves the default repetition threshold from three to four at n = 24', () => {
    // C(23,3) / 4356² < 10⁻⁴ < C(24,3) / 4356².
    const triple = ['2 + 2', '2 + 2', '2 + 2'];
    expect(flagRules(judgeTexts([...triple, ...opTexts('+', 20)]))).toContain('low-entropy');
    expect(flagRules(judgeTexts([...triple, ...opTexts('+', 21)]))).not.toContain('low-entropy');
    expect(flagRules(judgeTexts([...triple, '2 + 2', ...opTexts('+', 20)]))).toContain(
      'low-entropy',
    );
  });

  it('flags heavy repetition even when the operation mix is balanced', () => {
    const cycle = ['2 + 2', '6 – 4', '2 × 2', '4 ÷ 2'];
    const texts = Array.from({ length: 32 }, (_unused, i) => cycle[i % 4] ?? '');
    const result = judgeTexts(texts);
    expect(flagRules(result)).toContain('low-entropy');
    expect(flagRules(result)).not.toContain('operation-mix');
  });

  it('does not flag a game of distinct problems', () => {
    const result = judgeTexts(balancedTexts(8)); // 32 distinct problems
    expect(flagRules(result)).not.toContain('low-entropy');
  });

  it('does not run below the minimum sample size', () => {
    const result = judgeTexts(Array.from({ length: ENTROPY_MIN_PROBLEMS - 1 }, () => '2 + 2'));
    expect(flagRules(result)).not.toContain('low-entropy');
  });

  it('does not flag a legitimate narrow mul-only game (small operand space)', () => {
    const narrowMul = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      divEnabled: false,
      mulLeft: { min: 2, max: 12 },
      mulRight: { min: 2, max: 12 },
      durationSeconds: 30,
    } as const;
    const record = simulateGame(narrowMul, mulberry32(20260721), {
      count: 32,
      durationSeconds: 30,
    });
    const result = checkProblems(record, recomputeScore(record.events));
    expect(flagRules(result)).not.toContain('low-entropy');
    expect(result.violations).toEqual([]);
  });

  it('does not flag an add-only game (multiplication space absent)', () => {
    const addOnly = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      subEnabled: false,
      mulEnabled: false,
      divEnabled: false,
    };
    const result = judgeTexts(opTexts('+', 20), addOnly);
    expect(flagRules(result)).not.toContain('low-entropy');
  });

  it('does not flag repeats when only one possible problem exists', () => {
    const settings = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      subEnabled: false,
      mulEnabled: false,
      divEnabled: false,
      addLeft: { min: 2, max: 2 },
      addRight: { min: 2, max: 2 },
    };
    expect(flagRules(judgeTexts(Array<string>(15).fill('2 + 2'), settings))).not.toContain(
      'low-entropy',
    );
  });

  it('accepts an even distribution over four possible problems', () => {
    const tinyMul = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      divEnabled: false,
      mulLeft: { min: 2, max: 3 },
      mulRight: { min: 2, max: 3 },
    };
    const cycle = ['2 × 2', '2 × 3', '3 × 2', '3 × 3'];
    const texts = Array.from({ length: 20 }, (_unused, i) => cycle[i % 4] ?? '');
    const result = judgeTexts(texts, tinyMul);
    expect(flagRules(result)).not.toContain('low-entropy');
    expect(result.violations).toEqual([]);
  });

  it('handles a long stream drawn from two possible problems without overflow', () => {
    const settings = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      subEnabled: false,
      mulEnabled: false,
      divEnabled: false,
      addLeft: { min: 2, max: 2 },
      addRight: { min: 2, max: 3 },
    };
    const result = judgeTexts(Array<string>(1500).fill('2 + 2'), settings);
    expect(flagRules(result)).toContain('low-entropy');
  });

  it('does not flag when no operation is enabled (degenerate space)', () => {
    const noneEnabled = {
      ...ZETAMAC_DEFAULT_SETTINGS,
      addEnabled: false,
      subEnabled: false,
      mulEnabled: false,
      divEnabled: false,
    };
    const result = judgeTexts(
      Array.from({ length: 20 }, () => '2 + 2'),
      noneEnabled,
    );
    expect(flagRules(result)).not.toContain('low-entropy');
    expect(result.violations.map((v) => v.rule)).toContain('range-nonconforming');
  });
});

describe('checkProblems — problem-switch anomaly', () => {
  function withRawEvents(events: GameEvent[]): ProblemConformity {
    const record: GameRecord = {
      id: '5f0f1f7a-3c1e-4b2f-9d4a-8a4a0f9b2c3d',
      startedAtMs: 1_750_000_000_000,
      playedMs: 120_000,
      settings: ZETAMAC_DEFAULT_SETTINGS,
      events,
      claimedScore: 0,
    };
    return checkProblems(record, recomputeScore(events));
  }

  it('flags consecutive problem events with no accepted between them', () => {
    const events: GameEvent[] = [
      { kind: 'problem', at: 0, text: '2 + 2' },
      { kind: 'problem', at: 100, text: '3 + 3' }, // re-rendered before solving
      { kind: 'input', at: 900, value: '6' },
      { kind: 'accepted', at: 1000, answer: 6 },
    ];
    const result = withRawEvents(events);
    expect(flagRules(result)).toContain('problem-switch');
  });

  it('records the switch count in the flag detail', () => {
    const events: GameEvent[] = [
      { kind: 'problem', at: 0, text: '2 + 2' },
      { kind: 'problem', at: 50, text: '3 + 3' },
      { kind: 'problem', at: 100, text: '4 + 4' },
      { kind: 'input', at: 900, value: '8' },
      { kind: 'accepted', at: 1000, answer: 8 },
    ];
    const result = withRawEvents(events);
    const flag = result.flags.find((f) => f.rule === 'problem-switch');
    expect(flag?.detail).toContain('2'); // two unsolved re-renders
  });

  it('does not flag a clean game where every problem is solved before the next', () => {
    const { record, recomputed } = gameFrom(['2 + 2', '3 + 3', '4 + 4']);
    expect(flagRules(checkProblems(record, recomputed))).not.toContain('problem-switch');
  });
});
