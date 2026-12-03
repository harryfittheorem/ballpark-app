'use client';

import { useState } from 'react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { PageHeader, OCard, OButton, Chip } from '@/components/owner/ui';
import { Package, Plus } from 'lucide-react';

type Pack = {
  id: string; planName: string; kidName: string; parentName: string;
  parentEmail: string; parentPhone: string | null;
  sessionsRemaining: number; sessionsTotal: number;
  expiresAt: string | null; status: string; amountCents: number;
};

type SessionType = {
  id: string; name: string; category: string; durationMinutes: number; basePriceCents: number;
};

type Props = { packs: Pack[]; sessionTypes: SessionType[]; tenantId: string };

type AssignForm = { athleteName: string; email: string; phone: string; sessionTypeId: string; sessions: string; priceDollars: string; notes: string };
const EMPTY_FORM: AssignForm = { athleteName: '', email: '', phone: '', sessionTypeId: '', sessions: '8', priceDollars: '', notes: '' };

export function PacksContent({ packs, sessionTypes }: Props) {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<AssignForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const field = (key: keyof AssignForm) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm(prev => ({ ...prev, [key]: e.target.value })),
  });

  const inputStyle: React.CSSProperties = {
    display: 'block', width: '100%', padding: '9px 12px', marginTop: 4,
    border: `1px solid ${brand.border}`, borderRadius: 7, fontSize: 13,
    color: brand.text, background: brand.surface, fontFamily: fonts.body, outline: 'none', boxSizing: 'border-box',
  };

  const selectedType = sessionTypes.find(t => t.id === form.sessionTypeId);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!form.sessionTypeId) { setError('Select a session type.'); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/owner/packs/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          athleteName: form.athleteName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          sessionTypeId: form.sessionTypeId,
          sessions: parseInt(form.sessions, 10),
          priceCents: Math.round(parseFloat(form.priceDollars || '0') * 100),
          notes: form.notes.trim() || null,
        }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Failed to assign pack');
      setSuccess('Pack assigned successfully!');
      setForm(EMPTY_FORM);
      setShowForm(false);
      setTimeout(() => setSuccess(''), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Session Packs"
        subtitle={`${packs.length} active pack${packs.length !== 1 ? 's' : ''}`}
        actions={
          <OButton variant="gold" icon={Plus} onClick={() => { setShowForm(v => !v); setError(''); }}>
            {showForm ? 'Cancel' : 'Assign Pack'}
          </OButton>
        }
      />

      <div style={{ padding: '0 clamp(14px, 3vw, 30px) 32px' }}>

        {success && (
          <div style={{ background: 'rgba(74,222,128,0.1)', border: `1px solid ${brand.success}`, borderRadius: 8, padding: '12px 16px', marginBottom: 16, color: brand.success, fontWeight: 600, fontSize: 13 }}>
            {success}
          </div>
        )}

        {showForm && (
          <OCard style={{ marginBottom: 24, padding: 24 }}>
            <div style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display, color: brand.text, marginBottom: 16 }}>
              Assign Session Pack
            </div>
            {error && <p style={{ color: brand.danger, fontSize: 13, marginBottom: 12 }}>{error}</p>}
            <form onSubmit={handleAssign}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Athlete Name
                    <input required style={inputStyle} placeholder="First Last" {...field('athleteName')} />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Parent Email
                    <input required type="email" style={inputStyle} placeholder="parent@email.com" {...field('email')} />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Parent Phone
                    <input type="tel" style={inputStyle} placeholder="Optional" {...field('phone')} />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Session Type
                    <select required style={inputStyle} {...field('sessionTypeId')}>
                      <option value="">Select type</option>
                      {sessionTypes.map(t => (
                        <option key={t.id} value={t.id}>{t.name} ({t.durationMinutes} min)</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Number of Sessions
                    <input required type="number" min="1" max="52" style={inputStyle} {...field('sessions')} />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Total Price ($)
                    <input required type="number" min="0" step="0.01" style={inputStyle}
                      placeholder={selectedType ? `Suggested: $${(selectedType.basePriceCents * parseInt(form.sessions || '1', 10) / 100).toFixed(2)}` : '0.00'}
                      {...field('priceDollars')} />
                  </label>
                </div>
              </div>
              <div style={{ marginTop: 16 }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Notes (optional)
                  <textarea style={{ ...inputStyle, resize: 'vertical' }} rows={2} {...field('notes')} />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <OButton variant="secondary" type="button" onClick={() => { setShowForm(false); setForm(EMPTY_FORM); setError(''); }}>Cancel</OButton>
                <OButton variant="gold" type="submit" disabled={busy}>{busy ? 'Assigning…' : 'Assign Pack'}</OButton>
              </div>
            </form>
          </OCard>
        )}

        {packs.length === 0 && !showForm ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <Package size={40} color={brand.goldDeep} style={{ marginBottom: 12, opacity: 0.7 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 6 }}>No active packs</div>
            <div style={{ fontSize: 13, color: brand.textMuted }}>Use &quot;Assign Pack&quot; to create a session pack for a member.</div>
          </OCard>
        ) : packs.length > 0 ? (
          <OCard>
            <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
            <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: `2px solid ${brand.border}` }}>
                  {['Athlete', 'Parent', 'Pack', 'Sessions', 'Expires', 'Value', 'Status'].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontSize: 10, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.6, textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {packs.map((p, i) => {
                  const pctUsed = p.sessionsTotal > 0 ? Math.round(((p.sessionsTotal - p.sessionsRemaining) / p.sessionsTotal) * 100) : 0;
                  const isLow = p.sessionsRemaining <= 2;
                  return (
                    <tr key={p.id} style={{ borderBottom: i < packs.length - 1 ? `1px solid ${brand.border}` : 'none' }}>
                      <td style={{ padding: '12px 14px', fontWeight: 600 }}>{p.kidName}</td>
                      <td style={{ padding: '12px 14px', color: brand.textMuted }}>{p.parentName}</td>
                      <td style={{ padding: '12px 14px', color: brand.textMuted }}>{p.planName}</td>
                      <td style={{ padding: '12px 14px' }}>
                        <span style={{ color: isLow ? brand.danger : brand.text, fontWeight: 700, fontFamily: fonts.mono }}>
                          {p.sessionsRemaining}/{p.sessionsTotal}
                        </span>
                        <div style={{ width: 60, height: 4, background: brand.border, borderRadius: 2, marginTop: 4, overflow: 'hidden' }}>
                          <div className="gx-grow-x" style={{ width: `${pctUsed}%`, height: '100%', background: isLow ? brand.danger : brand.goldDeep }} />
                        </div>
                      </td>
                      <td style={{ padding: '12px 14px', color: p.expiresAt && new Date(p.expiresAt) < new Date() ? brand.danger : brand.textMuted, fontSize: 12 }}>
                        {p.expiresAt ? new Date(p.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                      </td>
                      <td style={{ padding: '12px 14px', fontFamily: fonts.mono, color: brand.text }}>${(p.amountCents / 100).toFixed(0)}</td>
                      <td style={{ padding: '12px 14px' }}>
                        <Chip color={p.status === 'active' ? 'success' : 'default'}>{p.status}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </OCard>
        ) : null}
      </div>
    </div>
  );
}
