import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRetentionDataset } from '@/lib/retention/queries';
import { getLTVData, getPauseAnalytics } from '@/lib/supabase/ownerQueries';
import { RetentionContent } from './RetentionContent';

export default async function RetentionPage() {
  const { client, tenantId } = await requireOwnerContext();
  const [data, ltvData, networkData, pauseAnalytics] = await Promise.all([
    getRetentionDataset(client, { kind: 'owner', tenantId }),
    getLTVData(client, tenantId),
    getRetentionDataset(client, { kind: 'network' }).catch(() => null),
    getPauseAnalytics(client, tenantId).catch(() => null),
  ]);
  return <RetentionContent data={data} ltvData={ltvData} networkData={networkData} pauseAnalytics={pauseAnalytics} />;
}
