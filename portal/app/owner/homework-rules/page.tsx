import { ownerPage } from '@/lib/owner/scope';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { loadHomeworkRulesForTenant } from '@/lib/homeworkRules';
import { HomeworkRulesContent } from '@/components/homework/HomeworkRulesContent';

async function OwnerHomeworkRulesPage() {
  const { tenantId } = await requireOwnerContext();
  const service = createServiceClient() as unknown as SupabaseClient;
  const data = await loadHomeworkRulesForTenant(service, tenantId);
  return <HomeworkRulesContent initialData={data} />;
}

export default ownerPage(OwnerHomeworkRulesPage);
