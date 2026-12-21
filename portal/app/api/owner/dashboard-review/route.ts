import { requireOwnerContext } from '@/lib/ownerAccess';
import { issueReview } from '@/lib/dashboardReview';

export async function POST() {
  await requireOwnerContext();
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    return Response.json(issueReview(), { headers });
  } catch {
    return Response.json({ error: 'Review sharing unavailable' }, { headers, status: 503 });
  }
}
