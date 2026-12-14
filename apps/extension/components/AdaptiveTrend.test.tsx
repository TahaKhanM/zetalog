import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { NOW } from '../test/fixtures.js';
import { AdaptiveTrend } from './AdaptiveTrend.js';

afterEach(cleanup);

it('lists the latest game first even when its score is lower', () => {
  const series = [
    { at: NOW - 60_000, score: 42 },
    { at: NOW, score: 28 },
  ];
  render(<AdaptiveTrend mode="list" series={series} nowMs={NOW} />);
  const order = screen.getByText('28').compareDocumentPosition(screen.getByText('42'));
  expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('centres a flat run instead of dividing by a zero score range', () => {
  const series = Array.from({ length: 20 }, (_, at) => ({ at, score: 42 }));
  render(<AdaptiveTrend mode="chart" series={series} nowMs={NOW} />);
  const chart = screen.getByRole('img', { name: 'Score chart' });
  const height = Number(chart.getAttribute('viewBox')?.split(' ')[3]);
  expect(chart.querySelector('circle')?.getAttribute('cy')).toBe(String(height / 2));
});
