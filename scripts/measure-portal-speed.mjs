/**
 * Development-only portal speed measurement.
 *
 * Measures server timings for key portal pages against a running portal
 * (normally a production build: `cd portal && npm run build && npx next start -p 5100`).
 * Signs in demo fixture accounts with a temporary magic-link session, never a
 * customer account, keeps cookies in memory only, and revokes only the issued
 * sessions at the end.
 *
 *   node scripts/measure-portal-speed.mjs [baseUrl] [runs] > result.json
 *
 * For each page it records, as medians over `runs` warm requests:
 *   ttfb  — time until the first byte arrives (first visible paint / loading screen)
 *   total — time until the whole streamed response has arrived
 * for both a full page load and a client-side navigation (RSC) request.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

const base = process.argv[2] ?? 'http://localhost:5100';
const runs = Number(process.argv[3] ?? 5);
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anon || !service) throw Error('Development Supabase environment is required');
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) throw Error('Only measure a local portal server');
const ref = new URL(url).hostname.split('.')[0];
const options = { auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: WebSocket } };
const admin = createClient(url, service, options);

const OWNER = 'demo.owner.review@ballpark.test';
const COACH = 'staff.trainer.test@ballpark.test';

async function session(email) {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw Error(`Could not issue a test session for ${email}`);
  const client = createClient(url, anon, options);
  const { data, error: verifyError } = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  if (verifyError || !data.session) throw Error(`Could not verify a test session for ${email}`);
  return data.session;
}

/** Same encoding and chunking as @supabase/ssr (base64url, 3180-char chunks). */
function cookieHeader(s) {
  const name = `sb-${ref}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(s)).toString('base64url')}`;
  if (value.length <= 3180) return `${name}=${value}`;
  const parts = [];
  for (let i = 0; i * 3180 < value.length; i++) parts.push(`${name}.${i}=${value.slice(i * 3180, (i + 1) * 3180)}`);
  return parts.join('; ');
}

async function timed(path, cookie, rsc) {
  const start = performance.now();
  const response = await fetch(base + path, { redirect: 'manual', headers: { cookie, ...(rsc ? { RSC: '1' } : {}) } });
  const reader = response.body?.getReader();
  let ttfb = null, bytes = 0;
  if (reader) for (;;) {
    const { done, value } = await reader.read();
    if (ttfb === null) ttfb = performance.now() - start;
    if (done) break;
    bytes += value.length;
  }
  return { status: response.status, ttfb: ttfb ?? performance.now() - start, total: performance.now() - start, bytes };
}

const median = values => { const s = [...values].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)]); };

async function measure(path, cookie) {
  const result = { path };
  for (const [label, rsc] of [['page', false], ['navigation', true]]) {
    await timed(path, cookie, rsc); // warm-up (compiles nothing in production; primes connections)
    const samples = [];
    for (let i = 0; i < runs; i++) samples.push(await timed(path, cookie, rsc));
    result[label] = { status: samples[0].status, ttfb: median(samples.map(s => s.ttfb)), total: median(samples.map(s => s.total)), kb: Math.round(samples[0].bytes / 1024) };
  }
  return result;
}

const issued = [];
try {
  const owner = await session(OWNER); issued.push(owner);
  const coach = await session(COACH); issued.push(coach);
  const ownerCookie = cookieHeader(owner), coachCookie = cookieHeader(coach);
  const tenantId = owner.user.app_metadata?.tenant_id ?? JSON.parse(Buffer.from(owner.access_token.split('.')[1], 'base64url').toString()).tenant_id;
  const { data: member } = await admin.from('memberships').select('kid_id').eq('tenant_id', tenantId).eq('status', 'active').order('started_at', { ascending: false }).limit(1).maybeSingle();
  const pages = [
    ['owner dashboard', '/owner', ownerCookie],
    ['members', '/owner/members', ownerCookie],
    ['member detail', member ? `/owner/players/${member.kid_id}` : null, ownerCookie],
    ['schedule', '/owner/schedule', ownerCookie],
    ['crm', '/owner/crm', ownerCookie],
    ['crm data (/api/crm)', '/api/crm', ownerCookie],
    ['training', '/training', ownerCookie],
    ['training data (/api/training)', '/api/training', ownerCookie],
    ['coach sessions', '/coach/sessions', coachCookie],
  ];
  const results = [];
  for (const [name, path, cookie] of pages) {
    if (!path) continue;
    const r = await measure(path, cookie);
    results.push({ name, ...r });
    console.error(`${name.padEnd(30)} page ttfb ${String(r.page.ttfb).padStart(5)}ms total ${String(r.page.total).padStart(5)}ms | nav ttfb ${String(r.navigation.ttfb).padStart(5)}ms total ${String(r.navigation.total).padStart(5)}ms (status ${r.page.status})`);
  }
  console.log(JSON.stringify({ base, runs, measuredAt: new Date().toISOString(), results }, null, 2));
} finally {
  for (const s of issued) await admin.auth.admin.signOut(s.access_token, 'local').catch(() => {});
}
