import { ownerPage } from '@/lib/owner/scope';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Notice, StaffPage, StaffPageHeader, StaffSection } from '@/components/staff/StaffUI';
import {
  getReceiptFamily,
  hasReceipt,
  listFamilyPayments,
  requireReceiptsAdmin,
  searchReceiptFamilies,
} from '@/lib/adminReceipts';

export const dynamic = 'force-dynamic';

async function AdminReceiptsPage({ searchParams }: {
  searchParams?: Promise<{ q?: string; family?: string }>;
}) {
  const [sp, scope] = await Promise.all([searchParams, requireReceiptsAdmin()]);
  const query = (sp?.q ?? '').trim();
  const family = sp?.family ? await getReceiptFamily(scope, sp.family) : null;
  const matches = !family && query ? await searchReceiptFamilies(scope, query) : [];
  const payments = family ? await listFamilyPayments(scope, family.id) : [];

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: '/admin', label: 'Back to admin' }}
        eyebrow="Members"
        title="Member Receipts"
        description="Search for a member at your locations to see their payments and open receipts."
      />

      {!scope.locationIds.length && (
        <Notice tone="warning">No location is assigned to your account. Ask the owner to assign one.</Notice>
      )}
      {sp?.family && !family && <Notice tone="danger">That member is not at one of your locations.</Notice>}

      <Card padding="lg">
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input id="q" name="q" label="Member" defaultValue={query} minLength={2} required
              placeholder="Athlete, parent, email or phone" />
          </div>
          <Button type="submit" variant="primary">Search</Button>
        </form>
      </Card>

      {!family && query && (
        <StaffSection title="Members">
          {!matches.length ? <p>No members at your locations match that search.</p> : (
            <Card padding="none" className="overflow-hidden">
              <ul className="st-list">
                {matches.map((f) => (
                  <li key={f.id} className="st-row is-hoverable">
                    <Link className="st-row-main" href={`/admin/receipts?family=${f.id}`}>
                      <strong>{f.athletes.join(', ') || f.parent}</strong>
                      <span className="block text-sm text-cream-light">{f.parent}{f.email ? ` · ${f.email}` : ''}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </StaffSection>
      )}

      {family && (
        <StaffSection title={`Payments for ${family.athletes.join(', ') || family.parent}`}>
          {!payments.length ? <p>No recorded payments for this member.</p> : (
            <Card padding="none" className="overflow-hidden">
              <ul className="st-list">
                {payments.map((p) => (
                  <li key={p.id} className="st-row flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="st-row-main">
                      <strong>{p.item}</strong>
                      <p className="m-0 text-sm text-cream-light">
                        {new Date(p.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        {' · '}${(p.amount_cents / 100).toFixed(2)}
                        {' · '}{p.payment_method ?? 'Unknown method'}
                        {' · '}{p.status}
                      </p>
                    </div>
                    {hasReceipt(p) ? (
                      <LinkButton href={`/admin/receipts/${p.id}`} target="_blank" rel="noreferrer" prefetch={false} size="sm" variant="secondary">
                        View receipt
                      </LinkButton>
                    ) : <span className="text-sm text-fg-3">No receipt</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </StaffSection>
      )}
    </StaffPage>
  );
}

export default ownerPage(AdminReceiptsPage);
