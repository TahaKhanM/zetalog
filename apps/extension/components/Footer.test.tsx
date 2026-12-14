import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Footer } from './Footer.js';

afterEach(cleanup);

function showFooter(overrides: Partial<ComponentProps<typeof Footer>> = {}) {
  const props = {
    linked: false,
    optedOut: null,
    onSync: vi.fn(),
    onUnlink: vi.fn(),
    onSetPrivacy: vi.fn(),
    ...overrides,
  };
  render(<Footer {...props} />);
  return props;
}

describe('Footer', () => {
  it('offers sync when signed out', () => {
    const { onSync } = showFooter();
    fireEvent.click(screen.getByText('Sync to leaderboard'));
    expect(onSync).toHaveBeenCalledOnce();
    expect(screen.queryByText('Unlink')).toBeNull();
  });

  it('offers unlink and privacy controls on a linked account', () => {
    const { onUnlink, onSetPrivacy } = showFooter({ linked: true, optedOut: false });
    expect(screen.getByText('Linked to leaderboard')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onSetPrivacy).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByText('Unlink'));
    expect(onUnlink).toHaveBeenCalledOnce();
  });

  it('holds the last confirmed setting while a change is pending', () => {
    showFooter({ linked: true, optedOut: true, savingPrivacy: true });
    expect(screen.getByText('Linked, scores private')).toBeTruthy();
    expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true);
  });

  it('prevents a second sign-in while the Chrome window is open', () => {
    showFooter({ linkState: { phase: 'linking', message: 'Finish sign-in in Chrome.' } });
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Finish sign-in');
  });

  it('announces a failed link', () => {
    showFooter({ linkState: { phase: 'error', message: 'Update the extension and retry.' } });
    expect(screen.getByRole('alert').textContent).toContain('Update the extension');
  });

  it('keeps the initial sync result visible after linking', () => {
    showFooter({ linked: true, linkState: { phase: 'success', message: 'Connected and synced.' } });
    expect(screen.getByText('Connected and synced.')).toBeTruthy();
  });
});
