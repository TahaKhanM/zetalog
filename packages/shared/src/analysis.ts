import type { Operator, Problem } from './problems';
import { median } from './quarantine';
import type { GameEvent } from './schemas';
import { recomputeScore, type ProblemOutcome } from './score';

export type SolvedProblem = Pick<
  ProblemOutcome,
  'text' | 'problem' | 'answer' | 'solveMs' | 'corrections'
>;

/** Practice analysis uses exactly the answers counted by score replay. */
export function solvedProblems(events: readonly GameEvent[]): SolvedProblem[] {
  return recomputeScore(events)
    .outcomes.filter((outcome) => outcome.verified)
    .map(({ text, problem, answer, solveMs, corrections }) => ({
      text,
      problem,
      answer,
      solveMs,
      corrections,
    }));
}

/** Aggregate speed for one operation. */
export interface OperationStat {
  readonly op: Operator;
  readonly solved: number;
  readonly medianSolveMs: number;
  readonly totalMs: number;
}

const OPERATOR_ORDER: readonly Operator[] = ['+', '-', '*', '/'];

/** Solve-time aggregates per operation, in canonical + − × ÷ order. */
export function operationStats(problems: readonly SolvedProblem[]): OperationStat[] {
  const byOp = new Map<Operator, number[]>();
  for (const solvedProblem of problems) {
    const times = byOp.get(solvedProblem.problem.op) ?? [];
    times.push(solvedProblem.solveMs);
    byOp.set(solvedProblem.problem.op, times);
  }
  return [...byOp.entries()]
    .sort(([a], [b]) => OPERATOR_ORDER.indexOf(a) - OPERATOR_ORDER.indexOf(b))
    .map(([op, times]) => ({
      op,
      solved: times.length,
      medianSolveMs: median(times),
      totalMs: times.reduce((sum, time) => sum + time, 0),
    }));
}

/** Aggregate speed for one times-table fact family (×N or ÷N). */
export interface FactStat {
  readonly op: '*' | '/';
  /** The table: multiplication's small left factor, division's divisor. */
  readonly factor: number;
  readonly solved: number;
  readonly medianSolveMs: number;
}

/**
 * Times-table breakdown: multiplication grouped by its left factor (Zetamac
 * draws the small factor on the left), division by its divisor. Addition and
 * subtraction have no table structure and are excluded.
 */
export function factStats(problems: readonly SolvedProblem[]): FactStat[] {
  const groups = new Map<string, { op: '*' | '/'; factor: number; times: number[] }>();
  for (const solvedProblem of problems) {
    const { op, left, right } = solvedProblem.problem;
    if (op !== '*' && op !== '/') continue;
    const factor = op === '*' ? left : right;
    const key = `${op}:${String(factor)}`;
    const group = groups.get(key) ?? { op, factor, times: [] };
    group.times.push(solvedProblem.solveMs);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => (a.op === b.op ? a.factor - b.factor : a.op === '*' ? -1 : 1))
    .map((group) => ({
      op: group.op,
      factor: group.factor,
      solved: group.times.length,
      medianSolveMs: median(group.times),
    }));
}

/** A named skill area with its solve count and median time. */
export interface SkillBucket {
  readonly key: keyof typeof BUCKET_LABELS;
  readonly label: string;
  readonly solved: number;
  readonly medianSolveMs: number;
}

const BUCKET_LABELS = {
  'add-plain': 'Addition, no carry',
  'add-carry': 'Addition with carrying',
  'sub-plain': 'Subtraction, no borrow',
  'sub-borrow': 'Subtraction with borrowing',
  'mul-small': '× by 2–6',
  'mul-large': '× by 7–12',
  'div-small': '÷ by 2–6',
  'div-large': '÷ by 7–12',
};

const BUCKET_ORDER = Object.keys(BUCKET_LABELS);

// A carry can start in any column, including the tens in 60 + 50.
// Borrowing in a - b is equivalent to carrying in (a - b) + b.
function hasCarry(left: number, right: number): boolean {
  while (left > 0 && right > 0) {
    if ((left % 10) + (right % 10) >= 10) return true;
    left = Math.floor(left / 10);
    right = Math.floor(right / 10);
  }
  return false;
}

function bucketOf({ left, right, op }: Problem): SkillBucket['key'] | null {
  // Custom settings can generate signed problems or facts outside the labelled tables.
  if (left < 0 || right < 0) return null;
  switch (op) {
    case '+':
      return hasCarry(left, right) ? 'add-carry' : 'add-plain';
    case '-':
      if (left < right) return null;
      return hasCarry(left - right, right) ? 'sub-borrow' : 'sub-plain';
    case '*':
      if (left < 2 || left > 12) return null;
      return left >= 7 ? 'mul-large' : 'mul-small';
    case '/':
      if (right < 2 || right > 12) return null;
      return right >= 7 ? 'div-large' : 'div-small';
  }
}

/**
 * Classify solves into named skill areas: carrying, borrowing, and small vs
 * large times tables. Buckets with no solves are omitted.
 */
export function skillBuckets(problems: readonly SolvedProblem[]): SkillBucket[] {
  const byKey = new Map<SkillBucket['key'], number[]>();
  for (const solvedProblem of problems) {
    const key = bucketOf(solvedProblem.problem);
    if (key === null) continue;
    const times = byKey.get(key) ?? [];
    times.push(solvedProblem.solveMs);
    byKey.set(key, times);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => BUCKET_ORDER.indexOf(a) - BUCKET_ORDER.indexOf(b))
    .map(([key, times]) => ({
      key,
      label: BUCKET_LABELS[key],
      solved: times.length,
      medianSolveMs: median(times),
    }));
}

/**
 * The slowest skill areas, slowest first, considering only buckets with at
 * least `minSolved` solves (small samples make noisy verdicts).
 */
export function weakestBuckets(
  buckets: readonly SkillBucket[],
  minSolved: number,
  limit: number,
): SkillBucket[] {
  return buckets
    .filter((bucket) => bucket.solved >= minSolved)
    .sort((a, b) => b.medianSolveMs - a.medianSolveMs)
    .slice(0, Math.max(0, limit));
}

/** One individual slow solve, for the "toughest problems" list. */
export interface SlowestSolve {
  readonly text: string;
  readonly op: Operator;
  readonly solveMs: number;
  readonly corrections: number;
}

/** The `limit` slowest individual solves, slowest first. */
export function slowestSolves(problems: readonly SolvedProblem[], limit: number): SlowestSolve[] {
  return [...problems]
    .sort((a, b) => b.solveMs - a.solveMs)
    .slice(0, Math.max(0, limit))
    .map((solvedProblem) => ({
      text: solvedProblem.text,
      op: solvedProblem.problem.op,
      solveMs: solvedProblem.solveMs,
      corrections: solvedProblem.corrections,
    }));
}
