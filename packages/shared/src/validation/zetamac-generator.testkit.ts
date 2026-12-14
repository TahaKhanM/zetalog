// Seeded model of the operation and operand draws used by arithmetic.zetamac.com.
import { parseProblem, solve, type Operator } from '../problems';
import { ZETAMAC_DEFAULT_SETTINGS } from '../zetamac';
import type { GameEvent, GameRecord, ZetamacSettings } from '../schemas';

/** A seeded 32-bit PRNG (mulberry32); returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rand(rng: () => number, n: number): number {
  return Math.floor(rng() * n);
}

function randInt(rng: () => number, range: { min: number; max: number }): number {
  return range.min + rand(rng, range.max - range.min + 1);
}

/** One generated problem: the glyph text the page would display, plus its answer. */
export interface GeneratedProblem {
  readonly pretty: string;
  readonly answer: number;
  readonly op: Operator;
}

function pgAdd(settings: ZetamacSettings, rng: () => number): GeneratedProblem {
  const left = randInt(rng, settings.addLeft);
  const right = randInt(rng, settings.addRight);
  return { pretty: `${String(left)} + ${String(right)}`, answer: left + right, op: '+' };
}

function pgSub(settings: ZetamacSettings, rng: () => number): GeneratedProblem {
  const first = randInt(rng, settings.addLeft);
  const second = randInt(rng, settings.addRight);
  const left = first + second;
  const right = first;
  return { pretty: `${String(left)} – ${String(right)}`, answer: second, op: '-' };
}

function pgMul(settings: ZetamacSettings, rng: () => number): GeneratedProblem {
  const left = randInt(rng, settings.mulLeft);
  const right = randInt(rng, settings.mulRight);
  return { pretty: `${String(left)} × ${String(right)}`, answer: left * right, op: '*' };
}

function pgDiv(settings: ZetamacSettings, rng: () => number): GeneratedProblem | null {
  const first = randInt(rng, settings.mulLeft);
  const second = randInt(rng, settings.mulRight);
  if (first === 0) return null;
  const left = first * second;
  const right = first;
  return { pretty: `${String(left)} ÷ ${String(right)}`, answer: second, op: '/' };
}

type Generator = (settings: ZetamacSettings, rng: () => number) => GeneratedProblem | null;

function enabledGenerators(settings: ZetamacSettings): readonly Generator[] {
  const pgs: Generator[] = [];
  if (settings.addEnabled) pgs.push(pgAdd);
  if (settings.subEnabled) pgs.push(pgSub);
  if (settings.mulEnabled) pgs.push(pgMul);
  if (settings.divEnabled && (settings.mulLeft.min !== 0 || settings.mulLeft.max !== 0))
    pgs.push(pgDiv);
  return pgs;
}

export function nextProblem(
  settings: ZetamacSettings,
  rng: () => number,
  pgs: readonly Generator[] = enabledGenerators(settings),
): GeneratedProblem {
  if (pgs.length === 0) throw new RangeError('No playable operations');
  for (let attempt = 0; attempt < 100; attempt++) {
    const gen = pgs[rand(rng, pgs.length)];
    const problem = gen === undefined ? null : gen(settings, rng);
    if (problem !== null) return problem;
  }
  throw new Error('The generator repeatedly drew a zero divisor');
}

/** Options for {@link simulateGame}. */
export interface SimulateOptions {
  /** Number of problems solved in the game. */
  readonly count: number;
  /** The claimed duration; the game is laid out to end within this window. */
  readonly durationSeconds: 30 | 60 | 120;
}

/**
 * Build a full {@link GameRecord} of legitimate play: `count` generator-drawn
 * problems, each solved at a human, jittered pace and typed digit-by-digit
 * (no entry bursts), with monotonically increasing timestamps that finish
 * inside the duration window.
 */
export function simulateGame(
  settings: ZetamacSettings,
  rng: () => number,
  options: SimulateOptions,
): GameRecord {
  const { count, durationSeconds } = options;
  const windowMs = durationSeconds * 1000;
  // Average slice per problem, held below the window with headroom so jitter
  // never overruns; floored well above the 250ms human solve floor.
  const slice = Math.max(600, Math.floor((windowMs * 0.9) / Math.max(count, 1)));
  const events: GameEvent[] = [];
  let at = 0;

  const generators = enabledGenerators(settings);
  for (let i = 0; i < count; i += 1) {
    const problem = nextProblem(settings, rng, generators);
    events.push({ kind: 'problem', at, text: problem.pretty });

    const digits = String(problem.answer);
    // Reserve the front ~40% of the slice as think time before the first key,
    // then type each digit with a jittered inter-key interval.
    const thinkMs = 200 + Math.floor(rng() * (slice * 0.4));
    at += thinkMs;
    let typed = '';
    for (const digit of digits) {
      typed += digit;
      events.push({ kind: 'input', at, value: typed });
      at += 90 + Math.floor(rng() * 220);
    }
    events.push({ kind: 'accepted', at, answer: problem.answer });
    // Gap to the next problem: the remainder of the slice, jittered.
    at += 120 + Math.floor(rng() * 260);
  }

  return {
    id: '5f0f1f7a-3c1e-4b2f-9d4a-8a4a0f9b2c3d',
    startedAtMs: 1_750_000_000_000,
    playedMs: windowMs,
    settings,
    events,
    claimedScore: count,
  };
}

// Use varied intervals so tests of the arithmetic rules do not trigger timing flags.
export function recordFromTexts(
  texts: readonly string[],
  settings: ZetamacSettings = ZETAMAC_DEFAULT_SETTINGS,
): GameRecord {
  const events: GameEvent[] = [];
  let at = 0;
  texts.forEach((text, index) => {
    events.push({ kind: 'problem', at, text });
    const parsed = parseProblem(text);
    const answer = parsed.ok ? solve(parsed.value) : 0;
    at += 700 + ((index * 137) % 500); // varied think time, always > floor
    let typed = '';
    for (const digit of String(answer)) {
      typed += digit;
      events.push({ kind: 'input', at, value: typed });
      at += 150 + ((index * 53) % 160); // varied inter-key cadence
    }
    events.push({ kind: 'accepted', at, answer });
    at += 300 + ((index * 91) % 200);
  });
  return {
    id: '5f0f1f7a-3c1e-4b2f-9d4a-8a4a0f9b2c3d',
    startedAtMs: 1_750_000_000_000,
    playedMs: settings.durationSeconds * 1000,
    settings,
    events,
    claimedScore: texts.length,
  };
}

export function easyOperandTexts(): string[] {
  const texts: string[] = [];
  for (let k = 2; k <= 16; k += 1) texts.push(`2 + ${String(k)}`);
  for (let k = 4; k <= 18; k += 1) texts.push(`${String(k)} – 2`);
  for (let k = 2; k <= 16; k += 1) texts.push(`2 × ${String(k)}`);
  for (let k = 2; k <= 16; k += 1) texts.push(`${String(2 * k)} ÷ 2`);
  return texts;
}
