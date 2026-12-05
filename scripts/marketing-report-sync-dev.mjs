#!/usr/bin/env node
// Managed development-only scheduler. Credentials stay in the existing portal
// environment; requests never leave this machine or target the published app.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const portalDir = fileURLToPath(new URL('../portal/', import.meta.url));
const require = createRequire(new URL('../portal/package.json', import.meta.url));
const { loadEnvConfig } = require('@next/env');
const controller = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => controller.abort());
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The development reporting scheduler cannot run in production');
  }
  loadEnvConfig(portalDir, true, { info() {}, error() {} });
  const credential = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!credential) throw new Error('The portal service credential is unavailable');

  const once = process.argv.includes('--once');
  const states = new Set(['idle', 'synced', 'retry_scheduled']);
  const kinds = new Set(['profile', 'series', 'ads-daily', 'ads-range',
    'children-ad', 'children-adset', 'audience', 'creatives']);
  do {
    let delay = 60_000;
    try {
      const response = await fetch('http://127.0.0.1:5000/api/marketing/sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${credential}` },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(310_000)]),
        redirect: 'error',
      });
      if (!response.ok) {
        // Never print response bodies, request headers, or exceptions containing
        // URLs. A misconfigured worker must not repeatedly hit the queue.
        throw new Error(`Reporting worker returned HTTP ${response.status}`);
      }
      const result = await response.json();
      if (!states.has(result.state)) throw new Error('Unexpected reporting worker response');
      console.log(`[marketing-sync-dev] ${result.state}${kinds.has(result.kind) ? ` (${result.kind})` : ''}`);
    } catch (error) {
      if (controller.signal.aborted) break;
      const message = error instanceof Error && /^Reporting worker returned HTTP \d{3}$/.test(error.message)
        ? error.message : 'Reporting worker request failed';
      console.error(`[marketing-sync-dev] ${message}`);
      if (once) {
        process.exitCode = 1;
        break;
      }
      delay = 300_000;
    }
    if (once) break;
    // No overlapping requests: wait for the previous job to finish, then delay.
    await wait(delay, undefined, { signal: controller.signal }).catch(() => {});
  } while (!controller.signal.aborted);
}

main().catch(() => {
  console.error('[marketing-sync-dev] Unable to start; check the portal environment and development-only configuration');
  process.exitCode = 1;
});
