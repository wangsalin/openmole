const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  testMatch: /mock-demo\.spec\.cjs/,
  outputDir: '../../test-results/mock-demo',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    [
      'html',
      {
        outputFolder: '../../playwright-report/mock-demo',
        open: 'never',
      },
    ],
  ],
  use: {
    baseURL: 'http://127.0.0.1:5174',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  webServer: {
    command:
      'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
    cwd: __dirname,
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      VITE_OPENMOLE_MOCK: 'true',
    },
  },
  projects: [
    {
      name: 'mock-chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],
});
