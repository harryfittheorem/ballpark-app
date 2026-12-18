/**
 * Shared Playwright E2E test harness for Ballpark Portal scenarios.
 *
 * - Launches headless Chromium cleanly in Replit (/repl/tools/bin/chromium).
 * - Issues temporary magic-link sessions for dev fixture accounts ONLY (never human accounts),
 *   chunks cookies identically to @supabase/ssr, and revokes all issued sessions on cleanup.
 * - Automatically tracks uncaught pageerrors, console errors, and HTTP 5xx responses.
 * - Captures failure screenshots and writes JSON + Markdown reports to generated-artifacts/e2e-reports/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { assertSafeRegressionEnvironment } from '../regression/env-guard.mjs';

const CHROMIUM_SYSTEM_PATH = '/repl/tools/bin/chromium';
const REPORT_DIR = path.resolve(process.cwd(), 'generated-artifacts/e2e-reports');

export const FIXTURE_ACCOUNTS = {
  owner: 'demo.owner.review@ballpark.test',
  coach: 'staff.trainer.test@ballpark.test',
};

export function createSupabaseAdmin() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) {
    throw new Error('EXPO_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for E2E auth.');
  }
  return createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

export function buildSupabaseCookies(session, baseUrl, supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL) {
  if (!supabaseUrl) {
    throw new Error('A Supabase URL is required to build auth cookies.');
  }
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  const baseName = `sb-${ref}-auth-token`;
  const encoded = `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
  const target = new URL(baseUrl);
  const common = {
    domain: target.hostname,
    path: '/',
    httpOnly: false,
    secure: target.protocol === 'https:',
    sameSite: 'Lax',
  };

  if (encoded.length <= 3180) {
    return [{ ...common, name: baseName, value: encoded }];
  }
  const cookies = [];
  for (let i = 0; i * 3180 < encoded.length; i++) {
    cookies.push({
      ...common,
      name: `${baseName}.${i}`,
      value: encoded.slice(i * 3180, (i + 1) * 3180),
    });
  }
  return cookies;
}

export class E2EHarness {
  constructor({ baseUrl = 'http://127.0.0.1:5000', timeoutMs = 25000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    assertSafeRegressionEnvironment(process.env, { baseUrl: this.baseUrl });
    this.browser = null;
    this.admin = createSupabaseAdmin();
    this.sessions = new Map();
    this.issuedTokens = [];
    this.contexts = [];
  }

  async init() {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    // Verify portal is reachable before launching browser
    const health = await fetch(`${this.baseUrl}/api/health`).catch(() => null);
    if (!health || !health.ok) {
      throw new Error(`Portal is not reachable at ${this.baseUrl}/api/health. Start the Portal dev workflow or pass --base=<url>.`);
    }
    this.browser = await chromium.launch({
      executablePath: fs.existsSync(CHROMIUM_SYSTEM_PATH) ? CHROMIUM_SYSTEM_PATH : undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  }

  async getSessionForRole(role) {
    if (this.sessions.has(role)) return this.sessions.get(role);
    const email = FIXTURE_ACCOUNTS[role];
    if (!email) throw new Error(`Unknown fixture role: ${role}`);

    const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) throw new Error('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are required.');

    const { data: link, error } = await this.admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || !link?.properties?.hashed_token) {
      throw new Error(`Could not generate magic link for ${email}: ${error?.message ?? 'missing token'}`);
    }
    const client = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { transport: WebSocket },
    });
    const { data, error: verifyError } = await client.auth.verifyOtp({
      token_hash: link.properties.hashed_token,
      type: 'magiclink',
    });
    if (verifyError || !data?.session) {
      throw new Error(`Could not verify test session for ${email}: ${verifyError?.message ?? 'no session'}`);
    }
    this.sessions.set(role, data.session);
    this.issuedTokens.push(data.session.access_token);
    return data.session;
  }

  /**
   * Creates an isolated BrowserContext + Page with automatic error/5xx tracking.
   * Role can be 'anon', 'owner', or 'coach'.
   */
  async openPage(role = 'anon', { viewport = { width: 1440, height: 900 } } = {}) {
    const context = await this.browser.newContext({ viewport });
    this.contexts.push(context);

    if (role !== 'anon') {
      const session = await this.getSessionForRole(role);
      const cookies = buildSupabaseCookies(session, this.baseUrl);
      await context.addCookies(cookies);
    }

    const page = await context.newPage();
    page.setDefaultTimeout(this.timeoutMs);

    const tracker = {
      pageErrors: [],
      consoleErrors: [],
      serverErrors: [],
      failedRequests: [],
    };

    page.on('pageerror', (err) => {
      tracker.pageErrors.push(err?.message || String(err));
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected 503 voice/calling backoff noise when voice isn't configured
        if (/\/api\/crm\/calls\b/.test(text) && /503/.test(text)) return;
        tracker.consoleErrors.push(text);
      }
    });

    page.on('response', (res) => {
      const status = res.status();
      const url = res.url();
      if (status >= 500) {
        // Ignore intentionally disabled 503 calling endpoint when Twilio Voice isn't configured
        if (status === 503 && /\/api\/crm\/calls(?:\?|$)/.test(url)) return;
        tracker.serverErrors.push(`${status} ${res.request().method()} ${url}`);
      }
    });

    return {
      context,
      page,
      tracker,
      async close() {
        await context.close().catch(() => {});
      },
    };
  }

  /**
   * Navigates to a portal path and asserts HTTP 200 (or expected status),
   * no Next.js error screen, no uncaught pageerrors, and no 5xx responses.
   */
  async visitAndVerify(sessionObj, routePath, {
    expectText = null,
    forbidText = ['Application error:', 'Unhandled Runtime Error', 'This page could not be found'],
    allowRedirectTo = null,
    waitUntil = 'load',
    settleMs = 500,
  } = {}) {
    const { page, tracker } = sessionObj;
    const fullUrl = `${this.baseUrl}${routePath}`;
    let res = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await page.goto(fullUrl, { waitUntil, timeout: this.timeoutMs });
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && /ERR_ABORTED/i.test(msg)) {
          await page.waitForTimeout(400);
          continue;
        }
        throw err;
      }
    }
    if (settleMs > 0) await page.waitForTimeout(settleMs);

    const finalUrl = page.url();
    if (allowRedirectTo) {
      const matches = allowRedirectTo instanceof RegExp
        ? allowRedirectTo.test(finalUrl)
        : finalUrl.includes(allowRedirectTo);
      if (!matches) {
        throw new Error(`Expected ${routePath} to redirect to ${allowRedirectTo}, but landed on ${finalUrl}`);
      }
    } else {
      const status = res?.status() ?? 0;
      if (status >= 400) {
        throw new Error(`Route ${routePath} returned HTTP ${status} (final URL: ${finalUrl})`);
      }
      if (finalUrl.includes('/login')) {
        throw new Error(`Route ${routePath} unexpectedly redirected to login (${finalUrl})`);
      }
    }

    const bodyText = (await page.locator('body').innerText().catch(() => '')).trim();
    if (!bodyText && !allowRedirectTo) {
      throw new Error(`Route ${routePath} rendered an empty body`);
    }

    for (const forbidden of forbidText) {
      if (bodyText.includes(forbidden)) {
        throw new Error(`Route ${routePath} rendered forbidden error text: "${forbidden}"`);
      }
    }

    if (expectText) {
      const patterns = Array.isArray(expectText) ? expectText : [expectText];
      for (const pat of patterns) {
        const ok = pat instanceof RegExp ? pat.test(bodyText) : bodyText.toLowerCase().includes(pat.toLowerCase());
        if (!ok) {
          throw new Error(`Route ${routePath} missing expected content: ${pat}`);
        }
      }
    }

    if (tracker.pageErrors.length > 0) {
      throw new Error(`Uncaught browser exception(s) on ${routePath}: ${tracker.pageErrors.join(' | ')}`);
    }
    if (tracker.serverErrors.length > 0) {
      throw new Error(`HTTP 5xx response(s) on ${routePath}: ${tracker.serverErrors.join(' | ')}`);
    }

    return { finalUrl, bodyText };
  }

  async captureFailure(scenarioId, page) {
    if (!page) return null;
    try {
      const file = path.join(REPORT_DIR, `fail-${scenarioId.toLowerCase()}.png`);
      await page.screenshot({ path: file, fullPage: false });
      return path.relative(process.cwd(), file);
    } catch {
      return null;
    }
  }

  async teardown() {
    for (const ctx of this.contexts) {
      await ctx.close().catch(() => {});
    }
    if (this.browser) {
      await this.browser.close().catch(() => {});
    }
    for (const token of this.issuedTokens) {
      await this.admin.auth.admin.signOut(token, 'local').catch(() => {});
    }
  }
}

