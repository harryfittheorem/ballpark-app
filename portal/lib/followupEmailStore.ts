/**
 * Shared Follow-Up Bulk Email helpers:
 *  - 24-hour per-parent, per-category deduplication store (enforced server-side)
 *  - Tenant-scoped sent log for the "View sent log" toast action
 *  - Email subject/body templates shared between the confirmation dialog preview
 *    and actual Resend delivery across all 6 Follow-up screens.
 */

export type FollowUpCategory =
  | 'failed_payments'
  | 'at_risk'
  | 'missing_in_action'
  | 'cancellations'
  | 'expiring_packs'
  | 'low_balance_packs';

export interface BulkEmailRecipient {
  id: string;
  parentName: string;
  parentEmail: string | null | undefined;
  memberName: string;
  amount?: number;
  planName?: string;
  detail?: string;
}

export type SentLogStatus =
  | 'sent'
  | 'queued_unconfigured'
  | 'skipped_24h'
  | 'skipped_no_email'
  | 'failed';

export interface FollowUpSentLogEntry {
  id: string;
  batchId: string;
  category: FollowUpCategory;
  sentAt: string;
  parentName: string;
  parentEmail: string | null;
  memberName: string;
  amount?: number;
  status: SentLogStatus;
  note?: string;
}

export interface CategoryTemplate {
  subject: string;
  previewText: string;
  html: string;
}

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const MAX_LOG_ENTRIES_PER_TENANT = 200;

export const FOLLOW_UP_CATEGORY_LABELS: Record<FollowUpCategory, string> = {
  failed_payments: 'Payment Reminders',
  at_risk: 'Re-engagement Campaign',
  missing_in_action: 'Missing in Action Check-In',
  cancellations: 'Win-Back Outreach',
  expiring_packs: 'Expiring Pack Reminders',
  low_balance_packs: 'Low-Balance Pack Reminders',
};

// Map key: `${tenantScope}:${category}:${normalizedEmail}` -> last sent timestamp (ms)
const recentSendTimestamps = new Map<string, number>();
// Map key: `${tenantScope}:${category}` -> ISO timestamp of last batch send
const categoryLastSentAt = new Map<string, string>();
// Map key: `${tenantScope}:${category}` -> newest-first log entries
const sentLogsByTenantCategory = new Map<string, FollowUpSentLogEntry[]>();

export function normalizeRecipientEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) return null;
  return trimmed;
}

export function wasSentWithin24Hours(
  tenantScope: string,
  category: FollowUpCategory,
  email: string,
  now = Date.now(),
): boolean {
  const normalized = normalizeRecipientEmail(email);
  if (!normalized) return false;
  const key = `${tenantScope}:${category}:${normalized}`;
  const ts = recentSendTimestamps.get(key);
  if (!ts) return false;
  if (now - ts >= TWENTY_FOUR_HOURS_MS) {
    recentSendTimestamps.delete(key);
    return false;
  }
  return true;
}

export function markRecipientSentNow(
  tenantScope: string,
  category: FollowUpCategory,
  email: string,
  now = Date.now(),
): void {
  const normalized = normalizeRecipientEmail(email);
  if (!normalized) return;
  const key = `${tenantScope}:${category}:${normalized}`;
  recentSendTimestamps.set(key, now);
  categoryLastSentAt.set(`${tenantScope}:${category}`, new Date(now).toISOString());
}

export function getRecentSentEmails(
  tenantScope: string,
  category: FollowUpCategory,
  now = Date.now(),
): string[] {
  const prefix = `${tenantScope}:${category}:`;
  const active: string[] = [];
  for (const [key, ts] of recentSendTimestamps.entries()) {
    if (!key.startsWith(prefix)) continue;
    if (now - ts < TWENTY_FOUR_HOURS_MS) {
      active.push(key.slice(prefix.length));
    } else {
      recentSendTimestamps.delete(key);
    }
  }
  return active;
}

export function getCategoryLastSentAt(
  tenantScope: string,
  category: FollowUpCategory,
): string | null {
  return categoryLastSentAt.get(`${tenantScope}:${category}`) ?? null;
}

export function appendFollowUpSentLogs(
  tenantScope: string,
  category: FollowUpCategory,
  entries: FollowUpSentLogEntry[],
): void {
  if (entries.length === 0) return;
  const key = `${tenantScope}:${category}`;
  const prev = sentLogsByTenantCategory.get(key) ?? [];
  const next = [...entries, ...prev].slice(0, MAX_LOG_ENTRIES_PER_TENANT);
  sentLogsByTenantCategory.set(key, next);
}

export function getFollowUpSentLogs(
  tenantScope: string,
  category: FollowUpCategory,
): FollowUpSentLogEntry[] {
  return sentLogsByTenantCategory.get(`${tenantScope}:${category}`) ?? [];
}

/**
 * Deduplicate a batch of recipients by parent email (preserving first occurrence)
 * while keeping entries without an email separate so they can be reported accurately.
 */
