// Keep the review threshold in sync with submit_game_atomic in Postgres.
export const PB_JUMP_MIN_HISTORY = 10;
export const PB_JUMP_ABSOLUTE_MARGIN = 15;
export const PB_JUMP_RELATIVE_MARGIN = 0.25;

/** The user's accepted scores at the same rankable duration. */
export interface HistoryContext {
  readonly acceptedScores: readonly number[];
}

export function checkHistory(score: number, context: HistoryContext): 'pb-jump' | null {
  if (context.acceptedScores.length < PB_JUMP_MIN_HISTORY) return null;
  const best = context.acceptedScores.reduce((high, value) => Math.max(high, value));
  const margin = Math.max(PB_JUMP_ABSOLUTE_MARGIN, PB_JUMP_RELATIVE_MARGIN * best);
  return score > best + margin ? 'pb-jump' : null;
}
