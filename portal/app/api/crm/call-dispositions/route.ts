import { crmContext } from '@/lib/crm/context';
import {
  DISPOSITION_ERRORS, historyQuerySchema, isMissingSchema, saveOutcomeSchema, type CallHistoryItem,
} from '@/lib/crm/call-dispositions';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Call outcomes for one contact.
 *   GET  ?location_id=...&thread_id=...[&limit=50]   -> { calls: CallHistoryItem[] }
 *   POST { location_id, thread_id, call_id, outcome, note? } -> { disposition }
 *        outcome: no_answer | answered | voicemail | follow_up | not_interested | incorrect_number
 *
 * Identity comes from the signed-in cookie (crmContext). The service client is
 * used only after the person's tenant and location are checked here. Saving an
 * outcome never dials, texts or blocks anyone; "follow_up" only marks the
 * contact's callback as due. Needs the pending crm_call_dispositions schema.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

type StaffCtx = Awaited<ReturnType<typeof crmContext>>;

async function staff(request: Request): Promise<StaffCtx | Response> {
  let ctx: StaffCtx;
  try {
    ctx = await crmContext(request);
  } catch {
    return json({ error: 'Staff sign-in required.' }, 401);
  }
  if (ctx.preview) return json({ error: 'Call outcomes are not available in isolated staging.' }, 400);
  return ctx;
}

function failure(error: unknown): Response {
  const code = error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string'
    ? (error as { code: string }).code : null;
  const known = code ? DISPOSITION_ERRORS[code] : undefined;
  if (known) return json({ error: known.message }, known.status);
  if (isMissingSchema(code)) return json({ error: 'Call outcomes are not set up yet. Ask engineering to apply the call outcomes update.' }, 503);
  return json({ error: 'Call outcomes could not be reached. Try again shortly.' }, 503);
}

export async function GET(request: Request) {
  const ctx = await staff(request);
  if (ctx instanceof Response) return ctx;
  const parsed = historyQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return json({ error: 'location_id and thread_id are required.' }, 400);
  if (!ctx.locations.some((l) => l.id === parsed.data.location_id)) return json({ error: 'Location not found.' }, 404);
  const { data, error } = await createServiceClient().rpc('crm_call_history', {
    p_tenant: ctx.tenantId, p_location: parsed.data.location_id, p_thread: parsed.data.thread_id, p_limit: parsed.data.limit,
  });
  if (error) return failure(error);
  return json({ calls: (data ?? []) as CallHistoryItem[] });
}

export async function POST(request: Request) {
  const ctx = await staff(request);
  if (ctx instanceof Response) return ctx;
  const parsed = saveOutcomeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  if (!ctx.locations.some((l) => l.id === parsed.data.location_id)) return json({ error: 'Location not found.' }, 404);
  const { data, error } = await createServiceClient().rpc('crm_call_disposition_set', {
    p_tenant: ctx.tenantId, p_location: parsed.data.location_id, p_thread: parsed.data.thread_id,
    p_call: parsed.data.call_id, p_outcome: parsed.data.outcome, p_note: parsed.data.note ?? null, p_actor: ctx.userId,
  });
  if (error) return failure(error);
  return json({ disposition: data });
}
