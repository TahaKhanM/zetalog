import type { Operator, Problem } from '../problems';
import type { GameEvent, GameRecord, OperandRange, ZetamacSettings } from '../schemas';
import type { RecomputedScore } from '../score';

// See zetamac-generator.testkit.ts for seeded examples of the generator.
// A range violation rejects the game. Statistical flags only trigger review.
export interface ProblemViolation {
  readonly rule: 'range-nonconforming';
  readonly detail: string;
}

export interface ProblemFlag {
  readonly rule: 'operation-mix' | 'operand-marginal' | 'low-entropy' | 'problem-switch';
  readonly detail: string;
}

export interface ProblemConformity {
  readonly violations: readonly ProblemViolation[];
  readonly flags: readonly ProblemFlag[];
}

function inRange(value: number, range: OperandRange): boolean {
  return value >= range.min && value <= range.max;
}

/**
 * Subtraction displays (a + b) − a and division displays (a × b) ÷ a.
 * Recover the original draws before checking the configured bounds.
 */
export function producibleUnderSettings(problem: Problem, settings: ZetamacSettings): boolean {
  switch (problem.op) {
    case '+':
      return (
        settings.addEnabled &&
        inRange(problem.left, settings.addLeft) &&
        inRange(problem.right, settings.addRight)
      );
    case '-':
      return (
        settings.subEnabled &&
        inRange(problem.right, settings.addLeft) &&
        inRange(problem.left - problem.right, settings.addRight)
      );
    case '*':
      return (
        settings.mulEnabled &&
        inRange(problem.left, settings.mulLeft) &&
        inRange(problem.right, settings.mulRight)
      );
    case '/':
      return (
        settings.divEnabled &&
        problem.right !== 0 &&
        inRange(problem.right, settings.mulLeft) &&
        problem.left % problem.right === 0 &&
        inRange(problem.left / problem.right, settings.mulRight)
      );
  }
}

function checkRangeConformity(
  problems: readonly Problem[],
  settings: ZetamacSettings,
): readonly ProblemViolation[] {
  const nonconforming = problems.filter((problem) => !producibleUnderSettings(problem, settings));
  const first = nonconforming[0];
  if (first === undefined) return [];
  const example = `${String(first.left)} ${first.op} ${String(first.right)}`;
  return [
    {
      rule: 'range-nonconforming',
      detail:
        `${String(nonconforming.length)} problem(s) impossible under the claimed settings ` +
        `(e.g. ${example})`,
    },
  ];
}

// Each statistical family has its own budget under independent, fixed-size
// generator samples. Timed games can stop at a difficulty-dependent count.
export const MIX_MIN_PROBLEMS = 30;
export const MIX_FALSE_POSITIVE_RATE = 1e-4;
export const MARGINAL_MIN_PROBLEMS = 30;
export const MARGINAL_FALSE_POSITIVE_RATE = 1e-4;
export const ENTROPY_MIN_PROBLEMS = 8;
export const ENTROPY_FALSE_POSITIVE_RATE = 1e-4;

function enabledOperators(settings: ZetamacSettings): readonly Operator[] {
  const ops: Operator[] = [];
  if (settings.addEnabled) ops.push('+');
  if (settings.subEnabled) ops.push('-');
  if (settings.mulEnabled) ops.push('*');
  if (settings.divEnabled) ops.push('/');
  return ops;
}

// Re-rolling a zero divisor changes the operation probabilities.
function divisorSpansZero(settings: ZetamacSettings): boolean {
  return settings.divEnabled && settings.mulLeft.min <= 0 && settings.mulLeft.max >= 0;
}

// Hoeffding bounds one two-sided deviation by 2 exp(-2nt²). A union
// bound over the k enabled operations gives the threshold below.
function checkOperationMix(
  problems: readonly Problem[],
  settings: ZetamacSettings,
): readonly ProblemFlag[] {
  const n = problems.length;
  if (n < MIX_MIN_PROBLEMS) return [];
  if (divisorSpansZero(settings)) return [];

  const enabled = enabledOperators(settings);
  const k = enabled.length;
  if (k < 2) return [];

  const threshold = Math.sqrt(Math.log((2 * k) / MIX_FALSE_POSITIVE_RATE) / (2 * n));
  const counts = new Map<Operator, number>();
  for (const problem of problems) counts.set(problem.op, (counts.get(problem.op) ?? 0) + 1);

  const expected = 1 / k;
  const deviating = enabled.filter(
    (op) => Math.abs((counts.get(op) ?? 0) / n - expected) > threshold,
  );
  if (deviating.length === 0) return [];

  const shares = deviating
    .map((op) => `${op} at ${(((counts.get(op) ?? 0) / n) * 100).toFixed(0)}%`)
    .join(', ');
  return [
    {
      rule: 'operation-mix',
      detail:
        `operation shares deviate from the uniform ${(expected * 100).toFixed(0)}% ` +
        `over ${String(n)} problems (${shares})`,
    },
  ];
}

