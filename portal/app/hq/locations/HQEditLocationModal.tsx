'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import { Button, Input, Modal, Select } from '@/components/ui';
import type { HQLocation } from '@/lib/supabase/hqQueries';

interface Props {
  location: HQLocation;
  onClose: () => void;
}

const US_TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
];

export function HQEditLocationModal({ location, onClose }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: location.name,
    address: location.address ?? '',
    city: location.city ?? '',
    state: location.state ?? '',
    zip: location.zip ?? '',
    phone: location.phone ?? '',
    email: location.email ?? '',
    timezone: location.timezone ?? 'America/Chicago',
    isActive: location.isActive,
  });

  const set = <K extends keyof typeof form>(k: K, v: typeof form[K]) =>
    setForm(prev => ({ ...prev, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/hq/locations/${location.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to update location');
      setSuccess(true);
      router.refresh();
      setTimeout(onClose, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit Location"
      description={`${location.tenantName} · ${location.tenantSlug}`}
      footer={success ? undefined : <>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="hq-edit-location" loading={loading}>Save Changes</Button>
      </>}
    >
      {success ? (
        <div className="py-8 text-center" role="status">
          <CheckCircle2 size={40} className="mx-auto mb-3" style={{ color: 'var(--ui-success)' }} />
          <p className="m-0 font-semibold" style={{ color: 'var(--ui-text)' }}>Location updated.</p>
        </div>
      ) : (
        <form id="hq-edit-location" onSubmit={handleSubmit} className="grid gap-4">
          <Input id="hq-edit-location-name" label="Location Name *" required value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Dallas North" />
          <Input id="hq-edit-location-address" label="Address" value={form.address} onChange={e => set('address', e.target.value)} placeholder="123 Main St" />
          <div className="grid grid-cols-[2fr_1fr_1fr] gap-3">
            <Input id="hq-edit-location-city" label="City" value={form.city} onChange={e => set('city', e.target.value)} placeholder="Dallas" />
            <Input id="hq-edit-location-state" label="State" value={form.state} onChange={e => set('state', e.target.value)} placeholder="TX" maxLength={2} />
            <Input id="hq-edit-location-zip" label="ZIP" value={form.zip} onChange={e => set('zip', e.target.value)} placeholder="75001" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input id="hq-edit-location-phone" label="Phone" value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="(555) 555-5555" />
            <Input id="hq-edit-location-email" label="Email" type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="info@location.com" />
          </div>
          <Select id="hq-edit-location-timezone" label="Timezone" value={form.timezone} onChange={e => set('timezone', e.target.value)}>
            {US_TIMEZONES.map(tz => (
              <option key={tz} value={tz}>{tz.replace('America/', '').replace('Pacific/', '').replace(/_/g, ' ')}</option>
            ))}
          </Select>

          {/* Active toggle */}
          <div
            className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3.5"
            style={{
              background: form.isActive ? 'var(--ui-success-bg)' : 'var(--ui-danger-bg)',
              borderColor: `color-mix(in srgb, ${form.isActive ? 'var(--ui-success)' : 'var(--ui-danger)'} 35%, transparent)`,
            }}
          >
            <div>
              <div className="text-[13px] font-bold" style={{ color: form.isActive ? 'var(--ui-success)' : 'var(--ui-danger-text)' }}>
                {form.isActive ? 'Location Active' : 'Location Inactive'}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ui-text-2)' }}>
                {form.isActive
                  ? 'This location appears in booking flows.'
                  : 'Inactive locations are hidden from booking flows.'}
              </div>
            </div>
            <Button type="button" size="sm" variant={form.isActive ? 'danger' : 'secondary'} onClick={() => set('isActive', !form.isActive)}>
              {form.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          </div>

          {error && (
            <div role="alert" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' }}>
              {error}
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
