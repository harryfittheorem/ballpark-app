import type { ReviewDelivery } from '@/lib/ownerReviews';
import { isReviewTestRecipient } from '@/lib/ownerReviews';
import { deliveryStatusFromExecute } from '@/lib/textCheckout';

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
  accessToken?: string,
): Promise<ReviewDelivery> {
  if (message.to && !isReviewTestRecipient(message.to)) return { status: 'refused' };
  const channel = message.channel === 'email' ? 'email' : 'sms';
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const token = accessToken || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!url || !anon || !token) return { status: 'not_accepted' };
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const threadId = message.threadId;
    if (!threadId) return { status: 'not_accepted' };
    const found = await client.from('crm_threads').select('id, phone, data').eq('location_id', locationId).eq('id', threadId);
    if (found.error || !found.data?.[0]) return { status: 'not_accepted' };
    const row = found.data[0];
    const hold = typeof row.data?.hold === 'string' ? row.data.hold : '';
    const phone = String(row.phone ?? '');
    if (hold === 'STOP' || !isReviewTestRecipient(phone)) return { status: 'refused' };
    if (message.to && !phone.endsWith(message.to.replace(/\D/g, '').slice(-10))) return { status: 'refused' };
    const sent = await client.rpc('crm_execute', {
      p_location: locationId,
      p_command: {
        kind: 'send',
        key: crypto.randomUUID(),
        thread_id: threadId,
        revision: 0,
        text: message.text,
        channel,
      },
    });
    if (sent.error) return { status: 'not_accepted' };
    const reported = deliveryStatusFromExecute(sent.data);
    if (reported !== 'not_accepted') return { status: reported };
    const outbox = await client.from('crm_outbox').select('status').eq('thread_id', threadId).eq('body', message.text);
    if (outbox.error) return { status: 'not_accepted' };
    return { status: deliveryStatusFromExecute(outbox.data) };
  } catch {
    return { status: 'not_accepted' };
  }
}
