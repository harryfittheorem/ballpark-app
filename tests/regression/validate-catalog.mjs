#!/usr/bin/env node
/**
 * Checks every regression scenario has the required fields, a unique id,
 * and a markdown view that matches scenarios.yaml.
 */
import { MARKDOWN_PATH } from './catalog.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const result = spawnSync(process.execPath, [path.join(here, 'render-catalog.mjs')], {
  stdio: 'inherit',
});
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`Validated ${MARKDOWN_PATH}`);
