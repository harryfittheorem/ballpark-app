/**
 * Safety checks for regression and e2e runs.
 *
 * The current Clubhouse deployment (https://ih.fittcoaching.ai,
 * ballpark-app.replit.app, Supabase project exjcwvvglthnxerzpukw) is the
 * test environment. It is allowed. There is no separate production host yet.
 *
 * The run still refuses:
 * - a host listed in REGRESSION_BLOCKED_HOSTS or tests/regression/blocked-hosts.json
 * - a Supabase ref listed in REGRESSION_BLOCKED_SUPABASE_REFS or that file
 * - any live Stripe key (sk_live, rk_live, pk_live), including a pk_live key
 *   the portal HTML actually serves
 * - any card number that is not an official Stripe test card
 *   (https://docs.stripe.com/testing)
 *
 * Callers pass the environment explicitly in unit tests. The default is
 * process.env, which is what the Playwright runner and the e2e harness use.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCardNumbers, isAllowlistedTestCard } from './test-cards.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLOCK_FILE = path.join(HERE, 'blocked-hosts.json');

/**
 * Documented placeholder. These hosts are the current TEST portal, not a
 * block list. Add a real production host to blocked-hosts.json or
 * REGRESSION_BLOCKED_HOSTS when one exists.
 */
export const EXAMPLE_BLOCKED_HOSTS = Object.freeze([]);

export const TEST_PORTAL_HOSTS = Object.freeze([
  'ih.fittcoaching.ai',
  'www.ih.fittcoaching.ai',
  'ballpark-app.replit.app',
]);

export const TEST_SUPABASE_REF = 'exjcwvvglthnxerzpukw';

const BASE_URL_KEYS = [
  'REGRESSION_BASE_URL',
  'E2E_BASE_URL',
  'PORTAL_BASE_URL',
  'NEXT_PUBLIC_SITE_URL',
];

const SKIP_EXIT_CODE = 78;

export { SKIP_EXIT_CODE };

/**
 * GitHub Actions secret name, the env var the workflow exports, and why.
 * The workflow fails if any of these are empty. URLs are not secrets.
 */
export const REQUIRED_GITHUB_SECRETS = Object.freeze([
  {
    name: 'REGRESSION_SUPABASE_ANON_KEY',
    env: 'REGRESSION_SUPABASE_ANON_KEY',
    purpose: 'Anon key for Supabase project exjcwvvglthnxerzpukw. The browser uses it to open a session. This project is the shared test database.',
  },
  {
    name: 'REGRESSION_SUPABASE_SERVICE_ROLE_KEY',
    env: 'REGRESSION_SUPABASE_SERVICE_ROLE_KEY',
    purpose: 'Service role for that same test project. Not used as a login password. It is never printed.',
  },
  {
    name: 'REGRESSION_OWNER_EMAIL',
    env: 'REGRESSION_OWNER_EMAIL',
    purpose: 'Email of the owner test account (qa.owner@infinitehitting.test).',
  },
  {
    name: 'REGRESSION_OWNER_PASSWORD',
    env: 'REGRESSION_OWNER_PASSWORD',
    purpose: 'Password for the owner test account. Read only from this GitHub secret. Never printed or committed.',
  },
  {
    name: 'REGRESSION_FRONT_DESK_EMAIL',
    env: 'REGRESSION_FRONT_DESK_EMAIL',
    purpose: 'Email of the front-desk test account (qa.staff@infinitehitting.test). Used for kiosk enrollment and check-in.',
  },
  {
    name: 'REGRESSION_FRONT_DESK_PASSWORD',
    env: 'REGRESSION_FRONT_DESK_PASSWORD',
    purpose: 'Password for the front-desk test account. Read only from this GitHub secret. Never printed or committed.',
  },
  {
    name: 'REGRESSION_MEMBER_EMAIL',
    env: 'REGRESSION_MEMBER_EMAIL',
    purpose: 'Email of the e2e- parent at Plano Training Center. Parents sign in through Supabase for the mobile booking APIs, not the web portal.',
  },
  {
    name: 'REGRESSION_MEMBER_PASSWORD',
    env: 'REGRESSION_MEMBER_PASSWORD',
    purpose: 'Password for the e2e- parent. Read only from this GitHub secret. Never printed or committed.',
  },
  {
    name: 'REGRESSION_COACH_EMAIL',
    env: 'REGRESSION_COACH_EMAIL',
    purpose: 'Email of the coach test account (qa.coach@infinitehitting.test).',
  },
  {
    name: 'REGRESSION_COACH_PASSWORD',
    env: 'REGRESSION_COACH_PASSWORD',
    purpose: 'Password for the coach test account. Read only from this GitHub secret. Never printed or committed.',
  },
  {
    name: 'REGRESSION_STRIPE_SECRET_KEY',
    env: 'STRIPE_SECRET_KEY',
    purpose: 'Stripe secret for the test platform account. Must start with sk_test_. sk_live_ and rk_live_ are refused. Specs do not call the Stripe API with this key except to confirm it is a test key.',
  },
  {
    name: 'REGRESSION_STRIPE_PUBLISHABLE_KEY',
    env: 'STRIPE_PUBLISHABLE_KEY',
    purpose: 'Stripe publishable key for the test platform account. Must start with pk_test_. The guard also rejects pk_live_ if the portal HTML serves one.',
  },
]);

