import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TrendControls } from './TrendControls.js';

afterEach(cleanup);

it('passes the selected fingerprint and converts a numeric range from the menu', () => {
  const onSelectFingerprint = vi.fn();
  const onSelectRange = vi.fn();
  const configs = [
    { fingerprint: 'fp-a', label: 'Default · 120s' },
    { fingerprint: 'fp-b', label: 'Custom · 60s' },
  ];
  render(
    <TrendControls
      configs={configs}
      selectedFingerprint="fp-a"
      onSelectFingerprint={onSelectFingerprint}
      range="all"
      onSelectRange={onSelectRange}
    />,
  );
  fireEvent.change(screen.getByLabelText('Configuration'), { target: { value: 'fp-b' } });
  expect(onSelectFingerprint).toHaveBeenCalledWith('fp-b');

  const range = screen.getByLabelText('Range');
  fireEvent.change(range, { target: { value: '25' } });
  expect(onSelectRange).toHaveBeenLastCalledWith(25);
  fireEvent.change(range, { target: { value: 'all' } });
  expect(onSelectRange).toHaveBeenLastCalledWith('all');
});
