import { ownerRoute } from '@/lib/owner/scope';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { issueReview } from '@/lib/dashboardReview';

async function onPOST() {
  await requireOwnerContext();
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    return Response.json(issueReview(), { headers });
  } catch {
    return Response.json({ error: 'Review sharing unavailable' }, { headers, status: 503 });
  }
}

export const POST = ownerRoute(onPOST, { tenantWide: true });
