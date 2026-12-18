import type { ReviewDelivery } from '@/lib/ownerReviews';
import { isReviewTestRecipient } from '@/lib/ownerReviews';

/**
 * Production send for the phone. It uses the same explicit CRM text or email
 * send as POST /api/crm/reviews/requests. A normal request has no injected
 * deliverer. Test recipients only. If the desk channel does not accept the
 * message, this does not report it as sent.
 */
export async function deliverReviewRequestThroughCrm(
  request: Request,
  locationId: string,
  message: { to: string; text: string; channel: string; threadId: string },
): Promise<ReviewDelivery> {
  if (!isReviewTestRecipient(message.to)) return { status: 'refused' };
  if (message.channel !== 'sms' && message.channel !== 'email') return { status: 'not_accepted' };
  try {
    const { crmContext } = await import('@/lib/crm/context');
    const { explicitMessage } = await import('@/lib/crm/messaging');
    const ctx = await crmContext(request);
    const sent = await explicitMessage(ctx, locationId, message.channel, {
      confirm_send: true,
      key: crypto.randomUUID(),
      thread_id: message.threadId,
      text: message.text,
      ...(message.channel === 'email' ? { subject: 'Could you leave us a review?' } : {}),
    }, request);
    return { status: sent.status || 'not_accepted' };
  } catch {
    return { status: 'not_accepted' };
  }
}
