import { browser, defineBackground } from '#imports';

import { authForAccount, createApiClient } from '../lib/api.js';
import { createAuthController, type FetchLike } from '../lib/auth.js';
import { remoteGameToStored } from '../lib/backfill.js';
import { WEB_APP_URL } from '../lib/endpoints.js';
import {
  bgRequestSchema,
  CAPTURE_PORT_NAME,
  CAPTURE_READY_TYPE,
  capturePortRequestSchema,
  type BgRequest,
  type BgResponse,
  type CaptureRequest,
} from '../lib/messages.js';
import { createSerialQueue, singleFlight } from '../lib/single-flight.js';
import { createPendingRevocationStore } from '../lib/pending-revocations.js';
import { nextRetryAlarmAt } from '../lib/retry-scheduler.js';
import { createStore } from '../lib/store.js';
import { createSyncQueueStore, drainSync } from '../lib/sync.js';

const RETRY_ALARM = 'zl-sync-retry';

const captureMethods = {
  'zl-save-game': 'saveGame',
  'zl-checkpoint-game': 'checkpointGame',
  'zl-save-capture-failed': 'saveCaptureFailed',
} as const;

const httpFetch: FetchLike = (url, init) => fetch(url, init);

export default defineBackground(() => {
  const area = browser.storage.local;
  // Content scripts communicate through validated background channels; they
  // do not need direct access to credentials or recorded telemetry.
  void area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined);
  const store = createStore(area);
  const auth = createAuthController(area, {
    fetch: httpFetch,
    identity: {
      getRedirectURL: (path) => browser.identity.getRedirectURL(path),
      launchWebAuthFlow: (details) => browser.identity.launchWebAuthFlow(details),
    },
  });
  const api = createApiClient({ fetch: httpFetch, auth });
  const accountApi = (userId: string) =>
    createApiClient({ fetch: httpFetch, auth: authForAccount(auth, userId) });
  const queue = createSyncQueueStore(area);
  const pendingRevocations = createPendingRevocationStore(area);

  // Keep an idle MV3 worker asleep. A one-shot alarm exists only while there is
  // durable work, and is moved to the earliest queue/revocation retry.
  const enqueueSchedule = createSerialQueue();
  const scheduleRetryAlarm = () =>
    enqueueSchedule(async (): Promise<void> => {
      try {
        const linked = await auth.isLinked();
        const [entries, revocations] = await Promise.all([
          linked ? queue.read() : Promise.resolve([]),
          pendingRevocations.read(),
        ]);
        const when = nextRetryAlarmAt({
          nowMs: Date.now(),
          linked,
          queue: entries,
          pendingRevocations: revocations.length,
        });
        if (when === null) {
          await browser.alarms.clear(RETRY_ALARM);
        } else {
          await browser.alarms.create(RETRY_ALARM, { when });
        }
      } catch {
        // Scheduling is recoverable: capture, popup open, or worker startup will
        // derive the queue and try again without risking an unhandled rejection.
      }
    });

  // Credentials survive a transient unlink failure without preserving an active
  // account session. Single-flight keeps startup and alarm retries from racing.
  const retryPendingRevocations = singleFlight(async () => {
    try {
      await pendingRevocations.retry((token) => api.revokeCredential(token));
    } finally {
      await scheduleRetryAlarm();
    }
  });

  /** Make a rare storage failure visible without interrupting normal capture. */
  async function showStorageHealth(healthy: boolean): Promise<void> {
    try {
      await browser.action.setBadgeBackgroundColor({ color: '#b42318' });
      await browser.action.setBadgeText({ text: healthy ? '' : '!' });
      await browser.action.setTitle({
        title: healthy ? 'ZetaLog' : 'ZetaLog could not save data — open for details',
      });
    } catch {
      // Badge support is diagnostic only; it must never interfere with capture.
    }
  }

  // Read history and send mutations on the same queue. A backfill started
  // before a DELETE must never apply its snapshot after that DELETE succeeds.
  const enqueueSync = createSerialQueue();
  const drain = () =>
    enqueueSync(async () => {
      try {
        const userId = await auth.userId();
        if (userId !== null) {
          const assigned = await store.assignUnownedGames(userId);
          if (!assigned.ok) await showStorageHealth(false);
        }
        return await drainSync({
          api: userId === null ? api : accountApi(userId),
          store,
          queue,
          now: () => Date.now(),
          isLinked: () => auth.isLinked(),
          userId: () => Promise.resolve(userId),
        });
      } finally {
        await scheduleRetryAlarm();
      }
    });

  const backfill = singleFlight(() =>
    enqueueSync(async (): Promise<boolean> => {
      const userId = await auth.userId();
      if (userId === null) return false;
      const remote = await accountApi(userId).listGames();
      if (!remote.ok || (await auth.storedUserId()) !== userId) return false;
      const result = await store.importBackfill(
        remote.value.map((game) => remoteGameToStored(game, userId)),
      );
      if (!result.ok) await showStorageHealth(false);
      return result.ok;
    }),
  );

  async function beginLink(): Promise<BgResponse> {
    const linked = await auth.beginLink();
    if (!linked.ok) return linked;

    // Storing the independent extension credential is the success boundary.
    // A transient history/upload failure must not turn a completed link into a
    // vague failure or tempt the user to create another credential.
    let syncPending: boolean;
    try {
      syncPending = !(await backfill());
      const summary = await drain();
      syncPending ||= summary.authFailed || summary.remaining > 0 || summary.failed > 0;
    } catch {
      syncPending = true;
    }
    return { ok: true, ...(syncPending ? { syncPending: true } : {}) };
  }

  async function persistCapture({ type, record }: CaptureRequest): Promise<void> {
    const owner = await auth.storedUserId();
    const saved = await store[captureMethods[type]](record, owner);
    await showStorageHealth(saved.ok);
    if (saved.ok && type === 'zl-save-game') await drain();
  }

  // A game page keeps this port for its lifetime. Port messages are queued
  // before navigation tears down the content context, unlike an unobserved
  // request promise created during pagehide.
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== CAPTURE_PORT_NAME) return;
    try {
      const sender = new URL(port.sender?.url ?? '');
      if (
        sender.origin !== 'https://arithmetic.zetamac.com' ||
        !/^\/game\/?$/.test(sender.pathname)
      ) {
        port.disconnect();
        return;
      }
    } catch {
      port.disconnect();
      return;
    }
    port.onMessage.addListener((message) => {
      const parsed = capturePortRequestSchema.safeParse(message);
      if (!parsed.success) return;
      if (parsed.data.type === 'zl-capture-mounted') {
        port.postMessage({ type: CAPTURE_READY_TYPE });
        return;
      }
      void persistCapture(parsed.data).catch(() => showStorageHealth(false));
    });
  });

  async function handleRequest(request: BgRequest): Promise<BgResponse> {
    switch (request.type) {
      case 'zl-begin-link':
        return beginLink();
      case 'zl-start-challenge': {
        const challenge = await api.startChallenge();
        return challenge.ok ? { ok: true, challenge: challenge.value } : { ok: false };
      }
      case 'zl-remove-game':
      case 'zl-restore-game': {
        const changed =
          request.type === 'zl-remove-game'
            ? await store.remove(request.id)
            : await store.restore(request.id);
        await showStorageHealth(changed.ok);
        if (changed.ok) await drain();
        return { ok: changed.ok };
      }
      case 'zl-drain': {
        const summary = await drain();
        return {
          ok: !summary.authFailed,
          syncPending: summary.authFailed || summary.remaining > 0,
        };
      }
      case 'zl-unlink': {
        const credential = await auth.extensionCredential();
        if (credential !== null) await pendingRevocations.enqueue(credential);
        await auth.clear();
        void retryPendingRevocations().catch(() => undefined);
        // Clear retry times after any active sync finishes. Each local game
        // keeps its owner and server verdict for a later link to that account.
        await enqueueSync(() => queue.write([]));
        await scheduleRetryAlarm();
        return { ok: true };
      }
      case 'zl-get-profile': {
        const profile = await accountApi(request.userId).getProfile();
        return profile.ok
          ? { ok: true, leaderboardOptOut: profile.value.leaderboardOptOut }
          : { ok: false };
      }
      case 'zl-set-privacy': {
        const result = await accountApi(request.userId).setLeaderboardOptOut(request.optOut);
        return { ok: result.ok };
      }
      case 'zl-backfill':
        return { ok: await backfill() };
    }
  }

  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const parsed = bgRequestSchema.safeParse(message);
    if (!parsed.success) {
      sendResponse({ ok: false } satisfies BgResponse);
      return;
    }
    void handleRequest(parsed.data).then(sendResponse, () => {
      sendResponse({ ok: false, error: 'internal' } satisfies BgResponse);
    });
    return true; // Chrome keeps the channel open for the asynchronous reply.
  });

  // Worker startup reconciles any game persisted just before a prior worker was
  // suspended; each pass then derives (or clears) the next one-shot alarm.
  void drain().catch(() => undefined);
  void retryPendingRevocations().catch(() => undefined);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY_ALARM) {
      void drain().catch(() => undefined);
      void retryPendingRevocations().catch(() => undefined);
    }
  });

  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') void browser.tabs.create({ url: `${WEB_APP_URL}/link` });
  });
});
