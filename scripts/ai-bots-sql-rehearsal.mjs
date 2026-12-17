#!/usr/bin/env node
// Rehearses the pending AI Bots schema against a Supabase project WITHOUT
// committing anything.
//
// One SQL script is sent: BEGIN; each schema file in order; each test file;
// each rollback file in reverse order; a check that every crm_ai_* object is
// gone; then a DO block that always raises AI_BOTS_REHEARSAL_OK. The raise
// aborts the transaction, so all of it is rolled back whatever the API's
// transaction handling. The run passes only when that marker comes back.
// The cron schedule file is never part of a rehearsal.
//
// The target must be named explicitly with SUPABASE_PROJECT_REF, and the
// script refuses the project the app itself uses (NEXT_PUBLIC_SUPABASE_URL),
// which is shared with production. Use a staging project.
//
// Usage:
//   SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=<staging ref> node scripts/ai-bots-sql-rehearsal.mjs
//   node scripts/ai-bots-sql-rehearsal.mjs --print   # print the script (e.g. for a staging SQL editor)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'supabase/pending/ai-bots');
/** Applied in this order, rolled back in reverse. */
export const BASES = ['20261217000000_crm_ai_bots_foundation', '20261218000000_crm_ai_bots_engine', '20261219000000_crm_ai_bots_manager', '20261220000000_crm_ai_bots_routing', '20261221000000_crm_ai_bots_contacts', '20261222000000_crm_ai_bots_sms'];
const MARKER = 'AI_BOTS_REHEARSAL_OK';

const read = (base, suffix) => fs.readFileSync(path.join(DIR, `${base}${suffix}`), 'utf8');

export function rehearsalScript() {
  const files = BASES.flatMap((base) => ['.sql', '.test.sql', '.rollback.sql'].map((suffix) => read(base, suffix)));
  for (const sql of files) {
    // A COMMIT would end the rehearsal transaction early; PL/pgSQL "END;" is fine.
    if (/^\s*COMMIT\b/im.test(sql)) throw new Error('Pending AI Bots SQL must not contain COMMIT');
  }
  return [
    'BEGIN;',
    ...BASES.map((base) => read(base, '.sql')),
    ...BASES.map((base) => read(base, '.test.sql')),
    ...[...BASES].reverse().map((base) => read(base, '.rollback.sql')),
    `DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'crm\\_ai\\_%'
  ) OR EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'crm\\_ai\\_%'
  ) THEN
    RAISE EXCEPTION 'REHEARSAL_FAIL: rollback files left crm_ai_ objects behind';
  END IF;
  RAISE EXCEPTION '${MARKER}';
END;
$$;`,
    'ROLLBACK;',
  ].join('\n\n');
}

function refFromUrl(url) {
  return /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(url || '')?.[1] ?? null;
}

export function targetProject(env = process.env) {
  const ref = env.SUPABASE_PROJECT_REF;
  if (!ref) throw new Error('Set SUPABASE_PROJECT_REF to a staging project. The rehearsal never defaults to the app\'s project.');
  const shared = [refFromUrl(env.NEXT_PUBLIC_SUPABASE_URL), refFromUrl(env.EXPO_PUBLIC_SUPABASE_URL)].filter(Boolean);
  if (shared.includes(ref)) throw new Error(`Refusing to rehearse against ${ref}: it is the app's own (shared) project. Use a staging project.`);
  return ref;
}

async function main() {
  const script = rehearsalScript();
  if (process.argv.includes('--print')) {
    process.stdout.write(script + '\n');
    return;
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is not set; the rehearsal needs it to reach the Supabase Management API.');
  const ref = targetProject();
  console.log(`Rehearsing ${BASES.join(' + ')} against project ${ref} (always rolled back)...`);
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: script }),
  });
  const text = await res.text();
  if (text.includes(MARKER)) {
    console.log('PASS: schema applied, every assertion held, rollback files removed everything, transaction rolled back.');
    return;
  }
  const fail = /REHEARSAL_FAIL: [^"\\]*/.exec(text);
  console.error(fail ? `FAIL: ${fail[0]}` : `FAIL (HTTP ${res.status}): ${text.slice(0, 800)}`);
  console.error('Nothing was committed: the script never reaches a COMMIT.');
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
