import { parseProblem, solve, type Problem } from './problems';
import type { GameEvent } from './schemas';

export interface ProblemOutcome {
  readonly text: string;
  readonly problem: Problem;
  readonly answer: number;
  /** Number of times the input became shorter. */
  readonly corrections: number;
  readonly shownAt: number;
  readonly acceptedAt: number;
  readonly solveMs: number;
  readonly verified: boolean;
}

export interface ScoreAnomaly {
  readonly kind: 'accepted-without-problem' | 'unparseable-problem' | 'answer-mismatch';
  readonly at: number;
}

export interface RecomputedScore {
  readonly score: number;
  readonly outcomes: readonly ProblemOutcome[];
  readonly anomalies: readonly ScoreAnomaly[];
  readonly inputIntervalsMs: readonly number[];
  /** Input changes that added several characters at once. */
  readonly entryBursts: number;
}

export function recomputeScore(events: readonly GameEvent[]): RecomputedScore {
  let current: { readonly text: string; readonly at: number } | null = null;
  let lastValue = '';
  let corrections = 0;
  let lastInputAt: number | null = null;
  let entryBursts = 0;
  const outcomes: ProblemOutcome[] = [];
  const anomalies: ScoreAnomaly[] = [];
  const inputIntervalsMs: number[] = [];

  for (const event of events) {
    switch (event.kind) {
      case 'problem': {
        current = { text: event.text, at: event.at };
        corrections = 0;
        lastValue = '';
        break;
      }
      case 'input': {
        if (lastInputAt !== null) inputIntervalsMs.push(event.at - lastInputAt);
        lastInputAt = event.at;
        if (event.value.length < lastValue.length) corrections += 1;
        if (event.value.length - lastValue.length > 1) entryBursts += 1;
        lastValue = event.value;
        break;
      }
      case 'accepted': {
        if (current === null) {
          anomalies.push({ kind: 'accepted-without-problem', at: event.at });
          break;
        }
        const parsed = parseProblem(current.text);
        if (!parsed.ok) {
          anomalies.push({ kind: 'unparseable-problem', at: event.at });
        } else {
          const answer = solve(parsed.value);
          // A point needs both the last visible input and the recorded answer to agree.
          const verified = lastValue.trim() === String(answer) && event.answer === answer;
          if (!verified) anomalies.push({ kind: 'answer-mismatch', at: event.at });
          outcomes.push({
            text: current.text,
            problem: parsed.value,
            answer,
            corrections,
            shownAt: current.at,
            acceptedAt: event.at,
            solveMs: event.at - current.at,
            verified,
          });
        }
        current = null;
        lastValue = '';
        break;
      }
    }
  }

  return {
    score: outcomes.filter((outcome) => outcome.verified).length,
    outcomes,
    anomalies,
    inputIntervalsMs,
    entryBursts,
  };
}
