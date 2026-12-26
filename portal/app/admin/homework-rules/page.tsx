import { ownerPage } from '@/lib/owner/scope';
import type { SupabaseClient } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readTenantId } from '@/lib/auth';
import { loadHomeworkRulesForTenant } from '@/lib/homeworkRules';
import { HomeworkRulesContent } from '@/components/homework/HomeworkRulesContent';

async function AdminHomeworkRulesPage() {
  const { user, session } = await getRequestAuth();
  if (!user) redirect('/login?reason=unauthenticated');
  const tenantId = readTenantId(session);
  if (!tenantId) redirect('/login?reason=missing-tenant');
  const service = createServiceClient() as unknown as SupabaseClient;
  const data = await loadHomeworkRulesForTenant(service, tenantId);
  return <HomeworkRulesContent initialData={data} />;
}

export default ownerPage(AdminHomeworkRulesPage);
