import { settingsFromFingerprint, type GameRecord } from '@zetalog/shared';

import { type RemoteGame } from './api.js';
import { type StoredGame } from './store.js';

// History includes scores and settings but no local events. Its sync state prevents resubmission.
export function remoteGameToStored(
  remote: RemoteGame,
  ownerUserId: string | null = null,
): StoredGame {
  const settings = settingsFromFingerprint(remote.settingsFingerprint);
  const parsed = Date.parse(remote.playedAt);
  const at = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;

  const record: GameRecord = {
    id: remote.clientGameId,
    startedAtMs: at,
    playedMs: settings.durationSeconds * 1000,
    settings,
    events: [],
    claimedScore: remote.claimedScore,
  };
  const base = {
    record,
    ownerUserId,
    // The server's recomputed score is the authoritative one that ranks.
    verifiedScore: remote.serverScore,
    fingerprint: remote.settingsFingerprint,
    rankableDuration: remote.rankableDuration,
    savedAtMs: at,
  };

  if (remote.status === 'user_removed') {
    // Terminal removed state: `revoked` stops the queue re-deriving a delete.
    return {
      ...base,
      status: 'removed',
      sync: { state: 'revoked', outcome: 'user_removed', serverScore: remote.serverScore },
    };
  }
  return {
    ...base,
    status: remote.status === 'accepted' ? 'kept' : 'quarantined',
    sync: { state: 'uploaded', outcome: remote.status, serverScore: remote.serverScore },
  };
}
