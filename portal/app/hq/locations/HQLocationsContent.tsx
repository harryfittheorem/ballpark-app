'use client';

import { useState } from 'react';
import { MapPin, Plus, CheckCircle2, AlertCircle, Clock, XCircle, Pencil, ShieldAlert } from 'lucide-react';
import { Badge, Button, IconButton, Table, Td, Th, Tr, type BadgeTone } from '@/components/ui';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import type { HQLocation } from '@/lib/supabase/hqQueries';
import { formatProcessingFeeSummary } from '@/lib/stripe/processingFees';
import { HQNewLocationModal } from './HQNewLocationModal';
import { HQEditLocationModal } from './HQEditLocationModal';

interface Props {
  locations: HQLocation[];
}

function stripeStatusChip(status: string) {
  const map: Record<string, { label: string; tone: BadgeTone; icon: React.ElementType }> = {
    connected:     { label: 'Connected',     tone: 'success', icon: CheckCircle2 },
    pending:       { label: 'Pending',       tone: 'warning', icon: Clock },
    restricted:    { label: 'Restricted',    tone: 'danger',  icon: AlertCircle },
    not_connected: { label: 'Not Connected', tone: 'neutral', icon: XCircle },
  };
  const s = map[status] ?? map.not_connected;
  const Icon = s.icon;
  return (
    <Badge tone={s.tone} pill className="inline-flex items-center gap-1">
      <Icon size={11} />
      {s.label}
    </Badge>
  );
}

export function HQLocationsContent({ locations }: Props) {
  const [showNewModal, setShowNewModal] = useState(false);
  const [editLocation, setEditLocation] = useState<HQLocation | null>(null);

  const alertedLocations = locations.filter(
    l => l.payoutAlertStatus !== 'none' || l.openDisputeCount > 0 || l.stripeStatus === 'restricted',
  );

  return (
    <div style={{ padding: 28 }}>
      <HQPageHeader
        title="Locations"
        subtitle={`${locations.length} location${locations.length !== 1 ? 's' : ''} across the network`}
        actions={<Button icon={<Plus size={15} />} onClick={() => setShowNewModal(true)}>New Location</Button>}
      />

      {alertedLocations.length > 0 && (
        <div
          role="alert"
          style={{
            marginBottom: 18,
            padding: '14px 16px',
            borderRadius: 10,
            background: 'rgba(220, 38, 38, 0.08)',
            border: '1px solid rgba(220, 38, 38, 0.35)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <ShieldAlert size={18} style={{ color: '#dc2626', flexShrink: 0, marginTop: 1 }} />
          <div style={{ fontSize: 13 }}>
            <div style={{ fontWeight: 700, color: '#dc2626' }}>
              Payout &amp; Verification Alerts ({alertedLocations.length} location{alertedLocations.length === 1 ? '' : 's'})
            </div>
            <div style={{ marginTop: 4, color: 'var(--ui-text)', lineHeight: 1.5 }}>
              {alertedLocations.map(loc => (
                <div key={loc.id}>
                  <strong>{loc.name}:</strong>{' '}
                  {loc.payoutAlertMessage ||
                    (loc.openDisputeCount > 0
                      ? `${loc.openDisputeCount} open card dispute${loc.openDisputeCount === 1 ? '' : 's'}.`
                      : 'Stripe verification or payout action required.')}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Table caption="Locations">
        <thead>
          <tr>
            {['Location', 'Tenant', 'Region', 'Clubhouse Payments', 'Members', 'Processing Rate', 'Status'].map(h => <Th key={h}>{h}</Th>)}
            <Th><span className="sr-only">Actions</span></Th>
          </tr>
        </thead>
        <tbody>
          {locations.length === 0 ? (
            <tr>
              <Td colSpan={8} align="center" className="py-10" style={{ color: 'var(--ui-text-2)' }}>
                No locations yet. Click &ldquo;New Location&rdquo; to add one.
              </Td>
            </tr>
          ) : (
            locations.map(loc => (
              <Tr key={loc.id} style={{ opacity: loc.isActive ? 1 : 0.6 }}>
                <Td>
                  <div className="flex items-center gap-2">
                    <div className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg" style={{ background: 'rgb(var(--ui-gold-deep-rgb) / 0.16)', color: 'var(--ui-accent)' }}>
                      <MapPin size={14} />
                    </div>
                    <div>
                      <div className="font-semibold" style={{ color: 'var(--ui-text)' }}>{loc.name}</div>
                      <div className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{loc.id.slice(0, 8)}…</div>
                    </div>
                  </div>
                </Td>
                <Td>
                  <div className="font-medium">{loc.tenantName}</div>
                  <div className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{loc.tenantSlug}</div>
                </Td>
                <Td style={{ color: 'var(--ui-text-2)' }}>
                  {[loc.city, loc.state].filter(Boolean).join(', ') || '—'}
                </Td>
                <Td>
                  <div className="flex flex-col gap-1">
                    {stripeStatusChip(loc.stripeStatus)}
                    {(loc.payoutAlertStatus !== 'none' || loc.openDisputeCount > 0) && (
                      <Badge tone="danger" pill className="inline-flex items-center gap-1 w-fit">
                        <ShieldAlert size={10} />
                        {loc.payoutAlertStatus === 'payout_failed'
                          ? 'Payout Failed'
                          : loc.openDisputeCount > 0
                            ? `${loc.openDisputeCount} Dispute${loc.openDisputeCount === 1 ? '' : 's'}`
                            : 'Action Required'}
                      </Badge>
                    )}
                  </div>
                </Td>
                <Td className="font-semibold tabular-nums">{loc.memberCount.toLocaleString()}</Td>
                <Td className="text-xs tabular-nums" style={{ color: 'var(--ui-text-2)' }}>
                  {formatProcessingFeeSummary(loc.processingFeeConfig)}
                </Td>
                <Td>
                  <Badge tone={loc.isActive ? 'success' : 'danger'} pill>{loc.isActive ? 'Active' : 'Inactive'}</Badge>
                </Td>
                <Td align="right">
                  <IconButton label="Edit location" size="sm" variant="secondary" icon={<Pencil size={12} />} onClick={() => setEditLocation(loc)} />
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </Table>

      {showNewModal && <HQNewLocationModal onClose={() => setShowNewModal(false)} />}
      {editLocation && <HQEditLocationModal location={editLocation} onClose={() => setEditLocation(null)} />}
    </div>
  );
}
