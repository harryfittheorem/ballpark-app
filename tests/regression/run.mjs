#!/usr/bin/env node
/**
 * Entry point for the regression Playwright suite.
 * Skips with exit 0 when no staging target is configured.
 * Refuses to start when the guard rejects the target.
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SKIP_EXIT_CODE } from './env-guard.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const preflight = spawnSync(process.execPath, [path.join(here, 'preflight.mjs')], { stdio: 'inherit' });
if (preflight.status === SKIP_EXIT_CODE) process.exit(0);
if (preflight.status !== 0) process.exit(preflight.status ?? 1);

const cli = path.join(root, 'node_modules/@playwright/test/cli.js');
const result = spawnSync(process.execPath, [
  cli,
  'test',
  '--config',
  path.join(here, 'playwright.config.mjs'),
], { stdio: 'inherit', cwd: root });
process.exit(result.status ?? 1);
