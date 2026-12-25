import { defineConfig, devices } from '@playwright/test';
const port = Number(process.env.PORT ?? 8124);
export default defineConfig({
  testDir: '.', timeout: 240_000, expect: { timeout: 10_000 }, fullyParallel: true, workers: process.env.CI ? 1 : 3, retries: process.env.CI ? 1 : 0, reporter: [['list']], outputDir: '../../test-results', forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1280, height: 844 }, trace: 'retain-on-failure' },
  // A shared machine can stand still for a moment. There a test gets a second try, and the list calls it flaky.
  // The second server has the website, which has its own copy of the machine.
  webServer: [{ command: `../../native/target/release/scuba serve --listen 127.0.0.1:${port} --allow localhost:${port}`, url: `http://localhost:${port}/`, reuseExistingServer: false },
    { command: `../../native/target/release/scuba serve --dist ../../dist-site --listen 127.0.0.1:${port + 50}`, url: `http://localhost:${port + 50}/`, reuseExistingServer: false }],
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 844 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 844 } } },
  ],
});
