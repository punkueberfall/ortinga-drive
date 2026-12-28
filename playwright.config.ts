import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4179',
    headless: true,
    viewport: { width: 1280, height: 800 },
    locale: 'de-AT',
    colorScheme: 'dark',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'firefox',
      testMatch: '**/journey.spec.ts',
      grep: /keyboard/,
      use: { ...devices['Desktop Firefox'] },
    },
  ],
  webServer: {
    command: 'node dist-server/server/node-entry.js',
    url: 'http://127.0.0.1:4179/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      PORT: '4179',
    },
  },
});