function unwrap(value) {
  let raw = String(value ?? '').trim();
  if (
    (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
    (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
  ) {
    raw = raw.slice(1, -1).trim();
  }
  return raw;
}

function readBlockFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(BLOCK_FILE, 'utf8'));
    return {
      hosts: Array.isArray(parsed.hosts) ? parsed.hosts : [],
      supabaseRefs: Array.isArray(parsed.supabase_refs) ? parsed.supabase_refs : [],
    };
  } catch {
    return { hosts: [], supabaseRefs: [] };
  }
}

export function blockedHosts(env = process.env, options = {}) {
  const fromEnv = unwrap(env.REGRESSION_BLOCKED_HOSTS)
    .split(',')
    .map((host) => host.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  const fromFile = (options.blockedHosts ?? readBlockFile().hosts)
    .map((host) => String(host).trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  return new Set([...fromEnv, ...fromFile]);
}

export function blockedSupabaseRefs(env = process.env, options = {}) {
  const fromEnv = unwrap(env.REGRESSION_BLOCKED_SUPABASE_REFS)
    .split(',')
    .map((ref) => ref.trim().toLowerCase())
    .filter(Boolean);
  const fromFile = (options.blockedSupabaseRefs ?? readBlockFile().supabaseRefs)
    .map((ref) => String(ref).trim().toLowerCase())
    .filter(Boolean);
  return new Set([...fromEnv, ...fromFile]);
}

export function hostnameFromTarget(value) {
  const raw = unwrap(value);
  if (!raw) return null;
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withProtocol);
  } catch {
    return { error: 'is not a usable URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: `uses ${url.protocol.replace(':', '')} instead of http(s)` };
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) return { error: 'is not a usable URL' };
  return { hostname };
}

export function mentionsSupabaseRef(value, ref) {
  const raw = unwrap(value).toLowerCase();
  const needle = String(ref).toLowerCase();
  if (!raw || !needle) return false;
  if (raw === needle) return true;
  return raw.split(/[^a-z0-9]+/).includes(needle);
}

function stripeKind(value) {
  const raw = unwrap(value);
  if (!raw) return null;
  if (/^(sk|rk)_live/i.test(raw)) return 'secret';
  if (/^pk_live/i.test(raw)) return 'publishable';
  return null;
}

function push(violations, message) {
  if (!violations.includes(message)) violations.push(message);
}

function cardViolations(label, value) {
  const violations = [];
  const interesting = /CARD|PAN/i.test(label) || /\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}/.test(String(value));
  if (!interesting) return violations;
  for (const pan of findCardNumbers(value)) {
    if (!isAllowlistedTestCard(pan)) {
      violations.push(`${label} contains a card number that is not an official Stripe test card`);
    }
  }
  return violations;
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {{ baseUrl?: string, supabaseUrl?: string, servedText?: string, blockedHosts?: string[], blockedSupabaseRefs?: string[] }} [options]
 * @returns {string[]} human-readable violations. Secret values and card numbers are never included.
 */
export function findSafetyViolations(env = process.env, options = {}) {
  const violations = [];
  const hosts = blockedHosts(env, options);
  const refs = blockedSupabaseRefs(env, options);

  const baseTargets = [];
  for (const key of BASE_URL_KEYS) {
    if (env[key]) baseTargets.push([key, env[key]]);
  }
  if (options.baseUrl) baseTargets.push(['base URL', options.baseUrl]);

  for (const [label, value] of baseTargets) {
    const parsed = hostnameFromTarget(value);
    if (!parsed) continue;
    if (parsed.error) {
      push(violations, `${label} ${parsed.error}`);
      continue;
    }
    if (hosts.has(parsed.hostname)) {
      push(violations, `${label} points at blocked host ${parsed.hostname}`);
    }
  }

  const supabaseTargets = [];
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (/SUPABASE/i.test(key)) supabaseTargets.push([key, value]);
  }
  if (options.supabaseUrl) supabaseTargets.push(['Supabase URL', options.supabaseUrl]);

  for (const [label, value] of supabaseTargets) {
    for (const ref of refs) {
      if (mentionsSupabaseRef(value, ref)) {
        push(violations, `${label} points at blocked Supabase project ${ref}`);
      }
    }
  }

  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const kind = stripeKind(value);
    const named = /STRIPE/i.test(key);
    const embeddedSecret = named && /(sk|rk)_live/i.test(value);
    const embeddedPublishable = named && /pk_live/i.test(value);
    if (kind === 'secret' || embeddedSecret) {
      push(violations, `${key} is a live Stripe secret key (sk_live or rk_live)`);
    } else if (kind === 'publishable' || embeddedPublishable) {
      push(violations, `${key} is a live Stripe publishable key (pk_live)`);
    }
    for (const message of cardViolations(key, value)) push(violations, message);
  }

  if (options.servedText && /pk_live_/i.test(options.servedText)) {
    push(violations, 'the portal response serves a live Stripe publishable key (pk_live)');
  }
  if (options.servedPublishableKey && stripeKind(options.servedPublishableKey) === 'publishable') {
    push(violations, 'the portal serves a live Stripe publishable key (pk_live)');
  }

  return violations;
}

