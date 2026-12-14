import { browser } from '#imports';
import { linkFailureMessage } from '@zetalog/shared';
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AdaptiveTrend } from '../../components/AdaptiveTrend.js';
import { Footer, type LinkUiState } from '../../components/Footer.js';
import { Header } from '../../components/Header.js';
import { Hero } from '../../components/Hero.js';
import { RecentGames, CaptureFailedBanner } from '../../components/RecentGames.js';
import { TrendControls, type ConfigOption } from '../../components/TrendControls.js';
import { createAuthController } from '../../lib/auth.js';
import { type BgRequest, type BgResponse } from '../../lib/messages.js';
import {
  fingerprintLabel,
  focusArea,
  graphMode,
  isKept,
  isNewPersonalBest,
  latestGame,
  mostPlayedFingerprint,
  personalBests,
  recentGames,
  trendSeries,
} from '../../lib/stats.js';
import { createStore, DEFAULT_PREFS, type Prefs, type StoredGame } from '../../lib/store.js';

const store = createStore(browser.storage.local);
// The popup uses only the controller's local read methods. The background owns
// every network request, token migration, refresh, and link operation.
const auth = createAuthController(browser.storage.local, {
  fetch: (url, init) => fetch(url, init),
});

async function askBackground(request: BgRequest): Promise<BgResponse | null> {
  try {
    const reply: unknown = await browser.runtime.sendMessage(request);
    if (
      typeof reply === 'object' &&
      reply !== null &&
      typeof (reply as BgResponse).ok === 'boolean'
    ) {
      return reply as BgResponse;
    }
    return null;
  } catch {
    return null;
  }
}

const RECENT_LIMIT = 10;

function configOptions(games: readonly StoredGame[]): ConfigOption[] {
  const seen = new Map<string, ConfigOption>();
  for (const game of games) {
    if (isKept(game) && !seen.has(game.fingerprint)) {
      seen.set(game.fingerprint, {
        fingerprint: game.fingerprint,
        label: fingerprintLabel(game.record.settings),
      });
    }
  }
  return [...seen.values()];
}

