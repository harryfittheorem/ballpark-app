#!/usr/bin/env node
// Copies reviewed staff roles into app_metadata (server-writable only).
//
//   node scripts/staff-role-backfill.mjs list               writes .local/staff-role-review.csv
//   node scripts/staff-role-backfill.mjs apply              dry run of the reviewed file
//   node scripts/staff-role-backfill.mjs apply --confirm    writes the approved rows
//   ... apply --confirm --deactivate-rejected-coaches       also switches off coaches marked "no"
//
// In the file, set "approve" to yes or no. Blank rows are left alone.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Uses the values as listed in
// the file, so a later edit to an account's own metadata cannot change them.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const FILE = '.local/staff-role-review.csv';
export const COLUMNS = ['approve', 'user_id', 'email', 'role', 'tenant_slug', 'created', 'last_sign_in', 'note'];
const STAFF = ['owner', 'admin', 'coach', 'staff', 'instructor'];

export function candidates(users, coaches, tenants) {
  const slug = new Map(tenants.map((t) => [t.id, t.slug]));
  const coachByUser = new Map(coaches.map((c) => [c.user_id, c]));
  return users.flatMap((u) => {
    const coach = coachByUser.get(u.id);
    const claimed = u.app_metadata?.app_role ?? u.user_metadata?.app_role;
    const role = coach?.is_active ? 'coach' : claimed;
    if (!STAFF.includes(role)) return [];
    return [{
      approve: '',
      user_id: u.id,
      email: u.email ?? '',
      role,
      tenant_slug: (coach && slug.get(coach.tenant_id)) || u.app_metadata?.tenant_slug || u.user_metadata?.tenant_slug || '',
      created: (u.created_at ?? '').slice(0, 10),
      last_sign_in: (u.last_sign_in_at ?? '').slice(0, 10),
      note: coach ? (coach.is_active ? 'has coach profile' : 'coach profile is off') : role === 'coach' ? 'no coach profile' : '',
    }];
  });
}

const cell = (v) => `"${String(v).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
export const toCsv = (rows) => [COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(','))].join('\n') + '\n';

export function fromCsv(text) {
  const [head, ...lines] = text.split(/\r?\n/).filter(Boolean).map((line) => {
    const out = [];
    for (const m of line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)) {
      out.push(m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]);
      if (m[2] !== ',') break;
    }
    return out;
  });
  return lines.map((values) => Object.fromEntries(head.map((name, i) => [name, (values[i] ?? '').trim()])));
}

export function plan(rows) {
  const approved = rows.filter((r) => r.approve.toLowerCase() === 'yes');
  const rejected = rows.filter((r) => r.approve.toLowerCase() === 'no');
  const bad = approved.filter((r) => !r.user_id || !STAFF.includes(r.role) || !r.tenant_slug);
  if (bad.length) throw new Error(`${bad.length} approved row(s) lack a user, a staff role or a business.`);
  return { approved, rejected };
}

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!['list', 'apply'].includes(command)) throw new Error('Use "list" or "apply".');
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  const call = async (path, options = {}) => {
    const res = await fetch(`${url}${path}`, {
      ...options,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    });
    if (!res.ok) throw new Error(`${options.method ?? 'GET'} ${path.split('?')[0]} failed (${res.status})`);
    return res.status === 204 ? null : res.json();
  };

  if (command === 'list') {
    if (fs.existsSync(FILE)) throw new Error(`${FILE} already exists. Move it first so review marks are not lost.`);
    const users = [];
    for (let page = 1; ; page += 1) {
      const body = await call(`/auth/v1/admin/users?page=${page}&per_page=200`);
      users.push(...body.users);
      if (body.users.length < 200) break;
    }
    const rows = candidates(users, await call('/rest/v1/coaches?select=user_id,tenant_id,is_active'), await call('/rest/v1/tenants?select=id,slug'));
    fs.mkdirSync('.local', { recursive: true });
    fs.writeFileSync(FILE, toCsv(rows), { mode: 0o600 });
    console.log(`${rows.length} staff account(s) written to ${FILE}`);
    return;
  }

  const { approved, rejected } = plan(fromCsv(fs.readFileSync(FILE, 'utf8')));
  console.log(`${approved.length} approved, ${rejected.length} rejected.`);
  if (!flags.includes('--confirm')) return console.log('Dry run. Add --confirm to write.');
  for (const r of approved) {
    await call(`/auth/v1/admin/users/${encodeURIComponent(r.user_id)}`, {
      method: 'PUT',
      body: JSON.stringify({ app_metadata: { app_role: r.role, tenant_slug: r.tenant_slug, role_reviewed: true } }),
    });
  }
  if (flags.includes('--deactivate-rejected-coaches')) {
    for (const r of rejected.filter((row) => row.role === 'coach')) {
      await call(`/rest/v1/coaches?user_id=eq.${encodeURIComponent(r.user_id)}`, { method: 'PATCH', body: JSON.stringify({ is_active: false }) });
    }
  }
  console.log('Done.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
