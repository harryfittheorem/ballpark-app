'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { Send, Eye, Users, FileText, AlertCircle } from 'lucide-react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { OButton, Chip, FlashToast } from '@/components/owner/ui';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import {
  buildFollowUpEmailTemplate,
  FOLLOW_UP_CATEGORY_LABELS,
  formatBulkSendSummary,
  normalizeRecipientEmail,
  partitionBulkRecipients,
  type BulkEmailRecipient,
  type FollowUpCategory,
  type FollowUpSentLogEntry,
} from '@/lib/followupEmailStore';

export interface BulkFollowUpEmailButtonProps {
  category: FollowUpCategory;
  buttonLabel: string;
  dialogTitle: string;
  dialogDescription?: string;
  recipients: BulkEmailRecipient[];
  /** Optional key metric shown in the confirmation summary (e.g. "Total outstanding" -> "$1,035.00"). */
  metricLabel?: string;
  metricValue?: string;
  facilityName?: string;
}

function formatSentTime(iso: string | null): string {
  if (!iso) return 'Never sent';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never sent';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${months[d.getMonth()]} ${d.getDate()} at ${hour12}:${m} ${ampm}`;
}

const logStatusChip = (status: FollowUpSentLogEntry['status']): { color: 'success' | 'warning' | 'danger' | 'default'; label: string } => {
  switch (status) {
    case 'sent':
      return { color: 'success', label: 'Sent' };
    case 'queued_unconfigured':
      return { color: 'warning', label: 'Queued' };
    case 'skipped_24h':
      return { color: 'default', label: 'Skipped (24h)' };
    case 'skipped_no_email':
      return { color: 'default', label: 'No email' };
    case 'failed':
      return { color: 'danger', label: 'Failed' };
  }
};