export function partitionBulkRecipients(
  recipients: BulkEmailRecipient[],
  recentSentEmails: ReadonlySet<string>,
): {
  eligible: BulkEmailRecipient[];
  skippedRecent: BulkEmailRecipient[];
  skippedNoEmail: BulkEmailRecipient[];
} {
  const seenEmails = new Set<string>();
  const eligible: BulkEmailRecipient[] = [];
  const skippedRecent: BulkEmailRecipient[] = [];
  const skippedNoEmail: BulkEmailRecipient[] = [];

  for (const r of recipients) {
    const email = normalizeRecipientEmail(r.parentEmail);
    if (!email) {
      skippedNoEmail.push(r);
      continue;
    }
    if (seenEmails.has(email)) continue;
    seenEmails.add(email);
    if (recentSentEmails.has(email)) {
      skippedRecent.push(r);
    } else {
      eligible.push(r);
    }
  }
  return { eligible, skippedRecent, skippedNoEmail };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildFollowUpEmailTemplate(
  category: FollowUpCategory,
  recipient: {
    parentName: string;
    memberName: string;
    amount?: number;
    planName?: string;
    detail?: string;
  },
  facilityName: string,
): CategoryTemplate {
  const parent = recipient.parentName || 'Parent';
  const athlete = recipient.memberName || 'your athlete';
  const plan = recipient.planName || 'training membership';
  const amountStr = typeof recipient.amount === 'number' && recipient.amount > 0
    ? `$${recipient.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : null;

  let subject: string;
  let bodyParagraphs: string[];

  switch (category) {
    case 'failed_payments':
      subject = `Action needed: Update payment method for ${athlete} at ${facilityName}`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `We were unable to process a recent payment${amountStr ? ` of ${amountStr}` : ''} for ${athlete}'s ${plan} at ${facilityName}.`,
        `Please update your payment method in the member portal or reply to this email so we can keep ${athlete}'s training schedule uninterrupted.`,
        `Thank you,\nThe ${facilityName} Team`,
      ];
      break;
    case 'at_risk':
      subject = `We miss seeing ${athlete} at ${facilityName}!`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `We noticed ${athlete} hasn't been in for a session recently and wanted to check in.`,
        `Our coaching staff would love to help get ${athlete} back on the schedule this week. Reply to this email or book a session anytime.`,
        `See you soon,\nThe ${facilityName} Team`,
      ];
      break;
    case 'missing_in_action':
      subject = `Checking in on ${athlete} — ${facilityName}`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `It's been a little while since ${athlete}'s last visit to ${facilityName}, and we wanted to make sure everything is going well.`,
        `Consistent reps make a huge difference — reply to this email and we'll help find a convenient session time for ${athlete}.`,
        `Warm regards,\nThe ${facilityName} Team`,
      ];
      break;
    case 'cancellations':
      subject = `We'd love to welcome ${athlete} back to ${facilityName}`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `Thank you for training with us at ${facilityName}. Whenever ${athlete} is ready to jump back in, we'd love to help find the right plan or session pack.`,
        `Reply to this email anytime if you have questions or want to schedule a return visit.`,
        `Best,\nThe ${facilityName} Team`,
      ];
      break;
    case 'expiring_packs':
      subject = `Reminder: ${athlete}'s ${plan} is expiring soon`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `This is a quick reminder that ${athlete}'s ${plan} at ${facilityName} is approaching its expiration date${recipient.detail ? ` (${recipient.detail})` : ''}.`,
        `Book any remaining sessions or reply to this email if you'd like to renew and keep ${athlete}'s momentum going.`,
        `Best,\nThe ${facilityName} Team`,
      ];
      break;
    case 'low_balance_packs':
      subject = `${athlete} is running low on sessions — ${facilityName}`;
      bodyParagraphs = [
        `Hi ${parent},`,
        `${athlete}'s ${plan} at ${facilityName} has only a few sessions remaining${recipient.detail ? ` (${recipient.detail})` : ''}.`,
        `Reply to this email or renew in the portal so ${athlete} doesn't miss a beat on the training calendar.`,
        `Best,\nThe ${facilityName} Team`,
      ];
      break;
  }

  const previewText = bodyParagraphs.join('\n\n');
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1c1b18; max-width: 560px; margin: 0 auto; line-height: 1.6;">
      ${bodyParagraphs.map((p) => `<p style="margin: 0 0 14px;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('')}
    </div>
  `.trim();

  return { subject, previewText, html };
}

export function formatBulkSendSummary(params: {
  sentCount: number;
  skippedRecentCount: number;
  skippedNoEmailCount: number;
  failedCount: number;
  notConfigured?: boolean;
}): string {
  const { sentCount, skippedRecentCount, skippedNoEmailCount, failedCount, notConfigured } = params;
  const parts: string[] = [];

  if (notConfigured) {
    parts.push(`Email delivery not configured (${sentCount} queued)`);
  } else {
    parts.push(`Sent to ${sentCount} parent${sentCount === 1 ? '' : 's'}`);
  }

  if (skippedRecentCount > 0) {
    parts.push(`${skippedRecentCount} skipped (already sent in last 24h)`);
  }
  if (skippedNoEmailCount > 0) {
    parts.push(`${skippedNoEmailCount} skipped (no email)`);
  }
  if (failedCount > 0) {
    parts.push(`${failedCount} failed`);
  }

  return parts.join(' · ');
}

/** Test-only helper to clear in-memory store between isolated tests. */
export function __resetFollowUpEmailStoreForTests(): void {
  recentSendTimestamps.clear();
  categoryLastSentAt.clear();
  sentLogsByTenantCategory.clear();
}
