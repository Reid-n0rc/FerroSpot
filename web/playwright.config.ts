// End-to-end UX suite (#95). Run it with `scripts/ux-test.sh <image>`, which
// starts the instances in e2e/targets.ts and runs this inside the pinned
// Playwright image. Budgets: e2e/budgets.ts.
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  globalSetup: './e2e/global-setup.ts',
  // Timings are the point: one test at a time, so tests don't slow each other.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  outputDir: './test-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: './playwright-report', open: 'never' }],
    ['json', { outputFile: './playwright-results.json' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    // Signed in to every instance (global-setup.ts, #10).
    storageState: 'e2e/.auth/state.json',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
