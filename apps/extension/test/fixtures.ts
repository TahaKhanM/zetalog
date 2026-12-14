import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ZETAMAC_DEFAULT_SETTINGS, fingerprint } from '@zetalog/shared';
import type { StoredGame } from '../lib/store.js';

// Minimal DOM from arithmetic.zetamac.com, observed 20 July 2026.
// The inline init call stays inert so tests can control each DOM update.
const gameHtml = readFileSync(join(import.meta.dirname, 'fixtures/zetamac-game-page.html'), 'utf8');

export function gamePageDocument(): Document {
  return new DOMParser().parseFromString(gameHtml, 'text/html');
}

export function mountGamePage(doc: Document = document): void {
  doc.documentElement.innerHTML = gamePageDocument().documentElement.innerHTML;
}

export const NOW = 1_700_000_000_000;

export function game({
  score = 50,
  ...overrides
}: Partial<StoredGame> & { score?: number } = {}): StoredGame {
  return {
    record: {
      id: crypto.randomUUID(),
      startedAtMs: NOW - 120_000,
      playedMs: 120_000,
      settings: ZETAMAC_DEFAULT_SETTINGS,
      events: [],
      claimedScore: score,
    },
    verifiedScore: score,
    fingerprint: fingerprint(ZETAMAC_DEFAULT_SETTINGS),
    rankableDuration: 120,
    ownerUserId: 'player',
    status: 'kept',
    savedAtMs: NOW,
    ...overrides,
  };
}
