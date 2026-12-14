import { configDefaults, defineConfig } from 'vitest/config';

const FULL = { statements: 100, branches: 100, functions: 100, lines: 100 } as const;

export default defineConfig({
  test: {
    environment: 'jsdom',
    exclude: [...configDefaults.exclude, 'e2e/**'],
    coverage: {
      provider: 'v8',
      include: ['lib/**/*.ts', 'lib/**/*.tsx', 'components/**/*.tsx'],
      thresholds: {
        '**/selectors.ts': FULL,
        '**/settings.ts': FULL,
        '**/recorder.ts': FULL,
        '**/stats.ts': FULL,
        '**/store.ts': FULL,
        '**/format.ts': FULL,
        '**/auth.ts': FULL,
        '**/api.ts': FULL,
        '**/sync.ts': FULL,
        '**/messages.ts': FULL,
        '**/single-flight.ts': FULL,
      },
    },
  },
});