export function assertSafeRegressionEnvironment(env = process.env, options = {}) {
  const violations = findSafetyViolations(env, options);
  if (violations.length === 0) return;
  const error = new Error(
    [
      'REFUSING TO RUN regression/e2e.',
      'A blocked host, a live Stripe key, or a non-allowlisted card number was found.',
      'The current portal (ih.fittcoaching.ai, ballpark-app.replit.app) and Supabase project exjcwvvglthnxerzpukw are the test environment and are allowed.',
      'Stripe keys must be test keys (sk_test / pk_test). Card numbers must be official Stripe test cards.',
      ...violations.map((item) => `- ${item}`),
    ].join('\n'),
  );
  error.code = 'UNSAFE_REGRESSION_TARGET';
  error.violations = violations;
  throw error;
}

export async function servedPortalText(baseUrl, fetchImpl = globalThis.fetch) {
  const raw = unwrap(baseUrl);
  if (!raw || typeof fetchImpl !== 'function') return '';
  const pages = ['/', '/login'];
  let combined = '';
  for (const page of pages) {
    try {
      const response = await fetchImpl(new URL(page, raw.endsWith('/') ? raw : `${raw}/`));
      combined += `\n${await response.text()}`;
    } catch {
      combined += '';
    }
  }
  return combined;
}

export function missingGithubSecrets(env = process.env) {
  return REQUIRED_GITHUB_SECRETS.filter((secret) => !unwrap(env[secret.env]));
}

export function regressionReadiness(env = process.env) {
  const missing = [];
  if (!unwrap(env.REGRESSION_BASE_URL)) missing.push('REGRESSION_BASE_URL');
  if (!unwrap(env.REGRESSION_SUPABASE_URL)) missing.push('REGRESSION_SUPABASE_URL');
  const configured = missing.length === 0;
  const notice = configured
    ? 'Regression target is configured.'
    : `Skipping regression e2e: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set.`;
  return { configured, missing, notice };
}

export function roleCredentialStatus(role, env = process.env) {
  const emailKeys = {
    owner: 'REGRESSION_OWNER_EMAIL',
    front_desk: 'REGRESSION_FRONT_DESK_EMAIL',
    member: 'REGRESSION_MEMBER_EMAIL',
    coach: 'REGRESSION_COACH_EMAIL',
  };
  const passwordKeys = {
    owner: 'REGRESSION_OWNER_PASSWORD',
    front_desk: 'REGRESSION_FRONT_DESK_PASSWORD',
    member: 'REGRESSION_MEMBER_PASSWORD',
    coach: 'REGRESSION_COACH_PASSWORD',
  };
  const emailKey = emailKeys[role];
  const passwordKey = passwordKeys[role];
  if (!emailKey || !passwordKey) {
    return { ok: false, missing: [`unknown role ${role}`] };
  }
  const missing = [];
  if (!unwrap(env[emailKey])) missing.push(emailKey);
  if (!unwrap(env[passwordKey])) missing.push(passwordKey);
  if (!unwrap(env.REGRESSION_SUPABASE_URL)) missing.push('REGRESSION_SUPABASE_URL');
  if (!unwrap(env.REGRESSION_SUPABASE_ANON_KEY) && !unwrap(env.EXPO_PUBLIC_SUPABASE_ANON_KEY)) {
    missing.push('REGRESSION_SUPABASE_ANON_KEY');
  }
  if (!unwrap(env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY) && !unwrap(env.SUPABASE_SERVICE_ROLE_KEY)) {
    missing.push('REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  }
  return {
    ok: missing.length === 0,
    missing,
    email: unwrap(env[emailKey]),
    password: unwrap(env[passwordKey]),
    supabaseUrl: unwrap(env.REGRESSION_SUPABASE_URL),
    anonKey: unwrap(env.REGRESSION_SUPABASE_ANON_KEY) || unwrap(env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
    serviceKey: unwrap(env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY) || unwrap(env.SUPABASE_SERVICE_ROLE_KEY),
  };
}
