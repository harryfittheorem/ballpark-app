'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { SectionHeader, OCard, OButton, Chip } from '@/components/owner/ui';
import { formatCentsUsd } from '@/lib/royalties/calculations';
import type {
  LocationAchMandate,
  OwnerRoyaltyStatementRow,
} from '@/lib/royalties/service';
import type { LocationStripeStatus } from '@/lib/supabase/ownerQueries';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Landmark,
  Link2,
  Link2Off,
  Receipt,
  XCircle,
} from 'lucide-react';

interface Props {
  locations: LocationStripeStatus[];
  mandates: LocationAchMandate[];
  statements: OwnerRoyaltyStatementRow[];
  schemaReady: boolean;
}

function mandateChip(status: LocationAchMandate['mandateStatus']) {
  if (status === 'active') return <Chip color="success">ACH AUTHORIZED</Chip>;
  if (status === 'pending') return <Chip color="warning">PENDING VERIFICATION</Chip>;
  if (status === 'revoked') return <Chip color="danger">REVOKED</Chip>;
  if (status === 'failed') return <Chip color="danger">FAILED</Chip>;
  return <Chip color="warning">NOT LINKED</Chip>;
}

function statementStatusChip(status: OwnerRoyaltyStatementRow['status']) {
  if (status === 'paid') return <Chip color="success">PAID</Chip>;
  if (status === 'processing') return <Chip color="warning">PROCESSING ACH</Chip>;
  if (status === 'failed') return <Chip color="danger">FAILED</Chip>;
  if (status === 'ready') return <Chip color="gold">READY</Chip>;
  return <Chip>DRAFT</Chip>;
}

