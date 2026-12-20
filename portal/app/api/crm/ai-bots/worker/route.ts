import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { sweep } from '@/lib/crm/ai-bots/pipeline';
import { aiBotsEnabled, createAlertEmailSender, createServerPipeline, resolveAlertEmailBranding } from '@/lib/crm/ai-bots/server';
import { sendSpendAlertEmails } from '@/lib/crm/ai-bots/spend-alert-email';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI Bots sweeper, called every minute by pg_cron (pending
 * 20261218000100_crm_ai_bots_worker_cron.sql). Finishes events whose
 * background processing never ran or died, releases replies held for quiet
 * hours, and reconciles unconfirmed deliveries. Then sends spend alert
 * emails (when Resend is configured). Same worker secrets as the workflow
 * runner.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };

function authorizedToken(expected: string | undefined, supplied: string): boolean {
  if (!expected || !supplied) return false;
  if (Buffer.byteLength(expected) !== Buffer.byteLength(supplied)) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

const bodySchema = z.object({ limit: z.number().int().min(1).max(100).optional() }).strict();

export async function POST(request: Request) {
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (!authorizedToken(process.env.CRM_WORKER_SECRET, supplied) && !authorizedToken(process.env.CRON_SECRET, supplied)) {
    return Response.json({ error: 'Worker authorization required' }, { status: 403, headers: NO_STORE });
  }
  if (!aiBotsEnabled()) return Response.json({ skipped: 'AI Bots is not switched on' }, { headers: NO_STORE });

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: 'limit must be 1 to 100' }, { status: 400, headers: NO_STORE });
  try {
    const deps = await createServerPipeline();
    const summary = await sweep(deps, { limit: parsed.data.limit ?? 25 });
    const send = createAlertEmailSender();
    let emails: { sent: number; retry: number; skipped: number } | 'not_configured' = 'not_configured';
    if (send) {
      const db = createServiceClient();
      const branding = await resolveAlertEmailBranding().catch(() => undefined);
      emails = await sendSpendAlertEmails({
        rpc: async (fn, args) => {
          const { data, error } = await db.rpc(fn, args);
          return { data, error };
        },
        send,
        branding,
        log: (event) => console.info(JSON.stringify(event)),
      }).catch(() => ({ sent: 0, retry: 0, skipped: 0 }));
    }
    return Response.json({ ...summary, alert_emails: emails }, { headers: NO_STORE });
  } catch {
    return Response.json({ error: 'AI Bots worker unavailable; pending work is kept' }, { status: 503, headers: NO_STORE });
  }
}
