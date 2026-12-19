import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const output = path.join(root, 'generated-artifacts/regression');
const systemChromium = '/repl/tools/bin/chromium';
const launchOptions = {
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
};
if (fs.existsSync(systemChromium)) launchOptions.executablePath = systemChromium;

export default defineConfig({
  testDir: path.join(root, 'tests/regression/mobile'),
  outputDir: path.join(output, 'mobile-test-results'),
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(output, 'mobile-results.json') }],
  ],
  use: {
    baseURL: process.env.MOBILE_WEB_URL || 'http://127.0.0.1:8081',
    screenshot: 'on',
    trace: 'retain-on-failure',
    viewport: { width: 390, height: 844 },
    launchOptions,
  },
});