export function OwnerRoyaltiesSection({
  locations,
  mandates: initialMandates,
  statements,
  schemaReady,
}: Props) {
  const router = useRouter();
  const [mandates, setMandates] = useState<LocationAchMandate[]>(initialMandates);
  const [busyLocationId, setBusyLocationId] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!schemaReady) return null;

  const mandateByLocation = new Map<string, LocationAchMandate>();
  for (const m of mandates) mandateByLocation.set(m.locationId, m);

  async function handleAuthorizeAch(locationId: string) {
    setBusyLocationId(locationId);
    setFlash(null);
    try {
      // 1. Create a Stripe SetupIntent for ACH Direct Debit
      const initRes = await fetch('/api/owner/royalties/ach-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_setup_intent', locationId }),
      });
      const initData = (await initRes.json()) as {
        ok?: boolean;
        setupIntentId?: string;
        clientSecret?: string;
        publishableKey?: string;
        billingName?: string;
        billingEmail?: string;
        error?: string;
      };

      if (!initRes.ok || !initData.ok || !initData.clientSecret || !initData.publishableKey || !initData.setupIntentId) {
        throw new Error(initData.error ?? 'Could not initialize ACH bank authorization.');
      }

      // 2. Open Stripe Financial Connections bank picker & mandate acceptance
      const stripe = await loadStripe(initData.publishableKey);
      if (!stripe) throw new Error('Unable to load Stripe.js in this browser.');

      const collectRes = await stripe.collectBankAccountForSetup({
        clientSecret: initData.clientSecret,
        params: {
          payment_method_type: 'us_bank_account',
          payment_method_data: {
            billing_details: {
              name: initData.billingName || 'Franchise Location',
              email: initData.billingEmail || undefined,
            },
          },
        },
      });

      if (collectRes.error) {
        throw new Error(collectRes.error.message ?? 'Bank account linking was cancelled or failed.');
      }

      if (collectRes.setupIntent?.status === 'requires_payment_method') {
        setFlash({ type: 'error', text: 'Bank account linking was closed before completion.' });
        return;
      }

      // 3. Confirm ACH Direct Debit mandate acceptance
      if (collectRes.setupIntent?.status === 'requires_confirmation') {
        const confirmRes = await stripe.confirmUsBankAccountSetup(initData.clientSecret);
        if (confirmRes.error) {
          throw new Error(confirmRes.error.message ?? 'Could not confirm ACH Direct Debit mandate.');
        }
      }

      // 4. Sync confirmed mandate details into the portal database
      const syncRes = await fetch('/api/owner/royalties/ach-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_setup_intent',
          locationId,
          setupIntentId: initData.setupIntentId,
        }),
      });
      const syncData = (await syncRes.json()) as {
        ok?: boolean;
        mandateStatus?: LocationAchMandate['mandateStatus'];
        bankName?: string | null;
        bankLast4?: string | null;
        accountType?: string | null;
        error?: string;
      };
      if (!syncRes.ok || !syncData.ok) {
        throw new Error(syncData.error ?? 'Could not save ACH mandate status.');
      }

      setMandates((prev) => {
        const next = prev.filter((m) => m.locationId !== locationId);
        next.push({
          locationId,
          tenantId: '',
          stripeCustomerId: null,
          stripePaymentMethodId: null,
          stripeSetupIntentId: initData.setupIntentId ?? null,
          stripeMandateId: null,
          bankName: syncData.bankName ?? null,
          bankLast4: syncData.bankLast4 ?? null,
          accountType: syncData.accountType ?? null,
          mandateStatus: syncData.mandateStatus ?? 'active',
          authorizedAt: new Date().toISOString(),
          authorizedEmail: initData.billingEmail ?? null,
        });
        return next;
      });

      setFlash({
        type: 'success',
        text:
          syncData.mandateStatus === 'active'
            ? `ACH Direct Debit authorized (${syncData.bankName ?? 'Bank'} ••••${syncData.bankLast4 ?? '—'}) for monthly franchisor royalties.`
            : 'Bank account submitted and pending verification.',
      });
      router.refresh();
    } catch (err) {
      setFlash({ type: 'error', text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setBusyLocationId(null);
    }
  }

  async function handleRevokeAch(locationId: string) {
    if (
      !window.confirm(
        'Revoke the authorized ACH bank account for monthly franchisor royalties? HQ will not be able to collect monthly royalties until a new bank account is linked.',
      )
    ) {
      return;
    }

    setBusyLocationId(locationId);
    setFlash(null);
    try {
      const res = await fetch(
        `/api/owner/royalties/ach-setup?locationId=${encodeURIComponent(locationId)}`,
        { method: 'DELETE' },
      );
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'Failed to revoke ACH authorization.');

      setMandates((prev) =>
        prev.map((m) =>
          m.locationId === locationId
            ? { ...m, mandateStatus: 'revoked', bankName: null, bankLast4: null, stripePaymentMethodId: null }
            : m,
        ),
      );
      setFlash({ type: 'success', text: 'ACH royalty authorization revoked.' });
      router.refresh();
    } catch (err) {
      setFlash({ type: 'error', text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setBusyLocationId(null);
    }
  }

  return (
    <div id="franchisor-royalties" style={{ marginTop: 28 }}>
      <SectionHeader title="Franchisor Monthly Royalty Billing (ACH)" />

      {flash && (
        <div
          role={flash.type === 'error' ? 'alert' : 'status'}
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderRadius: 8,
            background: flash.type === 'success' ? brand.successBg : brand.dangerBg,
            border: `1px solid ${flash.type === 'success' ? brand.success : brand.danger}`,
            color: flash.type === 'success' ? brand.success : brand.danger,
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {flash.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span>{flash.text}</span>
        </div>
      )}

      {/* Per-Location ACH Authorization Cards */}
      <div style={{ display: 'grid', gap: 12, marginBottom: 24 }}>
        {locations.map((loc) => {
          const mandate = mandateByLocation.get(loc.id);
          const status = mandate?.mandateStatus ?? 'not_connected';
          const isBusy = busyLocationId === loc.id;
          const isActive = status === 'active';

          return (
            <OCard key={loc.id}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: brand.surfaceAlt,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Landmark size={18} color={isActive ? brand.success : brand.goldDeep} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                      <span style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>
                        {loc.name} — Royalty ACH Bank Account
                      </span>
                      {mandateChip(status)}
                    </div>
                    <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
                      {isActive ? (
                        <>
                          Authorized bank account:{' '}
                          <strong style={{ color: brand.text }}>
                            {mandate?.bankName ?? 'US Bank'} ••••{mandate?.bankLast4 ?? '—'}
                          </strong>
                          {mandate?.accountType ? ` (${mandate.accountType})` : ''}
                          {mandate?.authorizedAt
                            ? ` · Authorized ${new Date(mandate.authorizedAt).toLocaleDateString()}`
                            : ''}
                        </>
                      ) : status === 'pending' ? (
                        'Bank verification is pending. Once verified, Infinite Hitting HQ can collect the 6% monthly franchisor royalty via ACH.'
                      ) : (
                        'Link a checking or savings account via Stripe Financial Connections to authorize 6% monthly franchisor royalty ACH billing (no per-transaction royalty deductions).'
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <OButton
                    variant={isActive ? 'secondary' : 'gold'}
                    size="sm"
                    icon={Link2}
                    onClick={isBusy ? undefined : () => handleAuthorizeAch(loc.id)}
                    style={isBusy ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                  >
                    {isBusy
                      ? 'Connecting…'
                      : isActive
                        ? 'Replace Bank Account'
                        : 'Authorize ACH Bank Account'}
                  </OButton>
                  {isActive && (
                    <OButton
                      variant="ghost"
                      size="sm"
                      icon={Link2Off}
                      onClick={isBusy ? undefined : () => handleRevokeAch(loc.id)}
                      style={isBusy ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                    >
                      Revoke
                    </OButton>
                  )}
                </div>
              </div>
            </OCard>
          );
        })}
      </div>

      {/* Read-Only Royalty Statements History */}
      <SectionHeader title="Monthly Royalty Statements History" />
      <OCard style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: brand.surfaceAlt }}>
                {[
                  'Month',
                  'Location',
                  'Gross Rev',
                  'Refunds',
                  'Net Eligible',
                  'Rate',
                  'Adjustments',
                  'Total Due',
                  'Status',
                  'Receipt',
                ].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '10px 14px',
                      textAlign: ['Gross Rev', 'Refunds', 'Net Eligible', 'Rate', 'Adjustments', 'Total Due'].includes(h)
                        ? 'right'
                        : 'left',
                      fontSize: 11,
                      fontWeight: 700,
                      color: brand.textMuted,
                      letterSpacing: 0.7,
                      textTransform: 'uppercase',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {statements.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ padding: 28, textAlign: 'center', color: brand.textMuted, fontSize: 12 }}>
                    <Receipt size={18} style={{ display: 'inline-block', marginRight: 6, verticalAlign: 'middle' }} />
                    No monthly franchisor royalty statements have been generated for your locations yet.
                  </td>
                </tr>
              ) : (
                statements.map((stmt, idx) => (
                  <tr key={stmt.id} style={{ borderTop: idx > 0 ? `1px solid ${brand.border}` : 'none' }}>
                    <td style={{ padding: '11px 14px', fontWeight: 700, color: brand.text, whiteSpace: 'nowrap' }}>
                      {stmt.billingMonth}
                    </td>
                    <td style={{ padding: '11px 14px', color: brand.text }}>
                      <div>{stmt.locationName}</div>
                      {stmt.failureReason && (
                        <div style={{ fontSize: 11, color: brand.danger, marginTop: 2 }}>
                          {stmt.failureReason}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {formatCentsUsd(stmt.grossRevenueCents)}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', color: stmt.refundsCents > 0 ? brand.danger : brand.textMuted, whiteSpace: 'nowrap' }}>
                      {stmt.refundsCents > 0 ? `-${formatCentsUsd(stmt.refundsCents)}` : '$0.00'}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {formatCentsUsd(stmt.netEligibleRevenueCents)}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', color: brand.textMuted, whiteSpace: 'nowrap' }}>
                      {(stmt.royaltyRate * 100).toFixed(2)}%
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {stmt.adjustmentCents > 0 ? '+' : ''}
                      {formatCentsUsd(stmt.adjustmentCents)}
                      {stmt.adjustments.length > 0 && (
                        <div style={{ fontSize: 10, color: brand.textMuted }}>
                          {stmt.adjustments.map((a) => a.reason).join('; ')}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 800, color: brand.text, whiteSpace: 'nowrap' }}>
                      {formatCentsUsd(stmt.totalDueCents)}
                    </td>
                    <td style={{ padding: '11px 14px', whiteSpace: 'nowrap' }}>
                      {statementStatusChip(stmt.status)}
                      {stmt.paidAt && (
                        <div style={{ fontSize: 10, color: brand.textMuted, marginTop: 2 }}>
                          Paid {new Date(stmt.paidAt).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '11px 14px', whiteSpace: 'nowrap' }}>
                      {stmt.receiptUrl ? (
                        <a
                          href={stmt.receiptUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 12,
                            fontWeight: 600,
                            color: brand.goldDeep,
                            textDecoration: 'none',
                          }}
                        >
                          Receipt <ExternalLink size={12} />
                        </a>
                      ) : stmt.status === 'paid' ? (
                        <span style={{ fontSize: 11, color: brand.success, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle2 size={12} /> Settled
                        </span>
                      ) : stmt.status === 'processing' ? (
                        <span style={{ fontSize: 11, color: brand.warning, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Clock size={12} /> Clearing
                        </span>
                      ) : stmt.status === 'failed' ? (
                        <span style={{ fontSize: 11, color: brand.danger, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <XCircle size={12} /> Action needed
                        </span>
                      ) : (
                        <span style={{ fontSize: 11, color: brand.textMuted }}>—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </OCard>
    </div>
  );
}
