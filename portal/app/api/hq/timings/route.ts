import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole } from '@/lib/auth';
import { liveAccess } from '@/lib/agent/accessContext';
import { execution } from '@/lib/agent/requestScope';
import { recentTimings } from '@/lib/performance';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request:Request) {
  const denied = () => Response.json({
    error: 'HQ timing access could not be verified. Nothing changed. Retry with an active HQ account.',
  }, { status: 403, headers });
  if (execution.getStore()) return denied();
  const { user, session } = await getRequestAuth();
  if (!user || session?.user.id !== user.id || readAppRole(session) !== 'super_admin') return denied();
  const live = await liveAccess(user.id).catch(() => null);
  if (live?.effectiveRole !== 'super_admin') return denied();
  if(new URL(request.url).searchParams.get('hourly')==='1') {
    const {createServiceClient}=await import('@/lib/supabase/serviceClient');
    const {monitorStatus}=await import('@/lib/monitoring/queue');
    const {recipientReady}=await import('@/lib/monitoring/alerts');
    const {data,error}=await createServiceClient().rpc('portal_metric_history');
    if(error || !Array.isArray(data))return Response.json({error:'Hourly measurements could not load. Nothing changed. Retry in HQ Settings.'},{status:503,headers});
    return Response.json({hours:data,storage:monitorStatus().storage,delivery:recipientReady()?monitorStatus().delivery:'missing-recipient'},{headers});
  }
  return Response.json({ scope: 'This instance only, last 15 minutes, up to 512 requests', samples: recentTimings() }, { headers });
}
