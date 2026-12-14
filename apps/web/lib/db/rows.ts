import { gameEventSchema, RANKABLE_DURATIONS } from '@zetalog/shared';
import { z } from 'zod';

import { leaderboardBadgeIdSchema } from '../leaderboard-badge';

/** The three leaderboard-eligible durations, as stored in `rankable_duration`. */
const rankableDurationSchema = z.literal(RANKABLE_DURATIONS);

/** `game_status` enum. `user_removed` is a soft delete — never a hard delete. */
export const gameStatusSchema = z.enum(['accepted', 'quarantined', 'rejected', 'user_removed']);
export type GameStatus = z.infer<typeof gameStatusSchema>;

/** One structural-integrity violation, as recorded by `judge` (mirrors ConsistencyViolation). */
const consistencyViolationSchema = z.object({
  rule: z.enum([
    'non-monotonic-timestamps',
    'exceeds-duration',
    'claimed-score-mismatch',
    'event-anomalies',
  ]),
  detail: z.string(),
});

/** One physiological-plausibility flag, as recorded by `judge` (mirrors PhysiologyFlag). */
const physiologyFlagSchema = z.object({
  rule: z.enum(['answer-floor', 'cadence-uniformity', 'entry-burst']),
  detail: z.string(),
});

/** One hard problem-stream impossibility, as recorded by `judge` (mirrors ProblemViolation). */
const problemViolationSchema = z.object({
  rule: z.enum(['range-nonconforming']),
  detail: z.string(),
});

/** One statistical problem-stream flag, as recorded by `judge` (mirrors ProblemFlag). */
const problemFlagSchema = z.object({
  rule: z.enum(['operation-mix', 'operand-marginal', 'low-entropy', 'problem-switch']),
  detail: z.string(),
});

// Older verdicts predate the problem checks, so both lists default to empty.
export const storedValidationSchema = z.object({
  outcome: z.enum(['accepted', 'quarantined', 'rejected']),
  serverScore: z.number().int().nonnegative(),
  violations: z.array(consistencyViolationSchema),
  flags: z.array(physiologyFlagSchema),
  historyFlag: z.enum(['pb-jump']).nullable(),
  problemViolations: z.array(problemViolationSchema).default([]),
  problemFlags: z.array(problemFlagSchema).default([]),
});
export type StoredValidation = z.infer<typeof storedValidationSchema>;

/** A row of the `leaderboard_entries` view: one (user, duration) best. */
export const leaderboardEntrySchema = z.object({
  user_id: z.uuid(),
  display_name: z.string(),
  duration: rankableDurationSchema,
  best_score: z.number().int().nonnegative(),
  games_counted: z.number().int().nonnegative(),
  /** NULL unless the profile's `uni_verified_at` is set (view hides it otherwise). */
  university_name: z.string().nullable(),
  university_slug: z.string().nullable(),
  /** Service-managed exceptional badge; ordinary profiles always return NULL. */
  leaderboard_badge: leaderboardBadgeIdSchema.nullable(),
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

/** A `games` row, including the telemetry event stream and validation verdict. */
export const gameRowSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  client_game_id: z.uuid(),
  played_at: z.string(),
  received_at: z.string(),
  settings_fingerprint: z.string(),
  rankable_duration: rankableDurationSchema.nullable(),
  claimed_score: z.number().int().nonnegative(),
  server_score: z.number().int().nonnegative(),
  status: gameStatusSchema,
  telemetry: z.array(gameEventSchema),
  validation: storedValidationSchema,
});
export type GameRow = z.infer<typeof gameRowSchema>;

export const backfillGameRowSchema = gameRowSchema.omit({
  id: true,
  user_id: true,
  received_at: true,
  telemetry: true,
  validation: true,
});

export type AdminGameRow = GameRow & { display_name: string | null };

/** A `profiles` row. `display_name` is null until the user completes onboarding. */
export const profileRowSchema = z.object({
  id: z.uuid(),
  display_name: z.string().nullable(),
  university_id: z.uuid().nullable(),
  uni_verified_at: z.string().nullable(),
  is_admin: z.boolean(),
  created_at: z.string(),
  /** The user chose "not at a university"; the UI stops offering the badge flow. */
  independent: z.boolean(),
  /** The user opted out of the public leaderboards; their scores stay private. */
  leaderboard_opt_out: z.boolean(),
  /** Service-managed and not writable through the profile API. */
  leaderboard_badge: leaderboardBadgeIdSchema.nullable(),
});
export type ProfileRow = z.infer<typeof profileRowSchema>;

/** A `universities` reference row. */
export const universityRowSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  domains: z.array(z.string()),
  country: z.enum(['GB', 'US']),
});
export type UniversityRow = z.infer<typeof universityRowSchema>;
