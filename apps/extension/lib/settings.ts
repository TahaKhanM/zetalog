import {
  ZETAMAC_DEFAULT_SETTINGS,
  err,
  ok,
  zetamacSettingsSchema,
  type OperandRange,
  type Result,
  type ZetamacSettings,
} from '@zetalog/shared';
import { z } from 'zod';

/** Why a game page's embedded settings could not be turned into `ZetamacSettings`. */
export interface SettingsParseError {
  readonly reason: 'no-init-call' | 'malformed-json' | 'invalid-shape' | 'missing-ranges';
  /** Human-readable diagnostic, surfaced only in logs / `capture_failed` records. */
  readonly detail?: string;
}

// Zetamac omits the duration for a default 120-second game.
const rawSettingsSchema = z.object({
  add: z.boolean(),
  sub: z.boolean(),
  mul: z.boolean(),
  div: z.boolean(),
  add_left_min: z.number().optional(),
  add_left_max: z.number().optional(),
  add_right_min: z.number().optional(),
  add_right_max: z.number().optional(),
  mul_left_min: z.number().optional(),
  mul_left_max: z.number().optional(),
  mul_right_min: z.number().optional(),
  mul_right_max: z.number().optional(),
  duration: z.number().optional(),
});

type RawSettings = z.infer<typeof rawSettingsSchema>;

/** Matches `init({ ...flat object... })`; the settings object is never nested. */
const INIT_CALL_PATTERN = /init\(\s*(\{[^{}]*\})\s*\)/u;

function settingsError<T>(
  reason: SettingsParseError['reason'],
  detail?: string,
): Result<T, SettingsParseError> {
  return err(detail === undefined ? { reason } : { reason, detail });
}

// Subtraction and division use the same bounds as their forward operations.
function ranges(
  raw: RawSettings,
  op: 'add' | 'mul',
): { left: OperandRange; right: OperandRange } | null {
  const enabled = op === 'add' ? raw.add || raw.sub : raw.mul || raw.div;
  if (!enabled) {
    return {
      left: ZETAMAC_DEFAULT_SETTINGS[`${op}Left`],
      right: ZETAMAC_DEFAULT_SETTINGS[`${op}Right`],
    };
  }
  const leftMin = raw[`${op}_left_min`];
  const leftMax = raw[`${op}_left_max`];
  const rightMin = raw[`${op}_right_min`];
  const rightMax = raw[`${op}_right_max`];
  if (
    leftMin === undefined ||
    leftMax === undefined ||
    rightMin === undefined ||
    rightMax === undefined
  )
    return null;
  return { left: { min: leftMin, max: leftMax }, right: { min: rightMin, max: rightMax } };
}

function toSettings(raw: RawSettings): Result<ZetamacSettings, SettingsParseError> {
  const add = ranges(raw, 'add');
  const mul = ranges(raw, 'mul');
  if (!add || !mul) return settingsError('missing-ranges');

  const candidate = {
    addEnabled: raw.add,
    addLeft: add.left,
    addRight: add.right,
    subEnabled: raw.sub,
    mulEnabled: raw.mul,
    mulLeft: mul.left,
    mulRight: mul.right,
    divEnabled: raw.div,
    durationSeconds: raw.duration ?? ZETAMAC_DEFAULT_SETTINGS.durationSeconds,
  };

  const validated = zetamacSettingsSchema.safeParse(candidate);
  if (!validated.success) return settingsError('invalid-shape', validated.error.message);
  return ok(validated.data);
}

export function parseGameSettings(scriptText: string): Result<ZetamacSettings, SettingsParseError> {
  const match = INIT_CALL_PATTERN.exec(scriptText);
  const json = match?.[1];
  if (json === undefined) return settingsError('no-init-call');

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    return settingsError('malformed-json', String(error));
  }

  const raw = rawSettingsSchema.safeParse(parsed);
  if (!raw.success) return settingsError('invalid-shape', raw.error.message);

  return toSettings(raw.data);
}
