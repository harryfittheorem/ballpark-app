import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getOwnerMembers } from '@/lib/supabase/ownerQueries';
import { MembersContent } from './MembersContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export const dynamic = 'force-dynamic';

export default async function MembersPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  let loadError: string | null = null;
  let members = [] as Awaited<ReturnType<typeof getOwnerMembers>>;
  try {
    members = await getOwnerMembers(supabase, tenantId, true);
  } catch (err) {
    loadError = err instanceof Error ? err.message : 'Unable to load members right now. Please retry.';
  }

  return <MembersContent members={members} initialError={loadError} />;
}
