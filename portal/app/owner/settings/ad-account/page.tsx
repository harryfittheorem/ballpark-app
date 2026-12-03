import { AdAccountSettings } from '@/components/marketing/AdAccountSettings';
import { PageHeader } from '@/components/owner/ui';
import { requireOwnerContext } from '@/lib/ownerAccess';

export const metadata = { title: 'Ad account — Clubhouse' };

/** Owners. The API limits the list to locations this login belongs to. */
export default async function OwnerAdAccountPage() {
  await requireOwnerContext();
  return (
    <div>
      <PageHeader
        title="Ad account"
        subtitle="Link each of your locations to the Meta ad account Clubhouse reports on."
      />
      <div style={{ padding: '28px 32px' }}>
        <AdAccountSettings mode="location" />
      </div>
    </div>
  );
}
