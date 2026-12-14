import type { JSX } from 'react';

import { relativeTime } from '../lib/format.js';
import { fingerprintLabel } from '../lib/stats.js';
import type { StoredGame } from '../lib/store.js';

interface RecentGamesProps {
  readonly games: readonly StoredGame[];
  readonly nowMs: number;
  readonly linkedUserId: string | null;
  readonly onRestore: (id: string) => void;
  readonly onRemove: (id: string) => void;
}

function flagLabel(game: StoredGame): string | null {
  if (game.status === 'removed') return 'Removed';
  if (game.telemetryPruned === true) return 'Archived locally';
  if (game.quarantineReason === 'restart') return 'Restart';
  if (game.quarantineReason === 'outlier') return 'Outlier';
  if (game.status === 'capture_failed') return 'Capture failed';
  return null;
}

function syncTag(
  game: StoredGame,
): { label: string; tone: 'pending' | 'ok' | 'fail' | 'muted' } | null {
  const sync = game.sync;
  if (sync === undefined) return null;
  if (sync.state === 'pending') return { label: 'Syncing…', tone: 'pending' };
  if (sync.state === 'failed') return { label: 'Sync failed', tone: 'fail' };
  if (sync.state === 'revoked') return { label: 'Revoked', tone: 'muted' };
  switch (sync.outcome) {
    case 'quarantined':
      return { label: 'Under review', tone: 'ok' };
    case 'rejected':
      return { label: 'Rejected', tone: 'fail' };
    case 'user_removed':
      return { label: 'Removed', tone: 'muted' };
    default:
      return { label: 'Synced', tone: 'ok' };
  }
}

export function RecentGames(props: RecentGamesProps): JSX.Element {
  const { games, nowMs, onRestore, onRemove } = props;

  return (
    <div className="zl-recent" data-testid="recent-games">
      {games.map((game) => {
        const inactive = game.status !== 'kept';
        const flag = flagLabel(game);
        const tag =
          props.linkedUserId === game.ownerUserId && props.linkedUserId !== null
            ? syncTag(game)
            : null;
        const serverModerated =
          game.sync?.outcome === 'quarantined' || game.sync?.outcome === 'rejected';
        const showRestore =
          game.status === 'removed' || (game.status === 'quarantined' && !serverModerated);
        const showRemove = game.status !== 'removed';
        return (
          <div
            className={`zl-game${inactive ? ' zl-game--inactive' : ''}`}
            key={game.record.id}
            data-status={game.status}
          >
            <span className="zl-num zl-game__score">
              {game.status === 'capture_failed' ? '—' : game.verifiedScore}
            </span>
            <div className="zl-game__body">
              <div className="zl-game__config">{fingerprintLabel(game.record.settings)}</div>
              <div className="zl-game__sub">
                <span className="zl-num">{relativeTime(game.savedAtMs, nowMs)}</span>
                {flag === null ? null : <span className="zl-flag">{flag}</span>}
                {tag === null || tag.label === flag ? null : (
                  <span className={`zl-synctag zl-synctag--${tag.tone}`}>{tag.label}</span>
                )}
              </div>
            </div>
            <div className="zl-game__actions">
              {showRestore ? (
                <button
                  className="zl-btn"
                  type="button"
                  onClick={() => {
                    onRestore(game.record.id);
                  }}
                >
                  Restore
                </button>
              ) : null}
              {showRemove ? (
                <button
                  className="zl-btn zl-btn--danger"
                  type="button"
                  onClick={() => {
                    onRemove(game.record.id);
                  }}
                >
                  Remove
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CaptureFailedBanner(): JSX.Element {
  return (
    <div className="zl-banner" role="status">
      <span className="zl-banner__dot" />
      <span>Recorder needs an update. Recent games may be missing.</span>
    </div>
  );
}
