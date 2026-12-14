import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { game, NOW } from '../test/fixtures.js';
import { Hero } from './Hero.js';

afterEach(cleanup);

it('uses the verified score when the game page and replay disagree', () => {
  render(
    <Hero
      latest={game({ score: 51, verifiedScore: 52 })}
      isNewPersonalBest
      bests={{ 30: 40, 60: null, 120: 52 }}
      nowMs={NOW}
    />,
  );
  expect(screen.getByTestId('hero-score').textContent).toBe('52');
  expect(screen.getByText('New PB')).toBeTruthy();
});
