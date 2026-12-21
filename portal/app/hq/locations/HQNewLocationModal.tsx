'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Input, Modal } from '@/components/ui';
import { DEFAULT_PROCESSING_FEE_CONFIG } from '@/lib/stripe/processingFees';

interface Props {
  onClose: () => void;
}

export function HQNewLocationModal({ onClose }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const [form, setForm] = useState({
    tenantName: '',
    tenantSlug: '',
    locationName: '',
    city: '',
    state: '',
    isNewTenant: true,
    existingTenantSlug: '',
    oneOffPercent: DEFAULT_PROCESSING_FEE_CONFIG.one_off_percent.toFixed(2),
    oneOffFixedDollars: (DEFAULT_PROCESSING_FEE_CONFIG.one_off_fixed_cents / 100).toFixed(2),
    recurringPercent: DEFAULT_PROCESSING_FEE_CONFIG.recurring_percent.toFixed(2),
    precreateStripeAccount: true,
    ownerFirstName: '',
    ownerLastName: '',
    ownerEmail: '',
  });

  const set = (k: keyof typeof form, v: string | boolean) =>
    setForm(prev => ({ ...prev, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setWarnings([]);

    const oneOffPercent = parseFloat(form.oneOffPercent);
    const oneOffFixedCents = Math.round(parseFloat(form.oneOffFixedDollars) * 100);
    const recurringPercent = parseFloat(form.recurringPercent);
    if (
      isNaN(oneOffPercent) || oneOffPercent < 0 || oneOffPercent > 25 ||
      isNaN(oneOffFixedCents) || oneOffFixedCents < 0 || oneOffFixedCents > 500 ||
      isNaN(recurringPercent) || recurringPercent < 0 || recurringPercent > 25
    ) {
      setError('Enter valid blended processing rates (0–25%, fixed $0.00–$5.00).');
      return;
    }

    const trimmedOwnerEmail = form.ownerEmail.trim();
    if (trimmedOwnerEmail && (!form.ownerFirstName.trim() || !form.ownerLastName.trim())) {
      setError('Enter both first and last name to invite the location owner.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/hq/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isNewTenant: form.isNewTenant,
          tenantName: form.tenantName,
          tenantSlug: form.tenantSlug,
          existingTenantSlug: form.existingTenantSlug,
          locationName: form.locationName,
          city: form.city,
          state: form.state,
          processingFeeConfig: {
            one_off_percent: oneOffPercent,
            one_off_fixed_cents: oneOffFixedCents,
            recurring_percent: recurringPercent,
          },
          precreateStripeAccount: form.precreateStripeAccount,
          ownerFirstName: form.ownerFirstName.trim() || undefined,
          ownerLastName: form.ownerLastName.trim() || undefined,
          ownerEmail: trimmedOwnerEmail || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to create location');

      const nextWarnings = [body.stripeWarning, body.inviteWarning].filter(Boolean) as string[];
      router.refresh();
      if (nextWarnings.length > 0) {
        setWarnings(nextWarnings);
        return;
      }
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
      description="Create a location, configure its blended processing rate, pre-create Clubhouse Payments, and optionally invite the owner."
      footer={<>
        <Button type="button" variant="secondary" onClick={onClose}>
          {warnings.length > 0 ? 'Done' : 'Cancel'}
        </Button>
        {warnings.length === 0 && (
          <Button type="submit" form="hq-new-location" loading={loading}>
            {form.ownerEmail.trim() ? 'Create Location & Invite Owner' : 'Create Location'}
          </Button>
        )}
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

        <div className="ui-section-label border-t pt-4" style={{ borderColor: 'var(--ui-line)' }}>
          Clubhouse Payments &amp; Blended Rates
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Input
            id="hq-fee-oneoff-pct"
            label="One-Off (%)"
            type="number"
            min="0"
            max="25"
            step="0.01"
            value={form.oneOffPercent}
            onChange={e => set('oneOffPercent', e.target.value)}
          />
          <Input
            id="hq-fee-oneoff-fixed"
            label="Fixed ($)"
            type="number"
            min="0"
            max="5"
            step="0.01"
            value={form.oneOffFixedDollars}
            onChange={e => set('oneOffFixedDollars', e.target.value)}
          />
          <Input
            id="hq-fee-recurring-pct"
            label="Recurring (%)"
            type="number"
            min="0"
            max="25"
            step="0.01"
            value={form.recurringPercent}
            onChange={e => set('recurringPercent', e.target.value)}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-[13px]" style={{ color: 'var(--ui-text)' }}>
          <input
            type="checkbox"
            checked={form.precreateStripeAccount}
            onChange={e => set('precreateStripeAccount', e.target.checked)}
          />
          <span>Pre-create embedded Clubhouse Payments (Stripe) account</span>
        </label>

        <div className="ui-section-label border-t pt-4" style={{ borderColor: 'var(--ui-line)' }}>
          Location Owner Invite (Optional)
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Input
            id="hq-owner-first"
            label="Owner First Name"
            value={form.ownerFirstName}
            onChange={e => set('ownerFirstName', e.target.value)}
            placeholder="e.g. Jordan"
          />
          <Input
            id="hq-owner-last"
            label="Owner Last Name"
            value={form.ownerLastName}
            onChange={e => set('ownerLastName', e.target.value)}
            placeholder="e.g. Rivera"
          />
        </div>
        <Input
          id="hq-owner-email"
          label="Owner Email"
          type="email"
          value={form.ownerEmail}
          onChange={e => set('ownerEmail', e.target.value)}
          placeholder="owner@facility.com"
          helper="If filled, sends a branded owner invitation immediately after creating the location."
        />

        {warnings.length > 0 && (
          <div role="status" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-warning-bg, rgba(245,158,11,0.12))', color: 'var(--ui-warning-text, #d97706)' }}>
            {warnings.map((w, i) => <div key={i}>{w}</div>)}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' }}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
