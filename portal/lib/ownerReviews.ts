/** Shown on the phone. Google OAuth secrets and approval flags are not set here. */
export const REVIEWS_NOT_CONNECTED =
  "Google reviews aren't connected for this gym yet. A Google Business Profile sign-in is still needed on the front desk before this phone can read or answer reviews.";

export const REVIEW_REPLY_BLOCKED =
  "Replies stay on the front desk until this gym signs in to its Google Business Profile. No reply was posted.";

export const REVIEW_REQUEST_NOT_SENT =
  "A review request was not sent. Google reviews are not connected.";

export const REVIEW_LINK_MISSING =
  "No Google review link is saved for this gym. Nothing was sent. Google reviews are not connected.";

export const REVIEW_RECIPIENTS_MISSING =
  "No intended recipients were named. Nothing was sent. Google reviews are not connected.";

export function isReviewTestRecipient(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (/@(example\.com|ballpark\.test)$/i.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.includes('555');
}

export interface ReviewDelivery {
  status: string;
}

/**
 * Reuses the desk review-request rule: a request counts as sent only after
 * the messaging channel accepts it. This does not post a Google reply.
 */
export async function deliverOwnerReviewRequest(
  body: {
    reviewUrl?: string;
    destination?: string;
    confirm?: boolean;
    threadId?: string;
    channel?: string;
  },
  deliver?: (message: { to: string; text: string; channel: string; threadId: string }) => Promise<ReviewDelivery>,
): Promise<{ sent: boolean; queued: boolean; deliveredTo: string | null; error: string | null }> {
  const url = (body.reviewUrl ?? '').trim();
  const destination = (body.destination ?? '').trim();
  const threadId = (body.threadId ?? '').trim();
  const channel = body.channel === 'sms' || body.channel === 'email' ? body.channel : '';
  if (destination && !isReviewTestRecipient(destination)) {
    return { sent: false, queued: false, deliveredTo: null, error: REVIEW_REQUEST_NOT_SENT };
  }
  if (body.confirm !== true || !url.startsWith('https://') || !deliver) {
    return { sent: false, queued: false, deliveredTo: null, error: REVIEW_REQUEST_NOT_SENT };
  }
  const result = await deliver({
    to: destination,
    channel,
    threadId,
    text: `Would you leave us a Google review? ${url}`,
  });
  const queued = result.status === 'queued' || result.status === 'accepted';
  if (!queued) return { sent: false, queued: false, deliveredTo: null, error: REVIEW_REQUEST_NOT_SENT };
  return { sent: true, queued: true, deliveredTo: destination, error: null };
}

export interface OwnerReviewsStatus {
  ok: true;
  connected: false;
  average: null;
  readyCount: 0;
  unrepliedCount: 0;
  sent: false;
  replied: false;
  message: string;
}

export interface HappyVisitRow {
  threadId: string;
  phone: string;
  hold: string | null;
  attended: boolean;
}

/** Checked-in visits whose phone is a test number and who are not on STOP. */
export function happyReviewRecipients(rows: HappyVisitRow[]): { threadId: string; phone: string }[] {
  const seen = new Set<string>();
  const recipients: { threadId: string; phone: string }[] = [];
  for (const row of rows) {
    if (!row.attended || !row.threadId || seen.has(row.threadId)) continue;
    if (row.hold === 'STOP' || !isReviewTestRecipient(row.phone)) continue;
    seen.add(row.threadId);
    recipients.push({ threadId: row.threadId, phone: row.phone });
  }
  return recipients;
}

export function disconnectedReviews(): OwnerReviewsStatus {
  return {
    ok: true,
    connected: false,
    average: null,
    readyCount: 0,
    unrepliedCount: 0,
    sent: false,
    replied: false,
    message: REVIEWS_NOT_CONNECTED,
  };
}
