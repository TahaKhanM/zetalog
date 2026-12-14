import {
  factStats,
  operationStats,
  skillBuckets,
  slowestSolves,
  solvedProblems,
  weakestBuckets,
  type SkillBucket,
  type SolvedProblem,
} from '@zetalog/shared';

import type { GameRow } from './db/rows';

/** Weak-spot verdicts need at least this many solves in a skill area. */
export const WEAK_SPOT_MIN_SOLVED = 8;

/** How many weak spots and toughest problems the dashboard names. */
const WEAK_SPOT_LIMIT = 2;
const TOUGHEST_LIMIT = 6;

const OP_SYMBOLS = { '+': '+', '-': '−', '*': '×', '/': '÷' } as const;

export interface AnalysisOp {
  readonly op: keyof typeof OP_SYMBOLS;
  /** Display glyph (true minus/multiply signs, not ASCII). */
  readonly symbol: string;
  readonly solved: number;
  readonly medianMs: number;
  /** This operation's share of total solve time, 0..1. */
  readonly share: number;
}

export interface AnalysisWeakSpot {
  readonly key: SkillBucket['key'];
  readonly label: string;
  readonly solved: number;
  readonly medianMs: number;
  /** How many times slower than the user's fastest well-sampled skill area. */
  readonly ratio: number;
}

export interface AnalysisTough {
  readonly text: string;
  readonly solveMs: number;
  readonly corrections: number;
}

export interface Analysis {
  readonly gamesAnalysed: number;
  readonly problemsAnalysed: number;
  readonly ops: readonly AnalysisOp[];
  readonly facts: readonly {
    readonly op: '*' | '/';
    readonly factor: number;
    readonly solved: number;
    readonly medianMs: number;
  }[];
  readonly weakSpots: readonly AnalysisWeakSpot[];
  readonly toughest: readonly AnalysisTough[];
}

// Pool verified solves from accepted games. Times stay in milliseconds until render.
export function buildAnalysis(rows: readonly GameRow[]): Analysis | null {
  const byGame = rows
    .filter((row) => row.status === 'accepted')
    .map((row) => solvedProblems(row.telemetry))
    .filter((problems) => problems.length > 0);
  const solved: SolvedProblem[] = byGame.flat();
  if (solved.length === 0) return null;

  const ops = operationStats(solved);
  const totalMs = ops.reduce((sum, stat) => sum + stat.totalMs, 0);

  const buckets = skillBuckets(solved);
  const sampled = buckets.filter((bucket) => bucket.solved >= WEAK_SPOT_MIN_SOLVED);
  const fastest = sampled.reduce(
    (best, bucket) => Math.min(best, bucket.medianSolveMs),
    Number.POSITIVE_INFINITY,
  );
  const weakSpots = weakestBuckets(sampled, WEAK_SPOT_MIN_SOLVED, WEAK_SPOT_LIMIT)
    .filter((bucket) => fastest > 0 && bucket.medianSolveMs > fastest)
    .map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      solved: bucket.solved,
      medianMs: bucket.medianSolveMs,
      ratio: bucket.medianSolveMs / fastest,
    }));

  return {
    gamesAnalysed: byGame.length,
    problemsAnalysed: solved.length,
    ops: ops.map((stat) => ({
      op: stat.op,
      symbol: OP_SYMBOLS[stat.op],
      solved: stat.solved,
      medianMs: stat.medianSolveMs,
      share: totalMs > 0 ? stat.totalMs / totalMs : 0,
    })),
    facts: factStats(solved).map((fact) => ({
      op: fact.op,
      factor: fact.factor,
      solved: fact.solved,
      medianMs: fact.medianSolveMs,
    })),
    weakSpots,
    toughest: slowestSolves(solved, TOUGHEST_LIMIT).map((slow) => ({
      text: slow.text,
      solveMs: slow.solveMs,
      corrections: slow.corrections,
    })),
  };
}
