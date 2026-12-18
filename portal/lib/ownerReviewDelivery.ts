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
    let threadId = message.threadId;
    if (!threadId) {
      const found = await client.from('crm_threads').select('id, phone, data').eq('location_id', locationId);
      if (found.error) return { status: 'not_accepted' };
      const open = (found.data ?? []).find((row) => {
        const hold = typeof row.data?.hold === 'string' ? row.data.hold : '';
        const phone = String(row.phone ?? '');
        return hold !== 'STOP' && isReviewTestRecipient(phone) && (!message.to || phone.endsWith(message.to.replace(/\D/g, '').slice(-4)));
      });
      if (!open) return { status: 'not_accepted' };
      threadId = String(open.id);
    }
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
    return { status: 'accepted' };
  } catch {
    return { status: 'not_accepted' };
  }
}
