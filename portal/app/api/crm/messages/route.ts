import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { assertUUID, localSQL } from '@/lib/crm/local';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET(request: Request) {
  try {
    const ctx = await crmContext(request);
    const location = assertUUID(new URL(request.url).searchParams.get('location_id') || '');
    if (!ctx.locations.some(l => l.id === location)) return Response.json({ error: 'Location not authorized' }, { status: 403 });
    let messages;
    if (ctx.preview) messages = await localSQL(`SELECT crm_message_status('${location}');`, ctx);
    else {
      if (!ctx.client) throw new Error('Staff sign-in required');
      const result = await ctx.client.rpc('crm_message_status', { p_location: location });
      if (result.error) throw new Error('Message status unavailable; contact experience migration required');
      messages = result.data;
    }
    return Response.json(messages, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Message status unavailable. Check your staff session and release setup.' }, { status: 409 });
  }
}

export const GET = ownerRoute(onGET, { crm: true });
