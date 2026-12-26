import { ownerPage } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRetentionDataset } from '@/lib/retention/queries';
import { ChurnAnalysisContent } from './ChurnAnalysisContent';

async function ChurnAnalysisPage() {
  const { client: signedIn, tenantId } = await requireOwnerContext();
  // The history filtered by location is readable by the server only. Every read
  // below names this tenant, and the owner's locations are applied to it.
  const client = activeOwnerScope() ? createServiceClient() : signedIn;
  const data = await getRetentionDataset(client, { kind: 'owner', tenantId });
  return <ChurnAnalysisContent data={data} />;
}

export default ownerPage(ChurnAnalysisPage);
