import { ownerRoute, parentEmailRefs } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { agentTarget } from '@/lib/agent/requestScope';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { getTenantName } from '@/lib/supabase/ownerQueries';
import { buildEmailSender, resolveEmailBranding, sendResendEmail } from '@/lib/email';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
  rateLimitResponse,
  readIdempotencyKey,
  releaseIdempotencyKey,
  withIdempotencyHold,
  type IdempotencyHold,
} from '@/lib/actionGuard';
import {
  appendFollowUpSentLogs,
  buildFollowUpEmailTemplate,
  FOLLOW_UP_CATEGORY_LABELS,
  getCategoryLastSentAt,
  getFollowUpSentLogs,
  getRecentSentEmails,
  markRecipientSentNow,
  normalizeRecipientEmail,
  wasSentWithin24Hours,
  type BulkEmailRecipient,
  type FollowUpCategory,
  type FollowUpSentLogEntry,
} from '@/lib/followupEmailStore';

const TEN_MINUTES_MS = 10 * 60_000;
const BATCH_MAX_RUNS = 5;

const VALID_CATEGORIES = new Set<FollowUpCategory>([
  'failed_payments',
  'at_risk',
  'missing_in_action',
  'cancellations',
  'expiring_packs',
  'low_balance_packs',
]);

function isValidCategory(value: unknown): value is FollowUpCategory {
  return typeof value === 'string' && VALID_CATEGORIES.has(value as FollowUpCategory);
}

/** The send log is kept for the whole business; an owner of some locations sees only their own families in it. */
async function sentHistory(tenantScope: string, category: FollowUpCategory, now: number) {
  const history = {
    lastSentAt: getCategoryLastSentAt(tenantScope, category),
    recentSentEmails: getRecentSentEmails(tenantScope, category, now),
    logs: getFollowUpSentLogs(tenantScope, category),
  };
  if (!activeOwnerScope()) return history;
  const { data, error } = await createServiceClient().from('families').select('parent_email').eq('tenant_id', tenantScope);
  if (error) return { lastSentAt: null, recentSentEmails: [], logs: [] };
  const mine = new Set((data ?? []).map((row) => normalizeRecipientEmail(row.parent_email)));
  const logs = history.logs.filter((entry) => entry.parentEmail && mine.has(entry.parentEmail));
  return {
    lastSentAt: logs.map((entry) => entry.sentAt).sort().at(-1) ?? null,
    recentSentEmails: history.recentSentEmails.filter((email) => mine.has(email)),
    logs,
  };
}

