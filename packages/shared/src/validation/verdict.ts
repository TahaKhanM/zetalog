import type { GameRecord } from '../schemas';
import { recomputeScore } from '../score';
import { checkConsistency, type ConsistencyViolation } from './consistency';
import { checkHistory, type HistoryContext } from './history';
import { checkPhysiology, type PhysiologyFlag } from './physiology';
import { checkProblems, type ProblemFlag, type ProblemViolation } from './problems';

export type ValidationOutcome = 'accepted' | 'quarantined' | 'rejected';

export interface Verdict {
  readonly outcome: ValidationOutcome;
  readonly serverScore: number;
  readonly violations: readonly ConsistencyViolation[];
  readonly flags: readonly PhysiologyFlag[];
  readonly historyFlag: 'pb-jump' | null;
  readonly problemViolations: readonly ProblemViolation[];
  readonly problemFlags: readonly ProblemFlag[];
}

const REJECTING_RULES: ReadonlySet<ConsistencyViolation['rule']> = new Set([
  'non-monotonic-timestamps',
  'exceeds-duration',
]);

export function judge(record: GameRecord, history: HistoryContext): Verdict {
  const recomputed = recomputeScore(record.events);
  const violations = checkConsistency(record, recomputed);
  const flags = checkPhysiology(recomputed);
  const historyFlag = checkHistory(recomputed.score, history);
  const { violations: problemViolations, flags: problemFlags } = checkProblems(record, recomputed);

  const rejected =
    violations.some((violation) => REJECTING_RULES.has(violation.rule)) ||
    problemViolations.length > 0;
  // A stale page score alone is harmless. Missing or inconsistent events
  // need review because the replay may be incomplete.
  const needsReview =
    flags.length > 0 ||
    historyFlag !== null ||
    problemFlags.length > 0 ||
    violations.some((violation) => violation.rule === 'event-anomalies');

  let outcome: ValidationOutcome = 'accepted';
  if (rejected) outcome = 'rejected';
  else if (needsReview) outcome = 'quarantined';

  return {
    outcome,
    serverScore: recomputed.score,
    violations,
    flags,
    historyFlag,
    problemViolations,
    problemFlags,
  };
}