export function BulkFollowUpEmailButton({
  category,
  buttonLabel,
  dialogTitle,
  dialogDescription,
  recipients,
  metricLabel,
  metricValue,
  facilityName = 'Your Facility',
}: BulkFollowUpEmailButtonProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<'none' | 'preview' | 'recipients'>('none');
  const [sending, setSending] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [recentSentEmails, setRecentSentEmails] = useState<string[]>([]);
  const [sentLogs, setSentLogs] = useState<FollowUpSentLogEntry[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastSummary, setToastSummary] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null);
  const sendLockRef = useRef(false);

  const fetchStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch(`/api/owner/followup/bulk-email?category=${encodeURIComponent(category)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json() as {
        lastSentAt?: string | null;
        recentSentEmails?: string[];
        logs?: FollowUpSentLogEntry[];
      };
      setLastSentAt(data.lastSentAt ?? null);
      setRecentSentEmails(Array.isArray(data.recentSentEmails) ? data.recentSentEmails : []);
      setSentLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch {
      // Non-fatal: backend still enforces 24h dedupe on POST
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  useEffect(() => {
    if (!toastSummary) return;
    const t = setTimeout(() => setToastSummary(null), 9000);
    return () => clearTimeout(t);
  }, [toastSummary]);

  const recentSet = useMemo(() => new Set(recentSentEmails.map((e) => e.toLowerCase())), [recentSentEmails]);
  const partitioned = useMemo(() => partitionBulkRecipients(recipients, recentSet), [recipients, recentSet]);

  const eligibleCount = partitioned.eligible.length;
  const skippedRecentCount = partitioned.skippedRecent.length;
  const skippedNoEmailCount = partitioned.skippedNoEmail.length;

  const sampleRecipient = partitioned.eligible[0] ?? recipients[0] ?? {
    id: 'sample',
    parentName: 'Parent Name',
    parentEmail: 'parent@example.com',
    memberName: 'Athlete Name',
    amount: 0,
    planName: 'Membership',
  };

  const emailPreview = useMemo(
    () => buildFollowUpEmailTemplate(category, sampleRecipient, facilityName),
    [category, sampleRecipient, facilityName],
  );

  const handleOpenConfirm = () => {
    if (sending) return;
    setErrorMsg(null);
    setActivePanel('none');
    setConfirmOpen(true);
    void fetchStatus();
  };

  const handleConfirmSend = async () => {
    if (sendLockRef.current || sending || eligibleCount === 0) return;
    sendLockRef.current = true;
    setSending(true);
    setErrorMsg(null);

    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/followup/bulk-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          category,
          recipients,
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        error?: string;
        sentCount?: number;
        skippedRecentCount?: number;
        skippedNoEmailCount?: number;
        failedCount?: number;
        notConfigured?: boolean;
        lastSentAt?: string | null;
        recentSentEmails?: string[];
        logs?: FollowUpSentLogEntry[];
      };

      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Unable to send reminders (${res.status})`);
        return;
      }

      if (data.lastSentAt !== undefined) setLastSentAt(data.lastSentAt ?? null);
      if (Array.isArray(data.recentSentEmails)) setRecentSentEmails(data.recentSentEmails);
      if (Array.isArray(data.logs)) setSentLogs(data.logs);

      const summaryText = formatBulkSendSummary({
        sentCount: data.sentCount ?? 0,
        skippedRecentCount: data.skippedRecentCount ?? 0,
        skippedNoEmailCount: data.skippedNoEmailCount ?? 0,
        failedCount: data.failedCount ?? 0,
        notConfigured: data.notConfigured,
      });

      setConfirmOpen(false);
      setToastSummary({
        text: summaryText,
        tone: data.notConfigured || (data.failedCount ?? 0) > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error — reminders were not sent.');
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  };

  const confirmButtonLabel = `Send to ${eligibleCount} parent${eligibleCount === 1 ? '' : 's'}`;

  return (
    <>
      <OButton
        variant="gold"
        icon={Send}
        loading={sending}
        disabled={sending || recipients.length === 0}
        onClick={handleOpenConfirm}
      >
        {sending ? 'Sending…' : buttonLabel}
      </OButton>

      {/* Accessible confirmation dialog — Escape closes, Tab trapped, Cancel focused by default */}
      <Modal
        open={confirmOpen}
        onClose={() => { if (!sending) setConfirmOpen(false); }}
        title={dialogTitle}
        description={dialogDescription ?? 'Review recipients and email copy before sending. Parents already emailed in the last 24 hours are automatically skipped.'}
        size="md"
        dismissible={!sending}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmOpen(false)}
              disabled={sending}
              data-autofocus=""
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={sending}
              disabled={sending || eligibleCount === 0}
              onClick={() => void handleConfirmSend()}
            >
              {sending ? 'Sending…' : confirmButtonLabel}
            </Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 14 }}>
          <dl
            style={{
              margin: 0,
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid var(--ui-line)',
              background: 'var(--ui-raised)',
              display: 'grid',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 'var(--ui-text-label)' }}>
              <dt style={{ color: 'var(--ui-text-2)', fontWeight: 500 }}>Recipients</dt>
              <dd style={{ margin: 0, color: 'var(--ui-text-bright)', fontWeight: 600, textAlign: 'right' }}>
                {eligibleCount} eligible parent{eligibleCount === 1 ? '' : 's'}
                {skippedRecentCount > 0 ? ` (${skippedRecentCount} skipped — sent <24h)` : ''}
                {skippedNoEmailCount > 0 ? ` · ${skippedNoEmailCount} without email` : ''}
              </dd>
            </div>

            {metricLabel && metricValue && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 'var(--ui-text-label)' }}>
                <dt style={{ color: 'var(--ui-text-2)', fontWeight: 500 }}>{metricLabel}</dt>
                <dd style={{ margin: 0, color: 'var(--ui-text-bright)', fontWeight: 600, fontFamily: fonts.mono, textAlign: 'right' }}>
                  {metricValue}
                </dd>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 'var(--ui-text-label)' }}>
              <dt style={{ color: 'var(--ui-text-2)', fontWeight: 500 }}>Last sent</dt>
              <dd style={{ margin: 0, color: 'var(--ui-text-bright)', fontWeight: 600, textAlign: 'right' }}>
                {loadingStatus ? 'Checking…' : formatSentTime(lastSentAt)}
              </dd>
            </div>
          </dl>

          {/* Preview email & View recipients links */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'preview' ? 'none' : 'preview'))}
              aria-expanded={activePanel === 'preview'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'none',
                border: 'none',
                padding: '4px 0',
                cursor: 'pointer',
                color: brand.goldDeep,
                fontSize: 13,
                fontWeight: 600,
                textDecoration: 'underline',
                textUnderlineOffset: 3,
              }}
            >
              <Eye size={14} aria-hidden="true" />
              {activePanel === 'preview' ? 'Hide email preview' : 'Preview email'}
            </button>

            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'recipients' ? 'none' : 'recipients'))}
              aria-expanded={activePanel === 'recipients'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'none',
                border: 'none',
                padding: '4px 0',
                cursor: 'pointer',
                color: brand.goldDeep,
                fontSize: 13,
                fontWeight: 600,
                textDecoration: 'underline',
                textUnderlineOffset: 3,
              }}
            >
              <Users size={14} aria-hidden="true" />
              {activePanel === 'recipients' ? 'Hide recipients' : `View recipients (${recipients.length})`}
            </button>
          </div>

          {activePanel === 'preview' && (
            <div
              role="region"
              aria-label="Email preview"
              style={{
                padding: '12px 14px',
                borderRadius: 9,
                border: '1px solid var(--ui-line)',
                background: brand.surfaceAlt,
                display: 'grid',
                gap: 8,
                fontSize: 13,
                lineHeight: 1.55,
              }}
            >
              <div style={{ fontSize: 12, color: brand.textMuted }}>
                <strong style={{ color: brand.text }}>Subject:</strong> {emailPreview.subject}
              </div>
              <div style={{ whiteSpace: 'pre-line', color: brand.text }}>{emailPreview.previewText}</div>
            </div>
          )}

          {activePanel === 'recipients' && (
            <div
              role="region"
              aria-label="Recipients list"
              style={{
                maxHeight: 220,
                overflowY: 'auto',
                borderRadius: 9,
                border: '1px solid var(--ui-line)',
                background: brand.surfaceAlt,
              }}
            >
              {recipients.map((r, idx) => {
                const email = normalizeRecipientEmail(r.parentEmail);
                const isRecent = email ? recentSet.has(email) : false;
                return (
                  <div
                    key={`${r.id}-${idx}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 12px',
                      borderBottom: idx < recipients.length - 1 ? `1px solid ${brand.border}` : 'none',
                      fontSize: 12,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: brand.text }}>
                        {r.parentName || 'Parent'} <span style={{ color: brand.textMuted, fontWeight: 400 }}>· {r.memberName}</span>
                      </div>
                      <div style={{ color: brand.textMuted, overflowWrap: 'anywhere' }}>
                        {email ?? 'No email on file'}
                        {typeof r.amount === 'number' && r.amount > 0 ? ` · $${r.amount.toLocaleString()}` : ''}
                      </div>
                    </div>
                    <Chip size="sm" color={!email ? 'default' : isRecent ? 'warning' : 'success'}>
                      {!email ? 'No email' : isRecent ? 'Skipped (24h)' : 'Will send'}
                    </Chip>
                  </div>
                );
              })}
            </div>
          )}

          {eligibleCount === 0 && (
            <div
              role="note"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--ui-line)',
                background: 'var(--ui-warning-bg)',
                color: 'var(--ui-text)',
                fontSize: 12,
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                {skippedRecentCount > 0
                  ? 'All parents with email addresses on this list were already sent this reminder within the last 24 hours.'
                  : 'No parents on this list have an email address on file.'}
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--ui-danger)',
                background: 'var(--ui-danger-bg)',
                color: 'var(--ui-danger-text, var(--ui-danger))',
                fontSize: 12,
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </Modal>

      {/* Sent log modal opened from the "View sent log" link in the success toast */}
      <Modal
        open={logOpen}
        onClose={() => setLogOpen(false)}
        title={`Sent Log — ${FOLLOW_UP_CATEGORY_LABELS[category]}`}
        description="Recent bulk email deliveries and 24-hour deduplication skips."
        size="lg"
        footer={
          <Button type="button" variant="secondary" onClick={() => setLogOpen(false)} data-autofocus="">
            Close
          </Button>
        }
      >
        {sentLogs.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
            No sent log entries recorded yet for this follow-up type.
          </div>
        ) : (
          <div style={{ maxHeight: 360, overflowY: 'auto', borderRadius: 8, border: `1px solid ${brand.border}` }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: brand.surfaceAlt, textAlign: 'left' }}>
                  <th style={{ padding: '10px 12px', borderBottom: `1px solid ${brand.border}` }}>Time</th>
                  <th style={{ padding: '10px 12px', borderBottom: `1px solid ${brand.border}` }}>Parent</th>
                  <th style={{ padding: '10px 12px', borderBottom: `1px solid ${brand.border}` }}>Member</th>
                  <th style={{ padding: '10px 12px', borderBottom: `1px solid ${brand.border}` }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {sentLogs.map((entry) => {
                  const chip = logStatusChip(entry.status);
                  return (
                    <tr key={entry.id} style={{ borderBottom: `1px solid ${brand.border}` }}>
                      <td style={{ padding: '9px 12px', whiteSpace: 'nowrap', color: brand.textMuted }}>
                        {formatSentTime(entry.sentAt)}
                      </td>
                      <td style={{ padding: '9px 12px' }}>
                        <div style={{ fontWeight: 600, color: brand.text }}>{entry.parentName}</div>
                        <div style={{ color: brand.textMuted }}>{entry.parentEmail ?? 'No email'}</div>
                      </td>
                      <td style={{ padding: '9px 12px', color: brand.text }}>{entry.memberName}</td>
                      <td style={{ padding: '9px 12px' }}>
                        <Chip size="sm" color={chip.color}>{chip.label}</Chip>
                        {entry.note && <div style={{ color: brand.textMuted, marginTop: 2 }}>{entry.note}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <FlashToast
        tone={toastSummary?.tone}
        onDismiss={() => setToastSummary(null)}
        message={
          toastSummary ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>{toastSummary.text}</span>
              <button
                type="button"
                onClick={() => {
                  setLogOpen(true);
                  void fetchStatus();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'inherit',
                  fontSize: 'inherit',
                  fontWeight: 700,
                  textDecoration: 'underline',
                  textUnderlineOffset: 3,
                }}
              >
                <FileText size={13} aria-hidden="true" />
                View sent log
              </button>
            </span>
          ) : null
        }
      />
    </>
  );
}
