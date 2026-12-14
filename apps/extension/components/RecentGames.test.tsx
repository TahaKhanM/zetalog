import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { StoredGame } from '../lib/store.js';
import { game, NOW } from '../test/fixtures.js';
import { RecentGames } from './RecentGames.js';

afterEach(cleanup);

function show(games: StoredGame[], linkedUserId: string | null = 'player') {
  const onRestore = vi.fn();
  const onRemove = vi.fn();
  render(<RecentGames {...{ games, linkedUserId, onRestore, onRemove }} nowMs={NOW} />);
  return { onRestore, onRemove };
}

it('removes the right game and lets the player restore a local outlier', () => {
  const kept = game({ score: 51, verifiedScore: 52 });
  const outlier = game({ status: 'quarantined', quarantineReason: 'outlier' });
  const { onRestore, onRemove } = show([outlier, kept]);

  const row = screen.getByText('52').closest<HTMLElement>('[data-status="kept"]');
  if (!row) throw new Error('Missing verified score in kept games');
  fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
  expect(onRemove).toHaveBeenCalledWith(kept.record.id);
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  expect(onRestore).toHaveBeenCalledWith(outlier.record.id);
});

it('offers restore instead of a second removal for a revoked game', () => {
  const removed = game({ status: 'removed', sync: { state: 'revoked' } });
  const { onRestore } = show([removed]);
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  expect(onRestore).toHaveBeenCalledWith(removed.record.id);
});

it('does not count a failed capture as a zero score', () => {
  show([game({ status: 'capture_failed', score: 0 })]);
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByText('Capture failed')).toBeTruthy();
});

it('keeps server moderation distinct from a reversible local quarantine', () => {
  show([game({ status: 'quarantined', sync: { state: 'uploaded', outcome: 'quarantined' } })]);
  expect(screen.getByText('Under review')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
});

it('shows upload status only to the linked owner', () => {
  const synced = game({ sync: { state: 'uploaded', outcome: 'accepted' } });
  const other = game({ ownerUserId: 'previous', sync: { state: 'failed' } });
  show([synced, other]);
  expect(screen.getByText('Synced')).toBeTruthy();
  expect(screen.queryByText('Sync failed')).toBeNull();
});
