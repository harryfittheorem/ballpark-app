'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Input, Modal } from '@/components/ui';

interface Props {
  onClose: () => void;
}

export function HQNewLocationModal({ onClose }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    tenantName: '',
    tenantSlug: '',
    locationName: '',
    city: '',
    state: '',
    isNewTenant: true,
    existingTenantSlug: '',
  });

  const set = (k: keyof typeof form, v: string | boolean) =>
    setForm(prev => ({ ...prev, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/hq/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to create location');
      router.refresh();
      onClose();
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
      title="New Location"
      description="Create a location under a new or existing franchise."
      footer={<>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="hq-new-location" loading={loading}>Create Location</Button>
      </>}
    >
      <form id="hq-new-location" onSubmit={handleSubmit} className="grid gap-4">
        <div className="ui-field">
          <span className="ui-label">Franchise</span>
          <div className="ui-segmented" role="group" aria-label="Franchise">
            {[
              { value: true, label: 'New Franchise' },
              { value: false, label: 'Existing Franchise' },
            ].map(opt => (
              <button
                key={String(opt.value)}
                type="button"
                className="ui-segmented-option"
                aria-pressed={form.isNewTenant === opt.value}
                onClick={() => set('isNewTenant', opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {form.isNewTenant ? (
          <>
            <Input
              id="hq-new-tenant-name" label="Franchise Name *" required value={form.tenantName}
              onChange={e => set('tenantName', e.target.value)}
              placeholder="e.g. Infinite Hitting Phoenix"
            />
            <Input
              id="hq-new-tenant-slug" label="URL Slug *" required value={form.tenantSlug}
              onChange={e => set('tenantSlug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              placeholder="e.g. infinitehitting-phoenix"
            />
          </>
        ) : (
          <Input
            id="hq-existing-tenant-slug" label="Existing Franchise Slug *" required value={form.existingTenantSlug}
            onChange={e => set('existingTenantSlug', e.target.value)}
            placeholder="e.g. infinitehitting"
          />
        )}

        <div className="ui-section-label border-t pt-4" style={{ borderColor: 'var(--ui-line)' }}>Location Details</div>

        <Input
          id="hq-new-location-name" label="Location Name *" required value={form.locationName}
          onChange={e => set('locationName', e.target.value)}
          placeholder="e.g. Dallas North"
        />
        <div className="grid grid-cols-[2fr_1fr] gap-3">
          <Input id="hq-new-location-city" label="City" value={form.city} onChange={e => set('city', e.target.value)} placeholder="e.g. Dallas" />
          <Input id="hq-new-location-state" label="State" value={form.state} onChange={e => set('state', e.target.value)} placeholder="TX" maxLength={2} />
        </div>

        {error && (
          <div role="alert" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' }}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
