import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'generated-artifacts/regression');
const systemChromium = '/repl/tools/bin/chromium';

const launchOptions = {
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
};
if (fs.existsSync(systemChromium)) {
  launchOptions.executablePath = systemChromium;
}

export default defineConfig({
  testDir: path.join(root, 'tests/regression/specs'),
  outputDir: path.join(output, 'test-results'),
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(output, 'playwright-report'), open: 'never' }],
    ['json', { outputFile: path.join(output, 'results.json') }],
  ],
  globalSetup: path.join(root, 'tests/regression/global-setup.mjs'),
  use: {
    baseURL: process.env.REGRESSION_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions,
  },
});