function rangeSize(range: OperandRange): number {
  return range.max - range.min + 1;
}

/** One uniform observable of one operation: where to read it and its exact null law. */
interface MarginalSlot {
  readonly label: string;
  /** The midpoint ⌊(min+max)/2⌋ of the slot's configured range. */
  readonly mid: number;
  /** Exact P(value ≤ mid) for a uniform draw on the integer range. */
  readonly p0: number;
  /** Extract the slot's value from a parsed problem; null when unobservable. */
  readonly observe: (problem: Problem) => number | null;
}

function slotFor(
  label: string,
  range: OperandRange,
  observe: (problem: Problem) => number | null,
): MarginalSlot {
  const mid = Math.floor((range.min + range.max) / 2);
  return { label, mid, p0: (mid - range.min + 1) / rangeSize(range), observe };
}

// Measure the two independent draws for each operation. The displayed
// minuend and dividend are sums and products, so neither is uniform.
function marginalSlots(settings: ZetamacSettings): ReadonlyMap<Operator, readonly MarginalSlot[]> {
  const slots = new Map<Operator, readonly MarginalSlot[]>();
  if (settings.addEnabled) {
    slots.set('+', [
      slotFor('+ left', settings.addLeft, (p) => p.left),
      slotFor('+ right', settings.addRight, (p) => p.right),
    ]);
  }
  if (settings.subEnabled) {
    slots.set('-', [
      slotFor('- subtrahend', settings.addLeft, (p) => p.right),
      slotFor('- answer', settings.addRight, (p) => p.left - p.right),
    ]);
  }
  if (settings.mulEnabled) {
    slots.set('*', [
      slotFor('* left', settings.mulLeft, (p) => p.left),
      slotFor('* right', settings.mulRight, (p) => p.right),
    ]);
  }
  if (settings.divEnabled) {
    slots.set('/', [
      slotFor('/ divisor', settings.mulLeft, (p) => p.right),
      slotFor('/ quotient', settings.mulRight, (p) => (p.right === 0 ? null : p.left / p.right)),
    ]);
  }
  return slots;
}

/**
 * Use one two-sided Hoeffding test per slot and one over all slots.
 * Pooling helps when a short game contains few examples of each operation.
 * The pooled null mean weights each slot's exact probability by its count.
 */
function checkOperandMarginals(
  problems: readonly Problem[],
  settings: ZetamacSettings,
): readonly ProblemFlag[] {
  const n = problems.length;
  if (n < MARGINAL_MIN_PROBLEMS) return [];
  if (divisorSpansZero(settings)) return [];
  const slotsByOp = marginalSlots(settings);
  if (slotsByOp.size === 0) return [];

  const tallies = new Map<Operator, { slot: MarginalSlot; count: number; low: number }[]>();
  for (const [op, slots] of slotsByOp) {
    tallies.set(
      op,
      slots.map((slot) => ({ slot, count: 0, low: 0 })),
    );
  }
  for (const problem of problems) {
    const opTallies = tallies.get(problem.op);
    if (opTallies === undefined) continue; // op disabled: already a hard violation
    for (const tally of opTallies) {
      const value = tally.slot.observe(problem);
      if (value === null) continue;
      tally.count += 1;
      if (value <= tally.slot.mid) tally.low += 1;
    }
  }

  const all = [...tallies.values()].flat();
  const familySize = all.length + 1;
  const logTerm = Math.log((2 * familySize) / MARGINAL_FALSE_POSITIVE_RATE);
  const deviating: string[] = [];
  let total = 0;
  let totalLow = 0;
  let expectedLow = 0;
  for (const { slot, count, low } of all) {
    total += count;
    totalLow += low;
    expectedLow += count * slot.p0;
    if (count === 0) continue;
    const threshold = Math.sqrt(logTerm / (2 * count));
    if (Math.abs(low / count - slot.p0) > threshold) {
      deviating.push(`${slot.label} at ${((low / count) * 100).toFixed(0)}% low`);
    }
  }
  if (total > 0) {
    const threshold = Math.sqrt(logTerm / (2 * total));
    if (Math.abs(totalLow / total - expectedLow / total) > threshold) {
      deviating.push(`all slots at ${((totalLow / total) * 100).toFixed(0)}% low`);
    }
  }
  if (deviating.length === 0) return [];

  return [
    {
      rule: 'operand-marginal',
      detail:
        `operand distributions implausible for uniform draws over ${String(n)} problems ` +
        `(${deviating.join('; ')})`,
    },
  ];
}

