import type { RecomputedScore } from '../score';

// These thresholds flag recordings for review. Fast solves alone cannot prove automation.
export const MIN_HUMAN_SOLVE_MS = 250;

export const FAST_SOLVE_FLAG_FRACTION = 0.3;

export const MIN_INPUTS_FOR_CADENCE = 30;

export const MIN_CADENCE_VARIATION = 0.12;

export interface PhysiologyFlag {
  readonly rule: 'answer-floor' | 'cadence-uniformity' | 'entry-burst';
  readonly detail: string;
}

export function coefficientOfVariation(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('Variation requires at least one interval');
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

export function checkPhysiology(recomputed: RecomputedScore): readonly PhysiologyFlag[] {
  const flags: PhysiologyFlag[] = [];

  const solved = recomputed.outcomes.filter((outcome) => outcome.verified);
  if (solved.length > 0) {
    const fast = solved.filter((outcome) => outcome.solveMs < MIN_HUMAN_SOLVE_MS).length;
    if (fast / solved.length >= FAST_SOLVE_FLAG_FRACTION) {
      flags.push({
        rule: 'answer-floor',
        detail: `${String(fast)}/${String(solved.length)} problems solved faster than ${String(MIN_HUMAN_SOLVE_MS)}ms`,
      });
    }
  }

  const intervals = recomputed.inputIntervalsMs;
  if (intervals.length >= MIN_INPUTS_FOR_CADENCE) {
    const variation = coefficientOfVariation(intervals);
    if (variation < MIN_CADENCE_VARIATION) {
      flags.push({
        rule: 'cadence-uniformity',
        detail: `inter-input coefficient of variation ${variation.toFixed(4)} over ${String(intervals.length)} intervals`,
      });
    }
  }

  if (recomputed.entryBursts > 0) {
    flags.push({
      rule: 'entry-burst',
      detail: `${String(recomputed.entryBursts)} paste-like input bursts`,
    });
  }

  return flags;
}
