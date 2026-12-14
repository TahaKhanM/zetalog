import { defineConfig } from '@playwright/test';

import { localServer } from './e2e/local-stack';

export default defineConfig({
  ...localServer(),
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  timeout: 180_000,
  expect: { timeout: 15_000 },
});
