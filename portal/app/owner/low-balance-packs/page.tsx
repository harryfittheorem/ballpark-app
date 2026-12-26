import { ownerPage } from '@/lib/owner/scope';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getLowBalancePacks } from '@/lib/supabase/ownerQueries';
import { LowBalancePacksContent } from './LowBalancePacksContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

async function LowBalancePacksPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();
  const packs = await getLowBalancePacks(supabase, tenantId);
  return <LowBalancePacksContent packs={packs} />;
}

export default ownerPage(LowBalancePacksPage);