export function writeReports(report) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const jsonPath = path.join(REPORT_DIR, 'latest-report.json');
  const mdPath = path.join(REPORT_DIR, 'latest-report.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

  const lines = [
    `# Ballpark E2E Scenario Report`,
    ``,
    `- **Run at:** ${report.finishedAt}`,
    `- **Base URL:** ${report.baseUrl}`,
    `- **Result:** ${report.passed}/${report.total} passed, ${report.failed} failed (${report.durationMs} ms)`,
    ``,
    `| ID | Suite | Scenario | Status | Duration | Notes |`,
    `| --- | --- | --- | --- | ---: | --- |`,
  ];
  for (const r of report.results) {
    const status = r.passed ? 'PASS' : 'FAIL';
    const note = r.passed ? (r.detail || 'OK') : `${r.error}${r.screenshot ? ` (screenshot: ${r.screenshot})` : ''}`;
    lines.push(`| ${r.id} | ${r.suite} | ${r.title} | ${status} | ${r.durationMs} ms | ${note.replace(/\|/g, '/').replace(/\n/g, ' ')} |`);
  }
  fs.writeFileSync(mdPath, lines.join('\n') + '\n');
  return {
    jsonPath: path.relative(process.cwd(), jsonPath),
    mdPath: path.relative(process.cwd(), mdPath),
  };
}
