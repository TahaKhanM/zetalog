import { ZETAMAC_DEFAULT_SETTINGS, type GameRecord, type ZetamacSettings } from '@zetalog/shared';

import { createRecorder } from './recorder.js';
import { gameElements, settingsScript } from './selectors.js';
import { parseGameSettings } from './settings.js';

export interface CaptureClock {
  // Measure solve times with a monotonic clock. Only the game start needs a calendar date.
  readonly now: () => number;
  readonly wallClock: () => number;
  readonly uuid: () => string;
}

export interface CaptureHooks {
  readonly onCheckpoint?: (record: GameRecord) => void;
  readonly onGameComplete: (record: GameRecord) => void;
  readonly onCaptureFailed: (record: GameRecord) => void;
}

export interface CaptureEnv {
  readonly document: Document;
  readonly window: Window;
  readonly clock: CaptureClock;
  readonly hooks: CaptureHooks;
}

export interface CaptureHandle {
  // Detach without committing a partial game.
  readonly stop: () => void;
}

const NOOP_HANDLE: CaptureHandle = { stop: () => undefined };

function readScore(text: string): number | null {
  const match = /(\d+)/.exec(text);
  return match?.[1] === undefined ? null : Number(match[1]);
}

export function startCapture(env: CaptureEnv): CaptureHandle {
  const { document: doc, window: win, clock, hooks } = env;

  function failCapture(settings: ZetamacSettings): CaptureHandle {
    hooks.onCaptureFailed({
      id: clock.uuid(),
      startedAtMs: clock.wallClock(),
      playedMs: 0,
      settings,
      events: [],
      claimedScore: 0,
    });
    return NOOP_HANDLE;
  }

  const script = settingsScript(doc);
  if (script === undefined) return failCapture(ZETAMAC_DEFAULT_SETTINGS);

  const settings = parseGameSettings(script);
  if (!settings.ok) return failCapture(ZETAMAC_DEFAULT_SETTINGS);

  const elements = gameElements(doc);
  if (!elements) return failCapture(settings.value);
  const { gameRoot, problemEl, answerEl, scoreEl } = elements;

  const startPerf = clock.now();
  const at = (): number => clock.now() - startPerf;
  const recorder = createRecorder({
    settings: settings.value,
    startedAtMs: clock.wallClock(),
    id: clock.uuid(),
  });

  let lastScore = readScore(scoreEl.textContent) ?? 0;
  let lastProblem = problemEl.textContent.trim();
  if (lastProblem.length > 0) recorder.problemShown(lastProblem, at());

  let finished = false;
  let hasActivityCheckpoint = false;

  // The page clears a correct value synchronously in its target handler.
  // Read it in the capture phase before that handler runs.
  const onInput = (event: Event): void => {
    if (event.target !== answerEl) return;
    recorder.inputChanged(answerEl.value, at());
    // A player can leave before the first score change reaches the observer.
    if (!hasActivityCheckpoint) {
      hasActivityCheckpoint = true;
      hooks.onCheckpoint?.(recorder.snapshot(at()));
    }
  };

  function readProgress(): boolean {
    // Credit the answer before advancing to the next problem.
    const nextScore = readScore(scoreEl.textContent);
    const accepted = nextScore !== null && nextScore > lastScore;
    if (accepted) {
      recorder.scoreIncremented(at());
      lastScore = nextScore;
    }
    // An accepted answer advances the game even when the next problem is identical.
    const nextProblem = problemEl.textContent.trim();
    if (nextProblem.length > 0 && (accepted || nextProblem !== lastProblem)) {
      recorder.problemShown(nextProblem, at());
      lastProblem = nextProblem;
    }
    return accepted;
  }

  const observer = new MutationObserver(() => {
    if (finished) return;
    if (readProgress()) hooks.onCheckpoint?.(recorder.snapshot(at()));
    if (answerEl.disabled) finish();
  });

  function teardown(): void {
    observer.disconnect();
    doc.removeEventListener('input', onInput, true);
    win.removeEventListener('pagehide', onPageHide);
  }

  function finish(): void {
    if (finished) return;
    finished = true;
    teardown();
    hooks.onGameComplete(recorder.finish(at()));
  }

  function onPageHide(event: PageTransitionEvent): void {
    // Restoring a cached page resumes this observer and the same game.
    if (event.persisted || finished) return;
    // Navigation can precede the observer callback for the final answer.
    readProgress();
    finish();
  }

  doc.addEventListener('input', onInput, true);
  win.addEventListener('pagehide', onPageHide);
  observer.observe(gameRoot, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled'],
  });

  return {
    stop: () => {
      if (finished) return;
      finished = true;
      teardown();
    },
  };
}