/**
 * For c specified draws the probability that all agree is Σ p(x)^c,
 * at most pMax^(c−1) since Σ p(x) = 1. Union-bound over the C(n,c)
 * subsets. Updating the log bound avoids overflowing on long games.
 */
function birthdayThreshold(n: number, pMax: number): number | null {
  let logBound = Math.log(n);
  const logMax = Math.log(pMax);
  const logAlpha = Math.log(ENTROPY_FALSE_POSITIVE_RATE);
  for (let count = 2; count <= n; count++) {
    logBound += Math.log((n - count + 1) / count) + logMax;
    if (logBound < logAlpha) return count;
  }
  return null;
}

function checkEntropy(
  problems: readonly Problem[],
  settings: ZetamacSettings,
): readonly ProblemFlag[] {
  const n = problems.length;
  if (n < ENTROPY_MIN_PROBLEMS || divisorSpansZero(settings)) return [];
  const ops = enabledOperators(settings);
  if (ops.length === 0) return [];

  // Each operation is equally likely, but multiplication and division
  // usually have a smaller operand space than addition and subtraction.
  const sumSize = rangeSize(settings.addLeft) * rangeSize(settings.addRight);
  const productSize = rangeSize(settings.mulLeft) * rangeSize(settings.mulRight);
  const minSize = Math.min(...ops.map((op) => (op === '+' || op === '-' ? sumSize : productSize)));
  const threshold = birthdayThreshold(n, 1 / (ops.length * minSize));
  if (threshold === null) return [];

  const counts = new Map<string, number>();
  let maxMultiplicity = 0;
  for (const problem of problems) {
    const key = `${String(problem.left)}${problem.op}${String(problem.right)}`;
    const next = (counts.get(key) ?? 0) + 1;
    counts.set(key, next);
    if (next > maxMultiplicity) maxMultiplicity = next;
  }
  if (maxMultiplicity < threshold) return [];

  return [
    {
      rule: 'low-entropy',
      detail:
        `a single problem repeats ${String(maxMultiplicity)}× over ${String(n)} problems; ` +
        `≥ ${String(threshold)} is implausible for the claimed operand space`,
    },
  ];
}

// The page normally changes problems only after accepting an answer.
// Rendering noise can also cause a second observation, so request review.
function checkProblemSwitches(events: readonly GameEvent[]): readonly ProblemFlag[] {
  let pending = false;
  let switches = 0;
  for (const event of events) {
    if (event.kind === 'problem') {
      if (pending) switches += 1;
      pending = true;
    } else if (event.kind === 'accepted') {
      pending = false;
    }
  }
  if (switches === 0) return [];
  return [
    {
      rule: 'problem-switch',
      detail: `${String(switches)} problem changes before an answer was accepted`,
    },
  ];
}

/**
 * Screen a recomputed game's problem stream for tampering. Range violations
 * are hard (reject); the statistical flags are grounds for quarantine.
 */
export function checkProblems(record: GameRecord, recomputed: RecomputedScore): ProblemConformity {
  const problems = recomputed.outcomes.map((outcome) => outcome.problem);
  const violations = checkRangeConformity(problems, record.settings);
  const flags = [
    ...checkOperationMix(problems, record.settings),
    ...checkOperandMarginals(problems, record.settings),
    ...checkEntropy(problems, record.settings),
    ...checkProblemSwitches(record.events),
  ];
  return { violations, flags };
}
