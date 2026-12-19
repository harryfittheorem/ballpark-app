#!/usr/bin/env node
/**
 * Starts Expo web with the Owner V2 QA surface and runs the mobile Playwright
 * specs. Screenshots land in generated-artifacts/regression/screenshots.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const port = process.env.MOBILE_WEB_PORT || '8081';
const url = `http://127.0.0.1:${port}`;

function waitFor(target, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const response = await fetch(target);
        if (response.ok || response.status < 500) {
          resolve();
          return;
        }
      } catch {
        // Expo is still starting.
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Expo web did not start at ${target}`));
        return;
      }
      setTimeout(tick, 1000);
    };
    tick();
  });
}

const env = {
  ...process.env,
  EXPO_PUBLIC_OWNER_V2_QA: '1',
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.REGRESSION_SUPABASE_URL || '',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.REGRESSION_SUPABASE_ANON_KEY || '',
  CI: '1',
};

if (!env.EXPO_PUBLIC_SUPABASE_URL || !env.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
  console.error('Mobile suite needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, or the matching REGRESSION_SUPABASE_* values.');
  process.exit(1);
}

const expo = spawn('npx', ['expo', 'start', '--web', '--port', port], {
  cwd: root,
  env,
  stdio: 'inherit',
  detached: true,
});

let exitCode = 1;
try {
  await waitFor(url, 180_000);
  const playwright = path.join(root, 'node_modules/@playwright/test/cli.js');
  const result = spawnSync(process.execPath, [
    playwright,
    'test',
    '--config',
    path.join(here, 'playwright.config.mjs'),
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...env, MOBILE_WEB_URL: url },
  });
  exitCode = result.status ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  try {
    process.kill(-expo.pid, 'SIGTERM');
  } catch {
    expo.kill('SIGTERM');
  }
}
process.exit(exitCode);
