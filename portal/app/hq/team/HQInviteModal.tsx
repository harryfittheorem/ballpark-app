'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button, Input, Modal, Select } from '@/components/ui';
import type { HQLocation } from '@/lib/supabase/hqQueries';

interface Props {
  onClose: () => void;
  locations: HQLocation[];
}

type Role = 'coach' | 'admin' | 'owner' | 'super_admin';

export function HQInviteModal({ onClose, locations }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const [form, setForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    role: 'coach' as Role,
    tenantSlug: '',
    locationId: '',
  });

  const set = <K extends keyof typeof form>(k: K, v: typeof form[K]) =>
    setForm(prev => ({ ...prev, [k]: v }));

  const handleTenantChange = (slug: string) =>
    setForm(prev => ({ ...prev, tenantSlug: slug, locationId: '' }));

  const tenantLocations = locations.filter(l => l.tenantSlug === form.tenantSlug);
  const tenants = Array.from(
    new Map(locations.map(l => [l.tenantSlug, l.tenantName])).entries()
  ).map(([slug, name]) => ({ slug, name }));

  const isSuperAdmin = form.role === 'super_admin';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError(null);

    // Show confirmation step for super_admin role.
    if (isSuperAdmin && !confirming) {
      setConfirming(true);
      return;
    }

    setLoading(true);
    try {
      if (isSuperAdmin) {
        const res = await fetch('/api/hq/invite/superadmin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: form.email,
            firstName: form.firstName,
            lastName: form.lastName,
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? 'Failed to send invite');
      } else {
        const payload: Record<string, string> = {
          email: form.email,
          firstName: form.firstName,
          lastName: form.lastName,
          role: form.role,
          tenantSlug: form.tenantSlug,
        };
        if (form.role === 'coach' && form.locationId) {
          payload.locationId = form.locationId;
        }
        const idemKey = crypto.randomUUID();
        const res = await fetch('/api/hq/invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({ ...payload, idempotencyKey: idemKey }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? 'Failed to send invite');
      }
      setSuccess(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
      setConfirming(false);
    } finally {
      setLoading(false);
    }
  }

  const errorBox = error && (
    <div role="alert" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' }}>
      {error}
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Invite Team Member"
      footer={success ? (
        <Button type="button" onClick={onClose}>Done</Button>
      ) : confirming ? <>
        <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Back</Button>
        <Button type="button" loading={loading} onClick={handleSubmit as unknown as React.MouseEventHandler<HTMLButtonElement>}>Yes, Send Invite</Button>
      </> : <>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="hq-invite-member" loading={loading}>{isSuperAdmin ? 'Continue →' : 'Send Invite'}</Button>
      </>}
    >
      {success ? (
        <div className="flex flex-col items-center py-6 text-center" role="status">
          <CheckCircle2 size={48} className="mb-4" style={{ color: 'var(--ui-success)' }} />
          <h3 className="m-0 mb-2 font-display text-lg" style={{ color: 'var(--ui-text)' }}>Invite sent!</h3>
          <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--ui-text-2)' }}>
            An email has been sent to <strong style={{ color: 'var(--ui-text)' }}>{form.email}</strong> with instructions to activate their account.
          </p>
        </div>
      ) : confirming ? (
        /* Confirmation step for super_admin */
        <div className="grid gap-4">
          <div className="flex items-start gap-3 rounded-lg border px-4 py-3.5" style={{ background: 'var(--ui-warning-bg)', borderColor: 'color-mix(in srgb, var(--ui-warning) 35%, transparent)' }}>
            <AlertTriangle size={18} className="mt-px shrink-0" style={{ color: 'var(--ui-warning)' }} />
            <div>
              <div className="mb-1 text-[13px] font-bold" style={{ color: 'var(--ui-warning)' }}>Full network access</div>
              <div className="text-xs leading-relaxed" style={{ color: 'var(--ui-text-2)' }}>
                This role gives <strong>{form.firstName} {form.lastName}</strong> complete access to all
                franchise locations, financial data, and administrative controls across the entire Clubhouse by Infinite Hitting network.
              </div>
            </div>
          </div>
          <p className="m-0 text-[13px]" style={{ color: 'var(--ui-text)' }}>
            Send a super admin invitation to <strong>{form.email}</strong>?
          </p>
          {errorBox}
        </div>
      ) : (
        <form id="hq-invite-member" onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Input id="hq-invite-first" label="First Name *" required value={form.firstName} onChange={e => set('firstName', e.target.value)} placeholder="Mike" />
            <Input id="hq-invite-last" label="Last Name *" required value={form.lastName} onChange={e => set('lastName', e.target.value)} placeholder="Anderson" />
          </div>
          <Input id="hq-invite-email" label="Email *" type="email" required value={form.email} onChange={e => set('email', e.target.value)} placeholder="coach@infinitehitting.com" />
          <Select id="hq-invite-role" label="Role *" value={form.role} onChange={e => set('role', e.target.value as Role)}>
            <option value="coach">Coach</option>
            <option value="admin">Admin</option>
            <option value="owner">Owner</option>
            <option value="super_admin">HQ Admin</option>
          </Select>

          {/* HQ Admin notice */}
          {isSuperAdmin && (
            <div className="rounded-lg border px-3 py-2.5 text-xs leading-relaxed" style={{ background: 'var(--ui-raised)', borderColor: 'var(--ui-line-gold)', color: 'var(--ui-accent)' }}>
              HQ Admin gives full access to all franchise locations and the entire Clubhouse by Infinite Hitting network.
              A confirmation step will follow.
            </div>
          )}

          {/* Franchise + Location — not shown for HQ Admin */}
          {!isSuperAdmin && (
            <>
              <Select id="hq-invite-franchise" label="Franchise *" required value={form.tenantSlug} onChange={e => handleTenantChange(e.target.value)}>
                <option value="">Select a franchise…</option>
                {tenants.map(t => (
                  <option key={t.slug} value={t.slug}>{t.name}</option>
                ))}
              </Select>
              {form.role === 'coach' && tenantLocations.length > 0 && (
                <Select id="hq-invite-location" label="Primary Location" helper="The facility this coach will be based at." value={form.locationId} onChange={e => set('locationId', e.target.value)}>
                  <option value="">No specific location</option>
                  {tenantLocations.map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </Select>
              )}
            </>
          )}
          {errorBox}
        </form>
      )}
    </Modal>
  );
}
