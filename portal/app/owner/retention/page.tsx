import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRetentionDataset } from '@/lib/retention/queries';
import { getCancellationDropOff, getLTVData, getPauseAnalytics } from '@/lib/supabase/ownerQueries';
import { RetentionContent } from './RetentionContent';

export default async function RetentionPage() {
  const { client, tenantId } = await requireOwnerContext();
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
