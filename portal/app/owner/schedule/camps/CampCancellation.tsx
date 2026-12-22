'use client';

import { useCallback, useEffect, useState } from 'react';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import CRMBulkMessageModal from '@/components/crm/CRMBulkMessageModal';
import { OButton } from '@/components/owner/ui';
import { EMPTY_FILTERS } from '@/lib/crm/contacts-model';
import { brand } from '@/lib/ownerBrandTokens';
import { fetchCampCancellation } from './actions';
import '@/components/crm/crm.css';
import '@/components/crm/experience.css';
import '@/components/crm/contacts-experience.css';
import '@/components/crm/ghl-experience.css';

type Data = Extract<Awaited<ReturnType<typeof fetchCampCancellation>>, { ok: true }>;
type Family = Data['families'][number];

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function refundState(family: Family) {
  if (!family.paidCents) return family.unconfirmedCents ? 'Payment not confirmed: check Stripe' : 'No online payment on record';
  const state =
    family.refundedCents >= family.paidCents
      ? 'Refunded'
      : family.refundedCents > 0
        ? `Partly refunded (${money(family.refundedCents)})`
        : 'Not refunded';
  return family.checkedWithStripe ? state : `${state} in our records: check Stripe`;
}

/** Shown for a cancelled camp: who to refund by hand, and the notice nobody has sent yet. */
export function CampCancellation({ eventId, locationId, locationName }: { eventId: string; locationId: string; locationName: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [queued, setQueued] = useState('');

  const load = useCallback(async () => {
    setError('');
    setData(null);
    try {
      const result = await fetchCampCancellation(eventId);
      if (result.ok) setData(result);
      else setError(result.error);
    } catch {
      setError('The refund list could not be loaded. Try again.');
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const cell: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', borderBottom: `1px solid ${brand.border}`, verticalAlign: 'top' };

  return (
    <div style={{ marginTop: 14, borderTop: `1px solid ${brand.border}`, paddingTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>Refunds to make by hand</h3>
      {error && (
        <p role="alert" style={{ color: brand.dangerText }}>
          {error}{' '}
          <OButton variant="secondary" onClick={() => void load()}>
            Try again
          </OButton>
        </p>
      )}
      {!data && !error && <GlassInlineLoading label="Loading payments…" />}
      {data && (
        <>
          {data.families.length === 0 ? (
            <p style={{ color: brand.textMuted }}>No family has a registration or payment for this camp.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead>
                  <tr>
                    <th style={cell}>Family</th>
                    <th style={cell}>Players</th>
                    <th style={cell}>Paid</th>
                    <th style={cell}>Refund</th>
                  </tr>
                </thead>
                <tbody>
                  {data.families.map((family) => (
                    <tr key={family.familyId}>
                      <td style={cell}>
                        {family.parent}
                        <div style={{ color: brand.textMuted, fontSize: 12 }}>{[family.email, family.phone].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={cell}>{family.players.join(', ') || 'Not enrolled'}</td>
                      <td style={cell}>{money(family.paidCents)}</td>
                      <td style={cell}>{refundState(family)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.families.length > 0 && (
            <>
              <h3>Draft notice to these families</h3>
              {queued ? (
                <p role="status" style={{ color: brand.success }}>{queued}</p>
              ) : (
                <p style={{ color: brand.textMuted }}>Nothing has been sent from this page. Families who opted out are skipped.</p>
              )}
              <p style={{ marginBottom: 4 }}>
                <strong>{data.notice.subject}</strong>
              </p>
              <p style={{ whiteSpace: 'pre-wrap', marginTop: 0 }}>
                {data.notice.body.replaceAll('{{contact.first_name}}', '[first name]').replaceAll('{{location.name}}', locationName)}
              </p>
              <OButton variant="gold" onClick={() => setReviewing(true)}>
                Review notice
              </OButton>
            </>
          )}
        </>
      )}

      {reviewing && data && (
        <div className="clubhouse-crm crm-integrated">
          <div className="crm-ghl-contacts crm-ghl-live" style={{ padding: 0, minHeight: 0 }}>
            <CRMBulkMessageModal
              locationId={locationId}
              locationName={locationName}
              preview={false}
              initialChannel="email"
              selectionMode="ids"
              contactIds={data.notice.contactIds}
              filters={EMPTY_FILTERS}
              selectionSummary={data.notice.name.slice(0, 200)}
              draft={data.notice}
              onClose={() => setReviewing(false)}
              onLaunched={(batch) => {
                setReviewing(false);
                setQueued(`Notice queued for ${batch.eligible_count} ${batch.eligible_count === 1 ? 'family' : 'families'}.`);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
