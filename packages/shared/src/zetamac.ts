import {
  operandRangeSchema,
  zetamacSettingsSchema,
  type OperandRange,
  type ZetamacSettings,
} from './schemas';

/** Durations (seconds) whose default-config games rank on leaderboards. */
export const RANKABLE_DURATIONS = [30, 60, 120] as const;

/** One of the leaderboard-eligible game durations in seconds: 30, 60, or 120. */
export type RankableDuration = (typeof RANKABLE_DURATIONS)[number];

/** Matches the captured settings form under apps/extension/test/fixtures. */
export const ZETAMAC_DEFAULT_SETTINGS: ZetamacSettings = {
  addEnabled: true,
  addLeft: { min: 2, max: 100 },
  addRight: { min: 2, max: 100 },
  subEnabled: true,
  mulEnabled: true,
  mulLeft: { min: 2, max: 12 },
  mulRight: { min: 2, max: 100 },
  divEnabled: true,
  durationSeconds: 120,
};

function pair(left: OperandRange, right: OperandRange): string {
  return `${String(left.min)}-${String(left.max)}x${String(right.min)}-${String(right.max)}`;
}

const defaults = ZETAMAC_DEFAULT_SETTINGS;
const defaultAdd = pair(defaults.addLeft, defaults.addRight);
const defaultMul = pair(defaults.mulLeft, defaults.mulRight);

// A reverse operation uses its forward operation's ranges. Keep the existing
// on/off keys unless they would discard a custom subtraction or division range.
function reverseKey(enabled: boolean, forward: boolean, ranges: string, standard: string): string {
  if (!enabled) return 'off';
  return forward || ranges === standard ? 'on' : ranges;
}

export function fingerprint(settings: ZetamacSettings): string {
  const add = pair(settings.addLeft, settings.addRight);
  const mul = pair(settings.mulLeft, settings.mulRight);
  return [
    `add:${settings.addEnabled ? add : 'off'}`,
    `sub:${reverseKey(settings.subEnabled, settings.addEnabled, add, defaultAdd)}`,
    `mul:${settings.mulEnabled ? mul : 'off'}`,
    `div:${reverseKey(settings.divEnabled, settings.mulEnabled, mul, defaultMul)}`,
    `t:${String(settings.durationSeconds)}`,
  ].join('|');
}

function parseRange(value: string): OperandRange | null {
  const match = /^(-?\d+)-(-?\d+)$/.exec(value);
  if (match === null) return null;
  const result = operandRangeSchema.safeParse({ min: Number(match[1]), max: Number(match[2]) });
  return result.success ? result.data : null;
}

function parsePair(value: string | undefined) {
  const [first, second, extra] = value?.split('x') ?? [];
  if (first === undefined || second === undefined || extra !== undefined) return null;
  const left = parseRange(first);
  const right = parseRange(second);
  return left !== null && right !== null ? { left, right } : null;
}

/** Read old and new history keys without passing invalid bounds into storage. */
export function settingsFromFingerprint(key: string): ZetamacSettings {
  const segments = new Map<string, string>();
  for (const part of key.split('|')) {
    const colon = part.indexOf(':');
    if (colon > 0) segments.set(part.slice(0, colon), part.slice(colon + 1));
  }
  const add = parsePair(segments.get('add'));
  const sub = parsePair(segments.get('sub'));
  const mul = parsePair(segments.get('mul'));
  const div = parsePair(segments.get('div'));
  const sumRanges = add ?? sub;
  const productRanges = mul ?? div;
  const duration = zetamacSettingsSchema.shape.durationSeconds.safeParse(Number(segments.get('t')));

  return {
    addEnabled: add !== null,
    addLeft: sumRanges?.left ?? defaults.addLeft,
    addRight: sumRanges?.right ?? defaults.addRight,
    subEnabled: segments.get('sub') === 'on' || sub !== null,
    mulEnabled: mul !== null,
    mulLeft: productRanges?.left ?? defaults.mulLeft,
    mulRight: productRanges?.right ?? defaults.mulRight,
    divEnabled: segments.get('div') === 'on' || div !== null,
    durationSeconds: duration.success ? duration.data : defaults.durationSeconds,
  };
}

/**
 * The leaderboard duration this game qualifies for, or null if any
 * operation/range differs from Zetamac defaults or the duration is not
 * 30/60/120.
 */
export function rankableDuration(settings: ZetamacSettings): RankableDuration | null {
  const atDefaultDuration = {
    ...settings,
    durationSeconds: ZETAMAC_DEFAULT_SETTINGS.durationSeconds,
  };
  if (fingerprint(atDefaultDuration) !== fingerprint(ZETAMAC_DEFAULT_SETTINGS)) return null;
  const matched = RANKABLE_DURATIONS.find((duration) => duration === settings.durationSeconds);
  return matched ?? null;
}
