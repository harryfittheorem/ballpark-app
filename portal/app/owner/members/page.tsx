import { ownerPage } from '@/lib/owner/scope';
import { directoryPauses } from '@/lib/owner/directoryPauses';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getOwnerMembers } from '@/lib/supabase/ownerQueries';
import { MembersContent } from './MembersContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export const dynamic = 'force-dynamic';

async function MembersPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  let loadError: string | null = null;
  let members = [] as Awaited<ReturnType<typeof getOwnerMembers>>;
  let pauses: Awaited<ReturnType<typeof directoryPauses>> | null = null;
  try {
    members = await getOwnerMembers(supabase, tenantId, true);
    // A missing audit log should not block access to the member list.
    pauses = await directoryPauses(supabase, tenantId, members).catch(() => null);
  } catch (err) {
    loadError = err instanceof Error ? err.message : 'Unable to load members right now. Please retry.';
  }

  return <MembersContent pauses={pauses} members={members} initialError={loadError} />;
}

export default ownerPage(MembersPage);
