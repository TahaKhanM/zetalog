import { gameRecordSchema, recomputeScore, type GameRecord } from '@zetalog/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { mountGamePage } from '../test/fixtures.js';
import { startCapture, type CaptureClock, type CaptureHooks } from './wiring.js';

/** A settable monotonic clock plus fixed wall-clock/uuid, injected into the capture. */
function makeClock(): { clock: CaptureClock; set: (ms: number) => void } {
  const state = { t: 0 };
  return {
    clock: {
      now: () => state.t,
      wallClock: () => 1_700_000_000_000,
      uuid: () => '22222222-2222-4222-8222-222222222222',
    },
    set: (ms: number) => {
      state.t = ms;
    },
  };
}

function makeHooks(): {
  hooks: CaptureHooks;
  checkpoints: GameRecord[];
  completed: GameRecord[];
  failed: GameRecord[];
} {
  const checkpoints: GameRecord[] = [];
  const completed: GameRecord[] = [];
  const failed: GameRecord[] = [];
  return {
    hooks: {
      onCheckpoint: (record) => checkpoints.push(record),
      onGameComplete: (record) => completed.push(record),
      onCaptureFailed: (record) => failed.push(record),
    },
    checkpoints,
    completed,
    failed,
  };
}

/** Wait for MutationObserver callbacks (microtasks) to run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function problemEl(): HTMLElement {
  const found = document.querySelector<HTMLElement>('#game span.problem');
  if (found === null) throw new Error('missing problem span');
  return found;
}
function answerEl(): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>('#game input.answer');
  if (found === null) throw new Error('missing answer input');
  return found;
}
function scoreEl(): HTMLElement {
  const found = document.querySelector<HTMLElement>('#game > span.correct');
  if (found === null) throw new Error('missing score span');
  return found;
}

/** Simulate the player typing an answer that Zetamac accepts. */
function typeAnswer(value: string): void {
  const input = answerEl();
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Simulate Zetamac advancing to the next problem after a correct answer. */
function advance(nextProblem: string, newScore: number): void {
  problemEl().textContent = nextProblem;
  answerEl().value = '';
  scoreEl().textContent = `Score: ${String(newScore)}`;
}

describe('startCapture — a full clean game', () => {
  beforeEach(() => {
    mountGamePage();
    problemEl().textContent = '34 + 66';
  });

  it.each([
    ['20 + 5', '25'],
    ['34 + 66', '100'],
  ])('records two solves when the next problem is %s', async (problem, answer) => {
    const { clock, set } = makeClock();
    const { hooks, completed, failed } = makeHooks();
    startCapture({ document, window, clock, hooks });

    set(900);
    typeAnswer('100');
    advance(problem, 1);
    await flush();
    set(1500);
    typeAnswer(answer);
    advance('9 + 9', 2);
    await flush();
    set(2000);
    answerEl().disabled = true;
    await flush();

    expect(failed).toHaveLength(0);
    expect(completed).toHaveLength(1);
    const record = gameRecordSchema.parse(completed[0]);
    expect(record).toMatchObject({
      claimedScore: 2,
      playedMs: 2000,
      startedAtMs: 1_700_000_000_000,
      id: '22222222-2222-4222-8222-222222222222',
    });
    expect(record.events.map((e) => e.kind)).toEqual([
      'problem',
      'input',
      'accepted',
      'problem',
      'input',
      'accepted',
      'problem',
    ]);
    expect(record.events[2]).toMatchObject({ answer: 100 });
    expect(recomputeScore(record.events)).toMatchObject({ score: 2, anomalies: [] });
  });

  it('does not save twice when disabled fires more than once', async () => {
    const { clock } = makeClock();
    const { hooks, completed } = makeHooks();
    startCapture({ document, window, clock, hooks });

    answerEl().disabled = true;
    await flush();
    answerEl().removeAttribute('disabled');
    answerEl().disabled = true;
    await flush();

    expect(completed).toHaveLength(1);
  });
});

describe('startCapture — page handler clears the input on accept (real Zetamac behaviour)', () => {
  beforeEach(() => {
    mountGamePage();
    problemEl().textContent = '34 + 66';
  });

  it('still snapshots the accepting keystroke when the page clears the field synchronously', async () => {
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();

    // The page clears a correct answer before a later target listener could read it.
    const input = answerEl();
    input.addEventListener('input', () => {
      if (input.value.trim() === '100') {
        problemEl().textContent = '20 + 5';
        input.value = '';
        scoreEl().textContent = 'Score: 1';
      }
    });

    startCapture({ document, window, clock, hooks });

    set(900);
    typeAnswer('100');
    await flush();

    set(1200);
    answerEl().disabled = true;
    await flush();

    const record = completed[0];
    if (record === undefined) throw new Error('no record');
    const accepted = record.events.find((e) => e.kind === 'accepted');
    expect(accepted?.answer).toBe(100);
    const recomputed = recomputeScore(record.events);
    expect(recomputed.score).toBe(1);
    expect(recomputed.anomalies).toEqual([]);
  });
});

describe('startCapture — first problem arriving after start', () => {
  beforeEach(() => {
    mountGamePage();
    // Leave the problem span empty, as it is before init() paints the first problem.
  });

  it('captures the first problem from a mutation when the span starts empty', async () => {
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();
    startCapture({ document, window, clock, hooks });

    set(50);
    problemEl().textContent = '34 + 66';
    await flush();

    set(900);
    typeAnswer('100');
    advance('20 + 5', 1);
    await flush();

    set(1000);
    answerEl().disabled = true;
    await flush();

    const record = completed[0];
    if (record === undefined) throw new Error('no record');
    expect(record.events[0]).toEqual({ kind: 'problem', at: 50, text: '34 + 66' });
    expect(record.claimedScore).toBe(1);
  });
});

describe('startCapture — resilient score reading', () => {
  beforeEach(() => {
    mountGamePage();
    problemEl().textContent = '34 + 66';
  });

  it('treats a non-numeric starting score as zero and still counts solves', async () => {
    scoreEl().textContent = 'Score:'; // no digits yet
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();
    startCapture({ document, window, clock, hooks });

    set(900);
    typeAnswer('100');
    advance('20 + 5', 1);
    await flush();

    set(1000);
    answerEl().disabled = true;
    await flush();

    expect(completed[0]?.claimedScore).toBe(1);
  });
});

describe('startCapture — stop()', () => {
  beforeEach(() => {
    mountGamePage();
    problemEl().textContent = '34 + 66';
  });

  it('detaches without saving and ignores later game events', async () => {
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();
    const handle = startCapture({ document, window, clock, hooks });

    handle.stop();
    handle.stop(); // idempotent

    set(900);
    typeAnswer('100');
    advance('20 + 5', 1);
    answerEl().disabled = true;
    await flush();

    expect(completed).toHaveLength(0);
  });
});

describe('startCapture — mid-game exit', () => {
  beforeEach(() => {
    mountGamePage();
    problemEl().textContent = '34 + 66';
  });

  it('includes a final solve when navigation beats the mutation observer', async () => {
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();
    startCapture({ document, window, clock, hooks });
    set(700);
    typeAnswer('100');
    advance('20 + 5', 1);
    set(1200);
    window.dispatchEvent(new Event('pagehide'));
    await flush();

    expect(completed).toHaveLength(1);
    const record = gameRecordSchema.parse(completed[0]);
    expect(record).toMatchObject({ claimedScore: 1, playedMs: 1200 });
    expect(recomputeScore(record.events).score).toBe(1);
  });

  it('checkpoints the first input before an immediate navigation can cancel capture', () => {
    const { clock, set } = makeClock();
    const { hooks, checkpoints } = makeHooks();
    const handle = startCapture({ document, window, clock, hooks });

    problemEl().dispatchEvent(new Event('input', { bubbles: true }));
    set(700);
    typeAnswer('100');

    handle.stop();
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]?.events.map((event) => event.kind)).toEqual(['problem', 'input']);
    expect(checkpoints[0]?.playedMs).toBe(700);
  });

  it('keeps capture alive across a BFCache pagehide', async () => {
    const { clock, set } = makeClock();
    const { hooks, completed } = makeHooks();
    startCapture({ document, window, clock, hooks });

    const pagehide = new Event('pagehide') as PageTransitionEvent;
    Object.defineProperty(pagehide, 'persisted', { value: true });
    window.dispatchEvent(pagehide);

    set(700);
    typeAnswer('100');
    advance('20 + 5', 1);
    await flush();
    set(2000);
    answerEl().disabled = true;
    await flush();

    expect(completed).toHaveLength(1);
    expect(completed[0]?.claimedScore).toBe(1);
  });
});

describe('startCapture — capture failures', () => {
  it.each([
    ['missing game', () => document.querySelector('#game')?.remove()],
    [
      'missing problem',
      () => {
        problemEl().remove();
      },
    ],
    [
      'missing answer',
      () => {
        answerEl().remove();
      },
    ],
    ['missing timer', () => document.querySelector('#game .left')?.remove()],
    ['missing module', () => document.querySelector('script[type="module"]')?.remove()],
    [
      'missing score',
      () => {
        scoreEl().remove();
      },
    ],
    [
      'malformed settings',
      () => {
        const script = document.querySelector('script[type="module"]');
        if (script) script.textContent = 'init({not valid json})';
      },
    ],
  ] as const)('reports a capture failure for %s', (_, invalidate) => {
    mountGamePage();
    invalidate();
    const { clock } = makeClock();
    const { hooks, completed, failed } = makeHooks();
    startCapture({ document, window, clock, hooks }).stop();
    expect(completed).toHaveLength(0);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.events).toEqual([]);
  });
});
