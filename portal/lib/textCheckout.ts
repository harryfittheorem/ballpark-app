/**
 * Checkout and waiver link. Sending the link does not sign the waiver and
 * does not activate the membership. A signature PNG is the only thing that
 * signs it. Delivery stays inside this process and only goes to a test
 * address, so a real member is never texted from here.
 */

export const TEXT_CHECKOUT_SENT =
  'Checkout and waiver link sent. They finish it on their phone. The waiver is not signed and the membership is not active yet.';

export const TEXT_CHECKOUT_NOT_DELIVERED =
  'The checkout link was not texted. This phone only sends it to a test number or a test email. The waiver is not signed and the membership is not active.';

export const TEXT_CHECKOUT_STILL_UNSIGNED =
  'The waiver is still unsigned and the membership is still not active.';

export interface TextCheckoutRecord {
  id: string;
  email: string;
  phone: string;
  waiverSigned: boolean;
  membershipStatus: 'pending_enrollment' | 'active';
  link: string;
}

export interface TextDelivery {
  to: string;
  body: string;
}

const records = new Map<string, TextCheckoutRecord>();
const outbox: TextDelivery[] = [];

export function resetTextCheckouts(): void {
  records.clear();
  outbox.length = 0;
}

export function textCheckoutOutbox(): TextDelivery[] {
  return outbox.slice();
}

export function readTextCheckout(id: string): TextCheckoutRecord | null {
  const row = records.get(id);
  return row ? { ...row } : null;
}

/** NANP 555 numbers and example.com / ballpark.test addresses only. */
export function isTestRecipient(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (/@(example\.com|ballpark\.test)$/i.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.includes('555');
}

function publicLink(id: string): string {
  return `https://ih.fittcoaching.ai/checkout/${id}`;
}

export function startTextCheckout(input: {
  email?: string;
  phone?: string;
  id?: string;
}): { ok: true; sent: boolean; record: TextCheckoutRecord; message: string } | { ok: false; status: 422; sent: false; message: string } {
  const email = (input.email ?? '').trim();
  const phone = (input.phone ?? '').trim();
  if (!email && !phone) {
    return { ok: false, status: 422, sent: false, message: 'A phone or email is required. Nothing was enrolled.' };
  }
  const id = input.id ?? crypto.randomUUID();
  const record: TextCheckoutRecord = {
    id,
    email,
    phone,
    waiverSigned: false,
    membershipStatus: 'pending_enrollment',
    link: publicLink(id),
  };
  records.set(id, record);
  const destination = isTestRecipient(email) ? email : isTestRecipient(phone) ? phone : '';
  if (!destination) {
    return { ok: true, sent: false, record: { ...record }, message: TEXT_CHECKOUT_NOT_DELIVERED };
  }
  outbox.push({
    to: destination,
    body: `Finish checkout and sign the waiver: ${record.link}`,
  });
  return { ok: true, sent: true, record: { ...record }, message: TEXT_CHECKOUT_SENT };
}

export function completeTextCheckout(input: {
  id?: string;
  signature_image_data?: string;
}): { ok: true; record: TextCheckoutRecord; message: string } | { ok: false; status: number; message: string; record: TextCheckoutRecord | null } {
  const record = input.id ? records.get(input.id) : undefined;
  if (!record) {
    return { ok: false, status: 404, message: 'That checkout link was not found. Nothing was signed.', record: null };
  }
  const signature = input.signature_image_data;
  const signed = typeof signature === 'string'
    && signature.length > 0
    && signature.length <= 1_500_000
    && signature.startsWith('data:image/png;base64,');
  if (!signed) {
    return { ok: true, record: { ...record }, message: TEXT_CHECKOUT_STILL_UNSIGNED };
  }
  record.waiverSigned = true;
  record.membershipStatus = 'active';
  return {
    ok: true,
    record: { ...record },
    message: 'Waiver signed. The membership is active.',
  };
}
