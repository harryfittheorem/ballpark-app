// =============================================================================
// supabase/functions/notify-inactive-athletes/index.ts
// =============================================================================
// Section 9 — App Activity & Engagement
//
// Daily cron job that fires push notifications to coaches/GMs when an athlete
// (kid) hasn't opened the app in 7, 14, or 30 days.
//
// Auth: service-role bearer required (pg_cron caller supplies the key).
//
// Deduplication: a row is inserted into family_inactivity_alerts for each
// (kid_id, alert_days) pair sent today; a UNIQUE constraint on that table
// prevents double-sends if the cron fires twice in one day.
//
// pg_cron setup (run once in Supabase SQL editor after enabling pg_cron):
//   SELECT cron.schedule(
//     'notify-inactive-athletes-daily',
//     '0 8 * * *',
//     $$
//     SELECT net.http_post(
//       url     := current_setting('app.settings.supabase_url')
//                  || '/functions/v1/notify-inactive-athletes',
//       headers := jsonb_build_object(
//         'Content-Type', 'application/json',
//         'Authorization', 'Bearer '
//           || current_setting('app.settings.service_role_key')
//       ),
//       body    := '{}'::jsonb
//     );
//     $$
//   );
//
// Deploy with:
//   npx supabase functions deploy notify-inactive-athletes
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const THRESHOLDS = [7, 14, 30] as const;

const MESSAGES: Record<number, { title: string; body: (name: string) => string }> = {
  7:  { title: 'Athlete inactive',  body: (n) => `${n} hasn't opened the app in 7 days.` },
  14: { title: 'Athlete inactive',  body: (n) => `${n} hasn't opened the app in 14 days — consider reaching out.` },
  30: { title: 'Athlete at risk',   body: (n) => `${n} has had no app activity in 30 days. They may be churning.` },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
  }
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ') || auth.slice(7).trim() !== SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: 'Service role required' }, 401);
  }

  const results: Record<number, { checked: number; sent: number; skipped: number }> = {};
  let totalSent = 0;

  for (const days of THRESHOLDS) {
    results[days] = { checked: 0, sent: 0, skipped: 0 };

    // Find families whose last_active_at crossed this threshold today (within
    // the past 24-48 hours window to handle cron timing drift).
    const windowStart = new Date(Date.now() - (days + 1) * 86_400_000).toISOString();
    const windowEnd   = new Date(Date.now() - (days - 1) * 86_400_000).toISOString();

    const { data: families, error: famErr } = await adminClient
      .from('families')
      .select('id, tenant_id, primary_location_id, last_active_at')
      .gte('last_active_at', windowStart)
      .lte('last_active_at', windowEnd);

    if (famErr) {
      console.error(`notify-inactive-athletes families query error (days=${days})`, famErr);
      continue;
    }
    if (!families || families.length === 0) continue;

    for (const fam of families) {
      // Get all kids for this family
      const { data: kids } = await adminClient
        .from('kids')
        .select('id, first_name, last_name')
        .eq('family_id', fam.id);

      if (!kids || kids.length === 0) continue;

      for (const kid of kids) {
        results[days].checked++;
        const kidName = [kid.first_name, kid.last_name].filter(Boolean).join(' ') || 'An athlete';

        // Check deduplication — already sent today?
        const today = new Date().toISOString().slice(0, 10);
        const { data: existing } = await adminClient
          .from('family_inactivity_alerts')
          .select('id')
          .eq('kid_id', kid.id)
          .eq('alert_days', days)
          .gte('sent_at', `${today}T00:00:00.000Z`)
          .lte('sent_at', `${today}T23:59:59.999Z`)
          .maybeSingle();

        if (existing) {
          results[days].skipped++;
          continue;
        }

        // Find coaches at the kid's primary location
        const locationId = fam.primary_location_id;
        if (!locationId) { results[days].skipped++; continue; }

        const { data: coaches } = await adminClient
          .from('coaches')
          .select('user_id')
          .eq('location_id', locationId)
          .eq('tenant_id', fam.tenant_id);

        if (!coaches || coaches.length === 0) { results[days].skipped++; continue; }

        const coachUserIds = coaches.map((c: { user_id: string }) => c.user_id).filter(Boolean);
        if (coachUserIds.length === 0) { results[days].skipped++; continue; }

        const msg = MESSAGES[days];

        // Fire push notification to all coaches at the location
        const pushResp = await fetch(`${SUPABASE_URL}/functions/v1/send-push-notification`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            user_ids: coachUserIds,
            title: msg.title,
            body: msg.body(kidName),
            data: { kind: 'athlete_inactive', kid_id: kid.id, alert_days: days },
          }),
        }).catch((err) => {
          console.error('notify-inactive-athletes push fetch failed', err);
          return null;
        });

        if (pushResp && !pushResp.ok) {
          const txt = await pushResp.text().catch(() => '');
          console.error(`notify-inactive-athletes push status=${pushResp.status} body=${txt.slice(0, 200)}`);
        }

        // Record the alert to prevent duplicates
        const { error: insertErr } = await adminClient
          .from('family_inactivity_alerts')
          .insert({
            tenant_id: fam.tenant_id,
            family_id: fam.id,
            kid_id: kid.id,
            alert_days: days,
          });

        if (insertErr && !insertErr.message.includes('unique')) {
          console.error('notify-inactive-athletes insert alert error', insertErr);
        }

        results[days].sent++;
        totalSent++;
      }
    }
  }

  return json({ ok: true, total_sent: totalSent, by_threshold: results });
});
