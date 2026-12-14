import { browser, defineContentScript } from '#imports';

import { type GameRecord } from '@zetalog/shared';

import {
  CAPTURE_MOUNT_TYPE,
  CAPTURE_PORT_NAME,
  capturePortResponseSchema,
  type BgRequest,
  type BgResponse,
  type CaptureRequest,
} from '../lib/messages.js';
import { startCapture } from '../lib/wiring.js';

export default defineContentScript({
  matches: ['https://arithmetic.zetamac.com/*'],
  // Give Chrome time to start the worker while the game page loads.
  runAt: 'document_start',
  main() {
    if (!/^\/game\/?$/.test(window.location.pathname)) return;

    let capturePort: ReturnType<typeof browser.runtime.connect> | null = null;
    let captureReady = false;
    let recorderMounted = false;
    const pendingCaptures: CaptureRequest[] = [];

    function sendMount(port: NonNullable<typeof capturePort>): void {
      if (!recorderMounted) return;
      try {
        port.postMessage({ type: CAPTURE_MOUNT_TYPE });
      } catch {
        // `onDisconnect` resets the channel; the next record reconnects it.
      }
    }

    function flushCaptures(port: NonNullable<typeof capturePort>): void {
      if (!captureReady || capturePort !== port) return;
      while (pendingCaptures.length > 0) {
        const request = pendingCaptures[0];
        if (request === undefined) return;
        try {
          port.postMessage(request);
          pendingCaptures.shift();
        } catch {
          captureReady = false;
          return;
        }
      }
    }

    function connectCapturePort(): NonNullable<typeof capturePort> {
      const port = browser.runtime.connect({ name: CAPTURE_PORT_NAME });
      capturePort = port;
      captureReady = false;
      port.onMessage.addListener((message) => {
        if (capturePort !== port || !capturePortResponseSchema.safeParse(message).success) return;
        captureReady = true;
        flushCaptures(port);
      });
      port.onDisconnect.addListener(() => {
        if (capturePort === port) {
          capturePort = null;
          captureReady = false;
        }
      });
      sendMount(port);
      return port;
    }

    // Records stay buffered until the background acknowledges a validated
    // channel. If Chrome idles the worker during a long pause, the next record
    // reconnects and re-announces the mounted recorder.
    function postCapture(request: CaptureRequest): void {
      pendingCaptures.push(request);
      if (capturePort === null) {
        try {
          connectCapturePort();
        } catch {
          // Retain the queue for the next checkpoint.
        }
        return;
      }
      flushCaptures(capturePort);
    }

    try {
      connectCapturePort();
    } catch {
      capturePort = null;
    }

    let challenge: BgResponse['challenge'];
    void browser.runtime
      .sendMessage({ type: 'zl-start-challenge' } satisfies BgRequest)
      .then((response: unknown) => {
        const parsed = response as BgResponse | undefined;
        if (parsed?.ok === true && parsed.challenge !== undefined) challenge = parsed.challenge;
      })
      .catch(() => undefined);

    const beginCapture = (): void => {
      startCapture({
        document,
        window,
        clock: {
          now: () => performance.now(),
          wallClock: () => Date.now(),
          uuid: () => crypto.randomUUID(),
        },
        hooks: {
          onCheckpoint: (record) => {
            postCapture({ type: 'zl-checkpoint-game', record });
          },
          onGameComplete: (record) => {
            const bound: GameRecord =
              challenge === undefined ? record : { ...record, evidence: challenge };
            postCapture({ type: 'zl-save-game', record: bound });
          },
          onCaptureFailed: (record) => {
            postCapture({ type: 'zl-save-capture-failed', record });
          },
        },
      });
      recorderMounted = true;
      if (capturePort === null) {
        try {
          connectCapturePort();
        } catch {
          // The first record will retry the connection.
        }
      } else {
        sendMount(capturePort);
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', beginCapture, { once: true });
    } else {
      beginCapture();
    }
  },
});
