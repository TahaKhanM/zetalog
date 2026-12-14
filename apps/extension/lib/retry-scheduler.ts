import type { SyncEntry } from './sync.js';

/** Retry an offline credential revocation after one minute. */
export const REVOCATION_RETRY_MS = 60_000;
/** Chrome 116–119 enforce a one-minute minimum alarm delay. */
export const MIN_ALARM_DELAY_MS = 60_000;

export interface RetryScheduleInput {
  readonly nowMs: number;
  readonly linked: boolean;
  readonly queue: readonly SyncEntry[];
  readonly pendingRevocations: number;
}

/**
 * Derive the next one-shot worker wakeup from durable work. Signed-out game
 * entries wait for the next link, while credential revocations continue even
 * after the local session has been forgotten.
 */
export function nextRetryAlarmAt(input: RetryScheduleInput): number | null {
  let earliest = input.pendingRevocations > 0 ? input.nowMs + REVOCATION_RETRY_MS : Infinity;
  if (input.linked) {
    for (const entry of input.queue) earliest = Math.min(earliest, entry.nextAttemptAtMs);
  }
  if (earliest === Infinity) return null;
  return Math.max(earliest, input.nowMs + MIN_ALARM_DELAY_MS);
}
