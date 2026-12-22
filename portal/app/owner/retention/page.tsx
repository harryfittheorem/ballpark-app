import { ownerPage } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRetentionDataset } from '@/lib/retention/queries';
import { getCancellationDropOff, getLTVData, getPauseAnalytics } from '@/lib/supabase/ownerQueries';
import { RetentionContent } from './RetentionContent';

async function RetentionPage() {
  const { client: signedIn, tenantId } = await requireOwnerContext();
  // The history filtered by location is readable by the server only. Every read
  // below names this tenant, and the owner's locations are applied to it.
  const client = activeOwnerScope() ? createServiceClient() : signedIn;
  const [data, ltvData, pauseAnalytics, cancellationDropOff] = await Promise.all([
    getRetentionDataset(client, { kind: 'owner', tenantId }),
    getLTVData(client, tenantId),
    getPauseAnalytics(client, tenantId).catch(() => null),
    getCancellationDropOff(client, tenantId).catch(() => null),
  ]);
  return (
    <RetentionContent
      data={data}
      ltvData={ltvData}
      pauseAnalytics={pauseAnalytics}
      cancellationDropOff={cancellationDropOff}
    />
  );
}

export default ownerPage(RetentionPage);
