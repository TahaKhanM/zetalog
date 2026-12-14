import {
  MAX_GAME_EVENTS,
  MAX_INPUT_LENGTH,
  MAX_PROBLEM_TEXT_LENGTH,
  type GameEvent,
  type GameRecord,
  type ZetamacSettings,
} from '@zetalog/shared';

export interface RecorderDeps {
  readonly settings: ZetamacSettings;
  readonly startedAtMs: number;
  readonly id: string;
}

// All event times are milliseconds relative to the start of this game.
export interface Recorder {
  problemShown(text: string, at: number): void;
  inputChanged(value: string, at: number): void;
  scoreIncremented(at: number): void;
  snapshot(at: number): GameRecord;
  finish(at: number): GameRecord;
}

function toAnswer(value: string): number {
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export function createRecorder(deps: RecorderDeps): Recorder {
  const events: GameEvent[] = [];
  let lastInputValue = '';
  let claimedScore = 0;

  const snapshot = (at: number): GameRecord => ({
    ...deps,
    playedMs: at,
    events: [...events],
    claimedScore,
  });

  return {
    problemShown(text, at) {
      if (events.length >= MAX_GAME_EVENTS) return;
      events.push({ kind: 'problem', at, text: text.slice(0, MAX_PROBLEM_TEXT_LENGTH) });
    },
    inputChanged(value, at) {
      if (events.length >= MAX_GAME_EVENTS) return;
      lastInputValue = value.slice(0, MAX_INPUT_LENGTH);
      events.push({ kind: 'input', at, value: lastInputValue });
    },
    scoreIncremented(at) {
      if (events.length >= MAX_GAME_EVENTS) return;
      claimedScore += 1;
      events.push({ kind: 'accepted', at, answer: toAnswer(lastInputValue) });
    },
    snapshot,
    finish: snapshot,
  };
}