async function onGET(req: Request) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'super_admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const url = new URL(req.url);
  const category = url.searchParams.get('category');
  if (!isValidCategory(category)) {
    return NextResponse.json({ error: 'Invalid follow-up category' }, { status: 400 });
  }

  const tenantScope = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? session.user.id;
  const now = Date.now();
  return NextResponse.json(
    {
      category,
      ...(await sentHistory(tenantScope, category, now)),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handlePost(req: Request, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'super_admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json() as {
    category?: unknown;
    recipients?: BulkEmailRecipient[];
    idempotencyKey?: string;
  };

  if (!isValidCategory(body.category)) {
    return NextResponse.json({ error: 'Invalid follow-up category' }, { status: 400 });
  }
  const category = body.category;
  const recipients = Array.isArray(body.recipients) ? body.recipients : [];
  if (recipients.length === 0) {
    return NextResponse.json({ error: 'No recipients provided' }, { status: 400 });
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  const tenantScope = tenantId ?? session.user.id;

  // Idempotency-Key lock so double-clicks / retries cannot send duplicate batches.
  const rawIdemKey = readIdempotencyKey(req, body);
  const scopedIdemKey = rawIdemKey ? `followup-bulk-email:${tenantScope}:${category}:${rawIdemKey}` : null;
  if (scopedIdemKey) {
    const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
    if (claim.state === 'in_flight') {
      return NextResponse.json(
        { error: `${FOLLOW_UP_CATEGORY_LABELS[category]} are already being sent.` },
        { status: 409 },
      );
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = scopedIdemKey;
  }

  // Sliding-window batch rate limit per tenant & category.
  const limit = consumeActionLimit(`followup-bulk:${tenantScope}:${category}`, BATCH_MAX_RUNS, TEN_MINUTES_MS);
  if (!limit.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(limit, FOLLOW_UP_CATEGORY_LABELS[category]);
  }

  const facilityName = tenantId ? await getTenantName(supabase, tenantId) : 'Your Training Facility';
  const branding = await resolveEmailBranding(createServiceClient(), {
    tenantId,
    businessNameOverride: facilityName,
  });
  const sender = buildEmailSender({ businessName: facilityName });
  const resendKey = process.env.RESEND_API_KEY;
  const batchId = crypto.randomUUID();
  const now = Date.now();
  const sentAtIso = new Date(now).toISOString();

  let sentCount = 0;
  let skippedRecentCount = 0;
  let skippedNoEmailCount = 0;
  let failedCount = 0;
  let notConfigured = false;

  const seenEmailsInBatch = new Set<string>();
  const logEntries: FollowUpSentLogEntry[] = [];

  for (const recipient of recipients) {
    const normalizedEmail = normalizeRecipientEmail(recipient.parentEmail);
    if (!normalizedEmail) {
      skippedNoEmailCount += 1;
      logEntries.push({
        id: crypto.randomUUID(),
        batchId,
        category,
        sentAt: sentAtIso,
        parentName: recipient.parentName || 'Parent',
        parentEmail: null,
        memberName: recipient.memberName || 'Member',
        amount: recipient.amount,
        status: 'skipped_no_email',
        note: 'No parent email on file',
      });
      continue;
    }

    // Deduplicate identical parent emails inside the same batch.
    if (seenEmailsInBatch.has(normalizedEmail)) {
      continue;
    }
    seenEmailsInBatch.add(normalizedEmail);

    // Backend 24-hour per-parent deduplication check.
    if (wasSentWithin24Hours(tenantScope, category, normalizedEmail, now)) {
      skippedRecentCount += 1;
      logEntries.push({
        id: crypto.randomUUID(),
        batchId,
        category,
        sentAt: sentAtIso,
        parentName: recipient.parentName || 'Parent',
        parentEmail: normalizedEmail,
        memberName: recipient.memberName || 'Member',
        amount: recipient.amount,
        status: 'skipped_24h',
        note: 'Already sent within the last 24 hours',
      });
      continue;
    }

    const template = buildFollowUpEmailTemplate(category, recipient, facilityName, {
      theme: branding.theme,
      logoUrl: branding.logoUrl,
    });

    if (!resendKey) {
      notConfigured = true;
      sentCount += 1;
      markRecipientSentNow(tenantScope, category, normalizedEmail, now);
      logEntries.push({
        id: crypto.randomUUID(),
        batchId,
        category,
        sentAt: sentAtIso,
        parentName: recipient.parentName || 'Parent',
        parentEmail: normalizedEmail,
        memberName: recipient.memberName || 'Member',
        amount: recipient.amount,
        status: 'queued_unconfigured',
        note: 'RESEND_API_KEY not configured',
      });
      continue;
    }

    try {
      const result = await sendResendEmail({
        to: normalizedEmail,
        subject: template.subject,
        text: template.previewText,
        html: template.html,
        ...sender,
      });

      if (result.ok) {
        sentCount += 1;
        markRecipientSentNow(tenantScope, category, normalizedEmail, now);
        logEntries.push({
          id: crypto.randomUUID(),
          batchId,
          category,
          sentAt: sentAtIso,
          parentName: recipient.parentName || 'Parent',
          parentEmail: normalizedEmail,
          memberName: recipient.memberName || 'Member',
          amount: recipient.amount,
          status: 'sent',
        });
      } else {
        failedCount += 1;
        logEntries.push({
          id: crypto.randomUUID(),
          batchId,
          category,
          sentAt: sentAtIso,
          parentName: recipient.parentName || 'Parent',
          parentEmail: normalizedEmail,
          memberName: recipient.memberName || 'Member',
          amount: recipient.amount,
          status: 'failed',
          note: result.error ?? 'Email provider rejected message',
        });
      }
    } catch (err) {
      failedCount += 1;
      logEntries.push({
        id: crypto.randomUUID(),
        batchId,
        category,
        sentAt: sentAtIso,
        parentName: recipient.parentName || 'Parent',
        parentEmail: normalizedEmail,
        memberName: recipient.memberName || 'Member',
        amount: recipient.amount,
        status: 'failed',
        note: err instanceof Error ? err.message : 'Network error',
      });
    }
  }

  appendFollowUpSentLogs(tenantScope, category, logEntries);

  const responsePayload = {
    ok: true,
    category,
    batchId,
    sentCount,
    skippedRecentCount,
    skippedNoEmailCount,
    failedCount,
    notConfigured,
    ...(await sentHistory(tenantScope, category, now)),
  };

  if (scopedIdemKey) {
    completeIdempotencyKey(scopedIdemKey, 200, responsePayload, TEN_MINUTES_MS);
  }

  return NextResponse.json(responsePayload, { headers: { 'Cache-Control': 'no-store' } });
}

async function onPOST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const GET = ownerRoute(onGET, { refs: parentEmailRefs });
export const POST = ownerRoute(onPOST, { refs: parentEmailRefs });
