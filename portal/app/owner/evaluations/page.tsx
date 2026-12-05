import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getOwnerMembers } from '@/lib/supabase/ownerQueries';
import { EvaluationsContent } from './EvaluationsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { redirectLegacyCalendar } from '@/lib/calendar/go';

export default async function EvaluationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirectLegacyCalendar('/owner/evaluations', await searchParams, 'owner');
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();
  const members = await getOwnerMembers(supabase, tenantId);
  const dueForReeval = members.filter(m => m.noReeval === true && m.status !== 'cancelled');
  return <EvaluationsContent members={dueForReeval} />;
}
