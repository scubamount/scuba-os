import { defineConfig, devices } from '@playwright/test';
const port = Number(process.env.PORT ?? 8124);
export default defineConfig({
  testDir: '.', timeout: 60_000, workers: 3, reporter: [['list']], outputDir: '../../test-results', forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1280, height: 844 }, trace: 'retain-on-failure' },
  webServer: { command: `../../native/target/release/scuba serve --listen 127.0.0.1:${port} --allow localhost:${port}`, url: `http://localhost:${port}/`, reuseExistingServer: false },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 844 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 844 } } },
  ],
});
