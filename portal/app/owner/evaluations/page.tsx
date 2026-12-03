import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getOwnerMembers } from '@/lib/supabase/ownerQueries';
import { EvaluationsContent } from './EvaluationsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export default async function EvaluationsPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();
  const members = await getOwnerMembers(supabase, tenantId);
  const dueForReeval = members.filter(m => m.noReeval === true && m.status !== 'cancelled');
  return <EvaluationsContent members={dueForReeval} />;
}
