import { ownerPage } from '@/lib/owner/scope';
import { AdAccountSettings } from '@/components/marketing/AdAccountSettings';
import { OwnerFacebookLeadFormsPanel } from '@/components/marketing/OwnerFacebookLeadFormsPanel';
import { OCard, PageHeader } from '@/components/owner/ui';
import { requireOwnerContext } from '@/lib/ownerAccess';

export const metadata = { title: 'Ad account & Lead Forms — Clubhouse' };

/** Owners. The API limits the list to locations this login belongs to. */
async function OwnerAdAccountPage() {
  await requireOwnerContext();
  return (
    <div>
      <PageHeader
        title="Ad account & Lead Forms"
        subtitle="Link each location to its Meta ad account and connect Facebook Lead Forms to Clubhouse CRM."
      />
      <div style={{ padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: 24 }}>
        <OCard>
          <div style={{ padding: '4px 4px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 12 }}>
              Meta Ad Account
            </div>
            <AdAccountSettings mode="location" />
          </div>
        </OCard>
        <OCard>
          <div style={{ padding: '4px 4px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 12 }}>
              Facebook Lead Forms
            </div>
            <OwnerFacebookLeadFormsPanel returnView="owner_ad_account" />
          </div>
        </OCard>
      </div>
    </div>
  );
}

export default ownerPage(OwnerAdAccountPage);
