/** Shown on the phone. Google OAuth secrets and approval flags are not set here. */
export const REVIEWS_NOT_CONNECTED =
  "Google reviews aren't connected for this gym yet. A Google Business Profile sign-in is still needed on the front desk before this phone can read or answer reviews.";

export const REVIEW_REPLY_BLOCKED =
  "Replies stay on the front desk until this gym signs in to its Google Business Profile. No reply was posted.";

export const REVIEW_REQUEST_NOT_SENT =
  "A review request needs a Google review link and a test text or email. Nothing was sent. Google reviews are not connected.";

export function isReviewTestRecipient(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (/@(example\.com|ballpark\.test)$/i.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.includes('555');
}

export interface ReviewRequestDecision {
  sent: boolean;
  error: string | null;
  deliveredTo: string | null;
}

/** Queues a review-request text or email. It does not post to Google. */
export function assessReviewRequest(body: {
  reviewUrl?: string;
  destination?: string;
  confirm?: boolean;
}): ReviewRequestDecision {
  const url = (body.reviewUrl ?? '').trim();
  const destination = (body.destination ?? '').trim();
  if (body.confirm !== true || !url.startsWith('https://') || !isReviewTestRecipient(destination)) {
    return { sent: false, error: REVIEW_REQUEST_NOT_SENT, deliveredTo: null };
  }
  return { sent: true, error: null, deliveredTo: destination };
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
