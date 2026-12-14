import { defineConfig } from '@playwright/test';

import { localServer } from '../web/e2e/local-stack.js';

export default defineConfig({
  ...localServer(),
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  timeout: 120_000,
  expect: { timeout: 10_000 },
});