export function App(): JSX.Element {
  const [games, setGames] = useState<StoredGame[]>([]);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [userId, setUserId] = useState<string | null>(null);
  const account = useRef<string | null>(null);
  const readVersion = useRef(0);
  const [needsRelink, setNeedsRelink] = useState(false);
  const [storageFailure, setStorageFailure] = useState(false);
  const [linkState, setLinkState] = useState<LinkUiState>({ phase: 'idle' });
  const [optedOut, setOptedOut] = useState<boolean | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    // A backfill or a capture can invalidate an in-flight read of local history.
    const version = ++readVersion.current;
    try {
      const [history, preferences, owner, relink, badge] = await Promise.all([
        store.listGames(),
        store.getPrefs(),
        auth.storedUserId(),
        auth.needsRelink(),
        browser.action.getBadgeText({}).catch(() => ''),
      ]);
      if (version !== readVersion.current) return;
      if (history.ok) setGames(history.value);
      if (preferences.ok) setPrefs(preferences.value);
      if (owner !== account.current) {
        account.current = owner;
        setUserId(owner);
        setOptedOut(null);
        setSavingPrivacy(false);
        setLinkState({ phase: 'idle' });
      }
      setNeedsRelink(relink);
      setStorageFailure(!history.ok || !preferences.ok || badge === '!');
    } catch {
      if (version === readVersion.current) setStorageFailure(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    void askBackground({ type: 'zl-drain' });
    const onChanged = (_changes: unknown, areaName: string): void => {
      if (areaName === 'local') void reload();
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [reload]);

  useEffect(() => {
    if (userId === null) return;
    let active = true;
    void askBackground({ type: 'zl-get-profile', userId }).then((reply) => {
      if (active && reply?.ok && typeof reply.leaderboardOptOut === 'boolean') {
        setOptedOut(reply.leaderboardOptOut);
      }
    });
    void askBackground({ type: 'zl-backfill' });
    return () => {
      active = false;
    };
  }, [userId]);

  function setPrivacy(next: boolean): void {
    if (userId === null || savingPrivacy) return;
    setSavingPrivacy(true);
    void askBackground({ type: 'zl-set-privacy', userId, optOut: next }).then((reply) => {
      if (userId !== account.current) return;
      setSavingPrivacy(false);
      if (reply?.ok) {
        setOptedOut(next);
        setLinkState({ phase: 'idle' });
      } else {
        setLinkState({
          phase: 'error',
          message: 'Could not confirm your privacy setting. Try again.',
        });
      }
    });
  }

  const now = Date.now();
  const configs = useMemo(() => configOptions(games), [games]);
  const selectedFingerprint = configs.some((c) => c.fingerprint === prefs.selectedFingerprint)
    ? prefs.selectedFingerprint
    : mostPlayedFingerprint(games);
  const fullSeries = useMemo(
    () => (selectedFingerprint === null ? [] : trendSeries(games, selectedFingerprint, 'all')),
    [games, selectedFingerprint],
  );
  const mode = graphMode(fullSeries.length);
  const series =
    mode === 'chart' && prefs.range !== 'all' ? fullSeries.slice(-prefs.range) : fullSeries;

  const hasCaptureFailure = games.some((game) => game.status === 'capture_failed');
  const focus = useMemo(() => focusArea(games), [games]);

  function persistPrefs(next: Prefs): void {
    readVersion.current++;
    setPrefs(next);
    void store.setPrefs(next).then((result) => {
      if (!result.ok) setStorageFailure(true);
    });
  }

  function changeGame(type: 'zl-restore-game' | 'zl-remove-game', id: string): void {
    void askBackground({ type, id }).then(async (reply) => {
      await reload();
      if (!reply?.ok) setStorageFailure(true);
    });
  }

  function sync(): void {
    setLinkState({ phase: 'linking', message: 'Finish sign-in in the Chrome window.' });
    void askBackground({ type: 'zl-begin-link' }).then(async (reply) => {
      if (reply?.ok === true) {
        await reload();
        if (account.current === null) return;
        setLinkState({
          phase: 'success',
          message: reply.syncPending
            ? 'Connected. Some scores have not synced yet. Check Recent for details.'
            : 'Connected and synced.',
        });
        return;
      }
      setLinkState({ phase: 'error', message: linkFailureMessage(reply?.error) });
    });
  }
  function unlink(): void {
    setLinkState({ phase: 'idle' });
    void askBackground({ type: 'zl-unlink' }).then(async (reply) => {
      await reload();
      if (!reply?.ok)
        setLinkState({
          phase: 'error',
          message: 'Could not finish unlinking. Check your connection and try again.',
        });
    });
  }

  return (
    <div className="zl-popup">
      <Header />

      <section className="zl-section">
        <Hero
          latest={latestGame(games)}
          isNewPersonalBest={isNewPersonalBest(games)}
          bests={personalBests(games)}
          nowMs={now}
        />
      </section>

      <section className="zl-section">
        <div className="zl-trend__head">
          <span className="zl-eyebrow">Trend</span>
          {(mode === 'chart' || configs.length > 1) && selectedFingerprint !== null ? (
            <TrendControls
              configs={configs}
              showRange={mode === 'chart'}
              selectedFingerprint={selectedFingerprint}
              onSelectFingerprint={(fingerprint) => {
                persistPrefs({ ...prefs, selectedFingerprint: fingerprint });
              }}
              range={prefs.range}
              onSelectRange={(range) => {
                persistPrefs({ ...prefs, range });
              }}
            />
          ) : null}
        </div>
        <AdaptiveTrend mode={mode} series={series} nowMs={now} />
      </section>

      {focus !== null ? (
        <section className="zl-section">
          <div className="zl-trend__head">
            <span className="zl-eyebrow">Focus</span>
          </div>
          <p className="zl-focus">
            <span className="zl-focus__label">{focus.label}</span>:{' '}
            <span className="zl-num">{(focus.medianSolveMs / 1000).toFixed(1)}s</span> median,{' '}
            <span className="zl-num">{focus.ratio.toFixed(1)}×</span> your fastest area
          </p>
        </section>
      ) : null}

      {games.length > 0 ? (
        <section className="zl-section">
          <div className="zl-trend__head">
            <span className="zl-eyebrow">Recent</span>
          </div>
          <RecentGames
            games={recentGames(games, RECENT_LIMIT)}
            nowMs={now}
            linkedUserId={userId}
            onRestore={(id) => {
              changeGame('zl-restore-game', id);
            }}
            onRemove={(id) => {
              changeGame('zl-remove-game', id);
            }}
          />
        </section>
      ) : null}

      {hasCaptureFailure ? <CaptureFailedBanner /> : null}

      {storageFailure ? (
        <div className="zl-banner" role="alert">
          <span className="zl-banner__dot" />
          <div>
            <strong>A score may not have been saved.</strong>
            <p>
              ZetaLog could not read or update local storage. Check your available space and reopen
              the extension.
            </p>
          </div>
        </div>
      ) : null}

      <Footer
        linked={userId !== null}
        savingPrivacy={savingPrivacy}
        needsRelink={needsRelink}
        optedOut={optedOut}
        onSync={sync}
        onUnlink={unlink}
        onSetPrivacy={setPrivacy}
        linkState={linkState}
      />
    </div>
  );
}
