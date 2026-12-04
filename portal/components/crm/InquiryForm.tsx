"use client";
import { useRef, useState } from 'react';
import { GlassAlert, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

const FIELDS = [
  ['adult_name', 'Guardian name', 'text'],
  ['athlete_name', 'Athlete name', 'text'],
  ['age', 'Athlete age', 'number'],
  ['phone', 'Phone with country code', 'tel'],
  ['program', 'Program interest', 'text'],
] as const;

export default function InquiryForm({ sourceId, preview }: { sourceId: string; preview: boolean }) {
  const event = useRef('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <GlassPublicFrame>
      <section className="gx-panel gx-auth gx-inquiry">
        <header className="gx-auth-head">
          <div className="gx-auth-heading">
            <p className="gx-auth-eyebrow">Clubhouse · Infinite Hitting</p>
            <h1 className="gx-auth-title">Ask about an evaluation</h1>
          </div>
        </header>
        <div className="gx-auth-body">
          {preview && <GlassAlert tone="warning" role="status">Synthetic staging form · no family will be contacted</GlassAlert>}
          <p className="gx-auth-text">This records your inquiry for staff review. It does not reserve an opening or enroll you in marketing.</p>
          <form
            className="gx-inquiry-form"
            aria-busy={busy || undefined}
            onSubmit={async e => {
              e.preventDefault(); setBusy(true); setMessage('');
              if (!event.current) event.current = crypto.randomUUID();
              const data = Object.fromEntries(new FormData(e.currentTarget));
              try {
                const r = await fetch(`/api/crm/ingress/native${preview ? '?preview=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, age: Number(data.age), source_id: sourceId, event_id: event.current }) });
                const b = await r.json(); if (!r.ok) throw new Error(b.error);
                setMessage(b.received ? 'Inquiry received for staff review.' : 'Inquiry retained for identity review. No booking or outreach was started.');
              } catch (f) { setMessage(f instanceof Error ? f.message : 'Unable to confirm inquiry'); }
              finally { setBusy(false); }
            }}
          >
            {FIELDS.map(([name, label, type]) => (
              <Input
                key={name}
                id={`inquiry-${name}`}
                name={name}
                type={type}
                label={label}
                required
                maxLength={120}
                min={type === 'number' ? 1 : undefined}
                max={type === 'number' ? 120 : undefined}
                className="gx-inquiry-input"
              />
            ))}
            <Button type="submit" size="lg" block loading={busy} loadingLabel="Submitting…">Send inquiry</Button>
          </form>
          {message && <p role="status" className="gx-alert gx-alert--status">{message}</p>}
        </div>
      </section>
    </GlassPublicFrame>
  );
}
