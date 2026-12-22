import { ownerPage } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { limitCoachHours } from '@/lib/owner/scopedCoaching';
import { createClient } from '@/lib/supabase/server';
import { readTenantId } from '@/lib/auth';
import { getOwnerCoaches } from '@/lib/supabase/ownerQueries';
import { CoachesContent } from './CoachesContent';

async function CoachesPage() {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const tenantId = readTenantId(session) ?? '';
  const coaches = await getOwnerCoaches(supabase, tenantId, limitCoachHours);
  return <CoachesContent coaches={coaches} tenantId={tenantId} locationIds={activeOwnerScope()?.ids ?? null} />;
}

export default ownerPage(CoachesPage);
