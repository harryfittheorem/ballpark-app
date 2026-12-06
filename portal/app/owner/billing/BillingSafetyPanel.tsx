'use client';

import { useEffect, useState } from 'react';
import { OButton, OCard, SectionHeader } from '@/components/owner/ui';

type Payment = { id: string; amount_cents: number; stripe_account_id: string; stripe_payment_intent_id: string; created_at: string };
type Adjustment = { id: string; payment_event_id: string; amount_cents: number; kind: string; state: string; reason: string };
type Evidence = {
  payments: Payment[]; adjustments: Adjustment[];
  agreements: { id: string; membership_id: string; stripe_account_id: string }[];
  issues: { id: string; object_id: string; issue: string; state: string; resolution: string | null }[];
};
type RefundDraft = { action: 'refund'; requestId: string; paymentId: string; amountCents: number; reason: string };
const storageKey = 'billing-refund-pending';
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function BillingSafetyPanel() {
  const [data, setData] = useState<Evidence | null>(null);
  const [message, setMessage] = useState('Loading billing safety evidence…');
  const [payment, setPayment] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [agreement, setAgreement] = useState('');
  const [pending, setPending] = useState<RefundDraft | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const res = await fetch('/api/owner/payments/safety', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body); setMessage('');
    } catch (e) { setData(null); setMessage(e instanceof Error ? e.message : 'Billing evidence unavailable'); }
  }
  useEffect(() => {
    void load();
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) setPending(JSON.parse(saved));
    } catch { setMessage('Saved refund request could not be read. Review the adjustment audit before starting another refund.'); }
  }, []);
  async function submit(body: RefundDraft | { action: 'reconcile'; agreementId: string }) {
    setBusy(true);
    try {
      const res = await fetch('/api/owner/payments/safety', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (body.action === 'refund') {
        if (result.result.state === 'succeeded' || result.result.state === 'failed' || result.result.state === 'canceled') {
          sessionStorage.removeItem(storageKey); setPending(null);
        }
        await load(); setMessage(`Refund status: ${result.result.state}. Original payment remains in the ledger.`);
      } else { await load(); setMessage(`Reconciliation examined ${result.result.examined} records; ${result.result.mismatches} require review. No charges were created.`); }
    } catch (e) { setMessage(`${e instanceof Error ? e.message : 'Outcome unknown'}. Use the same request to retry; do not start a replacement refund.`); }
    finally { setBusy(false); }
  }
  const selected = data?.payments.find(p => p.id === payment);
  const reserved = data?.adjustments.filter(a => a.payment_event_id === payment && a.kind === 'refund' && !['failed','canceled'].includes(a.state))
    .reduce((sum, a) => sum + a.amount_cents, 0) ?? 0;
  function requestRefund() {
    if (pending) { void submit(pending); return; }
    if (!selected || !/^\d+(\.\d{1,2})?$/.test(amount) || reason.trim().length < 3) {
      setMessage('Choose a payment and enter an exact dollar amount and reason.'); return;
    }
    const cents = Math.round(Number(amount) * 100);
    if (cents <= 0 || cents > selected.amount_cents - reserved) { setMessage('Amount exceeds remaining refundable balance.'); return; }
    if (!window.confirm(`Refund ${money(cents)} from ${selected.stripe_payment_intent_id} on ${selected.stripe_account_id}?\nReason: ${reason}\nConfirm that this refund is authorized. Fees and royalties are not automatically refunded.`)) return;
    const draft: RefundDraft = { action: 'refund', requestId: crypto.randomUUID(), paymentId: selected.id, amountCents: cents, reason: reason.trim() };
    // Persist BEFORE sending. A lost response must not generate a new identity.
    try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); }
    catch { setMessage('Cannot preserve retry identity in this browser; refund was not sent.'); return; }
    setPending(draft); void submit(draft);
  }
  return <OCard>
    <SectionHeader title="Payment safety and adjustments" />
    <div style={{ padding: 20, display: 'grid', gap: 12 }}>
      <p>Refunds preserve the original gross collection. Invoice voids, write-offs, credits, fee reimbursement and refund entitlement are separate financial decisions. Undefined policies are blocked.</p>
      {message && <p role="status">{message}</p>}
      {data && <>
        <label>Payment to refund
          <select aria-label="Payment to refund" value={payment} disabled={busy || !!pending} onChange={e => setPayment(e.target.value)}>
            <option value="">Choose a verified payment</option>
            {data.payments.map(p => <option key={p.id} value={p.id}>{p.stripe_payment_intent_id} · {money(p.amount_cents)} · {p.stripe_account_id}</option>)}
          </select>
        </label>
        {selected && <p>Remaining after locally reserved refunds: {money(selected.amount_cents - reserved)}. Stripe is checked again before refunding.</p>}
        <label>Refund amount in dollars <input aria-label="Refund amount in dollars" inputMode="decimal" value={amount} disabled={busy || !!pending} onChange={e => setAmount(e.target.value)} /></label>
        <label>Refund reason <input aria-label="Refund reason" maxLength={500} value={reason} disabled={busy || !!pending} onChange={e => setReason(e.target.value)} /></label>
        {pending && <p>Preserved request: {money(pending.amountCents)}. {pending.reason}. Only this request can be retried.</p>}
        <OButton variant="secondary" disabled={busy} onClick={requestRefund}>{pending ? 'Retry same refund request' : 'Review and confirm refund'}</OButton>
        <label>Agreement to reconcile
          <select aria-label="Agreement to reconcile" value={agreement} disabled={busy} onChange={e => setAgreement(e.target.value)}>
            <option value="">Choose a merchant-bound agreement</option>
            {data.agreements.map(a => <option key={a.id} value={a.id}>{a.membership_id} · {a.stripe_account_id}</option>)}
          </select>
        </label>
        <OButton variant="secondary" disabled={busy || !agreement} onClick={() => void submit({ action: 'reconcile', agreementId: agreement })}>Check Stripe and repair ledger only</OButton>
        <h3>Adjustment audit</h3>
        {data.adjustments.length === 0 ? <p>No adjustments recorded.</p> : <ul>{data.adjustments.map(a =>
          <li key={a.id}>{a.kind} · {money(a.amount_cents)} · {a.state} · {a.reason}</li>)}</ul>}
        <h3>Reconciliation evidence</h3>
        <p>Showing up to 100 recent records per list. This is not a full finance report or proof of release readiness.</p>
        <ul>{data.issues.map(i => <li key={i.id}>{i.object_id}: {i.issue} · {i.state}{i.resolution ? ` · ${i.resolution}` : ''}</li>)}</ul>
      </>}
    </div>
  </OCard>;
}
