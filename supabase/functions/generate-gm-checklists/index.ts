/**
 * generate-gm-checklists — hourly pg_cron tick.
 *
 * For each active location, generates today's checklist during the 6 AM hour
 * in that location's timezone, and later the same day if the 6 AM run never
 * landed. Re-runs keep items that are already checked.
 *
 * Manual, one location: POST { "location_id": "<uuid>", "force": true }
 * Authorization: Bearer <service role key>
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import type { ChecklistDb } from './db.ts';
import { generateDueChecklists } from './generate.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);
  const header = req.headers.get('Authorization') ?? req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  if (!SERVICE_ROLE || token !== SERVICE_ROLE) return json({ error: 'Unauthorized' }, 401);

  let body: { location_id?: unknown; force?: unknown } = {};
  if (req.headers.get('content-length') !== '0') {
    try { body = await req.json(); } catch { body = {}; }
  }
  const locationId = typeof body.location_id === 'string' ? body.location_id : undefined;
  const db = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } }) as unknown as ChecklistDb;
  try {
    const summary = await generateDueChecklists(db, {
      locationId,
      force: body.force === true && Boolean(locationId),
    });
    return json(summary, 200);
  } catch (error) {
    console.error('[generate-gm-checklists]', error instanceof Error ? error.message : error);
    return json({ error: 'Checklist generation failed.' }, 500);
  }
});

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
