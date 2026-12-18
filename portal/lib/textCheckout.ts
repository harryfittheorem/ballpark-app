/**
 * Checkout and waiver link.
 *
 * Sending the link creates a pending enrollment and emails the checkout page.
 * It does not insert family_waivers and it does not activate the membership.
 * The signature is stored only when the member submits it on that page.
 * The email is reported as sent only when the mailer accepts it.
 */

import { buildEmailSender, sendResendEmail } from '@/lib/email';

export const TEXT_CHECKOUT_SENT =
  'Checkout and waiver link emailed. They sign on that page. The waiver is not signed yet and the membership is not active.';

export const TEXT_CHECKOUT_NOT_DELIVERED =
  'The checkout link was not emailed. Nothing was enrolled.';

export const TEXT_CHECKOUT_STILL_UNSIGNED =
  'The waiver is still unsigned and the membership is still not active.';

export const TEXT_CHECKOUT_SIGNED =
  'Waiver signed and saved. The membership is not active until payment.';

export interface CheckoutRecord {
  id: string;
  email: string;
  familyId: string;
  waiverId: string;
  waiverBody: string;
  waiverSigned: boolean;
  membershipStatus: 'pending_enrollment';
  link: string;
}

export interface CheckoutStartInput {
  tenantId: string;
  email?: string;
  phone?: string;
  parentFirst?: string;
  parentLast?: string;
  kidFirst?: string;
  planId?: string;
  waiverId?: string;
  locationId?: string;
  origin: string;
}

export interface CheckoutStore {
  createPending(input: CheckoutStartInput): Promise<CheckoutRecord>;
  load(id: string): Promise<CheckoutRecord | null>;
  sign(id: string, signaturePng: string): Promise<CheckoutRecord | null>;
  remove(id: string): Promise<void>;
}

export type CheckoutMailer = (message: {
  to: string;
  subject: string;
  text: string;
  html: string;
}) => Promise<{ ok: boolean; error?: string }>;

export function isTestRecipient(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (/@(example\.com|ballpark\.test)$/i.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.includes('555');
}

export function isSignaturePng(value: string | undefined): value is string {
  return typeof value === 'string'
    && value.length > 'data:image/png;base64,'.length
    && value.length <= 1_500_000
    && value.startsWith('data:image/png;base64,');
}

export async function resendCheckoutMail(message: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: boolean; error?: string }> {
  const sender = buildEmailSender({});
  return sendResendEmail({ ...message, ...sender });
}

export async function startTextCheckout(input: {
  body: CheckoutStartInput;
  store: CheckoutStore;
  mailer: CheckoutMailer;
}): Promise<
  | { ok: true; sent: true; record: CheckoutRecord; message: string }
  | { ok: false; status: number; sent: false; message: string }
> {
  const email = (input.body.email ?? '').trim();
  const phone = (input.body.phone ?? '').trim();
  if (!isTestRecipient(email) && !isTestRecipient(phone)) {
    return { ok: false, status: 422, sent: false, message: TEXT_CHECKOUT_NOT_DELIVERED };
  }
  if (!email || !input.body.planId || !input.body.waiverId || !input.body.parentFirst || !input.body.kidFirst) {
    return { ok: false, status: 422, sent: false, message: 'Name, email, plan, and waiver are required. Nothing was enrolled.' };
  }
  const destination = isTestRecipient(email) ? email : phone;
  let record: CheckoutRecord;
  try {
    record = await input.store.createPending(input.body);
  } catch (error) {
    const message = error instanceof Error ? error.message : TEXT_CHECKOUT_NOT_DELIVERED;
    return { ok: false, status: 502, sent: false, message };
  }
  const mailed = await input.mailer({
    to: destination,
    subject: 'Finish checkout and sign the waiver',
    text: `Finish checkout and sign the waiver: ${record.link} The waiver is not signed yet and the membership is not active.`,
    html: `<p>Finish checkout and sign the waiver.</p><p><a href="${record.link}">${record.link}</a></p><p>The waiver is not signed yet and the membership is not active.</p>`,
  });
  if (!mailed.ok) {
    await input.store.remove(record.id).catch(() => undefined);
    return { ok: false, status: 502, sent: false, message: TEXT_CHECKOUT_NOT_DELIVERED };
  }
  return { ok: true, sent: true, record, message: TEXT_CHECKOUT_SENT };
}

export async function signTextCheckout(input: {
  id: string;
  signaturePng: string | undefined;
  store: CheckoutStore;
}): Promise<{ ok: true; record: CheckoutRecord; message: string } | { ok: false; status: number; message: string }> {
  const current = await input.store.load(input.id);
  if (!current) return { ok: false, status: 404, message: 'That checkout link was not found. Nothing was signed.' };
  if (!isSignaturePng(input.signaturePng)) {
    return { ok: true, record: current, message: TEXT_CHECKOUT_STILL_UNSIGNED };
  }
  const signed = await input.store.sign(input.id, input.signaturePng);
  if (!signed) return { ok: false, status: 404, message: 'That checkout link was not found. Nothing was signed.' };
  return { ok: true, record: signed, message: TEXT_CHECKOUT_SIGNED };
}

export function checkoutPageHtml(record: CheckoutRecord): string {
  const body = escapeHtml(record.waiverBody);
  const status = record.waiverSigned
    ? 'Waiver signed and saved. The membership is not active until payment.'
    : 'The waiver is not signed. The membership is not active.';
  const form = record.waiverSigned
    ? ''
    : `<form method="post">
        <label>Signature PNG<input name="signature_image_data" required /></label>
        <button type="submit">Sign waiver</button>
      </form>`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Checkout and waiver</title></head>
<body>
  <h1>Checkout and waiver</h1>
  <p data-waiver-state="${record.waiverSigned ? 'signed' : 'unsigned'}">${status}</p>
  <article>${body}</article>
  ${form}
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface TableClient {
  from(table: string): {
    select(columns: string): TableFilter;
    insert(row: Record<string, unknown>): TableWrite;
    delete(): TableFilter;
  };
}

interface TableFilter {
  eq(column: string, value: string | boolean): TableFilter;
  maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
  then(resolve: (value: { data: Record<string, unknown>[] | null; error: { message: string } | null }) => void): void;
}

interface TableWrite {
  select(columns: string): { single(): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }> };
}

/** Writes families, kids, and a pending_enrollment membership. Waiver rows are inserted only by sign. */
export function supabaseCheckoutStore(client: TableClient, origin: string): CheckoutStore {
  return {
    async createPending(input) {
      const plan = await client.from('membership_plans').select('id, name, plan_type, amount_cents').eq('id', input.planId ?? '').eq('tenant_id', input.tenantId).maybeSingle();
      if (plan.error || !plan.data) throw new Error('Plan not found. Nothing was enrolled.');
      const waiver = await client.from('waivers').select('id, body_text').eq('id', input.waiverId ?? '').eq('tenant_id', input.tenantId).maybeSingle();
      if (waiver.error || !waiver.data) throw new Error('Waiver not found. Nothing was enrolled.');
      const family = await client.from('families').insert({
        tenant_id: input.tenantId,
        parent_first_name: input.parentFirst,
        parent_last_name: input.parentLast || input.parentFirst,
        parent_email: input.email,
        parent_phone: input.phone || null,
        primary_location_id: input.locationId || null,
      }).select('id').single();
      if (family.error || !family.data?.id) throw new Error(family.error?.message ?? 'Could not start enrollment.');
      const familyId = String(family.data.id);
      const kid = await client.from('kids').insert({
        family_id: familyId,
        first_name: input.kidFirst,
      }).select('id').single();
      if (kid.error || !kid.data?.id) throw new Error(kid.error?.message ?? 'Could not start enrollment.');
      const membership = await client.from('memberships').insert({
        family_id: familyId,
        kid_id: kid.data.id,
        tenant_id: input.tenantId,
        plan_name: plan.data.name,
        plan_type: plan.data.plan_type,
        status: 'pending_enrollment',
        amount_cents: plan.data.amount_cents,
      }).select('id').single();
      if (membership.error || !membership.data?.id) throw new Error(membership.error?.message ?? 'Could not start enrollment.');
      const id = String(membership.data.id);
      return {
        id,
        email: input.email ?? '',
        familyId,
        waiverId: String(waiver.data.id),
        waiverBody: String(waiver.data.body_text ?? ''),
        waiverSigned: false,
        membershipStatus: 'pending_enrollment',
        link: `${origin.replace(/\/$/, '')}/checkout/${id}`,
      };
    },
    async load(id) {
      const membership = await client.from('memberships').select('id, status, family_id, tenant_id').eq('id', id).maybeSingle();
      if (membership.error || !membership.data || membership.data.status !== 'pending_enrollment') return null;
      const family = await client.from('families').select('id, parent_email').eq('id', String(membership.data.family_id)).maybeSingle();
      if (family.error || !family.data) return null;
      const signed = await client.from('family_waivers').select('id, waiver_id').eq('family_id', String(family.data.id)).maybeSingle();
      const waiver = signed.data?.waiver_id
        ? await client.from('waivers').select('id, body_text').eq('id', String(signed.data.waiver_id)).maybeSingle()
        : await client.from('waivers').select('id, body_text').eq('tenant_id', String(membership.data.tenant_id)).eq('is_active', true).maybeSingle();
      const waiverId = waiver.data?.id ? String(waiver.data.id) : '';
      return {
        id,
        email: String(family.data.parent_email ?? ''),
        familyId: String(family.data.id),
        waiverId,
        waiverBody: String(waiver.data?.body_text ?? ''),
        waiverSigned: Boolean(signed.data?.id),
        membershipStatus: 'pending_enrollment',
        link: `${origin.replace(/\/$/, '')}/checkout/${id}`,
      };
    },
    async sign(id, signaturePng) {
      const current = await this.load(id);
      if (!current || !current.waiverId) return current;
      if (!current.waiverSigned) {
        const storagePath = `${current.familyId}/${current.waiverId}.png`;
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        if (supabaseUrl && serviceKey) {
          const bytes = Buffer.from(signaturePng.slice('data:image/png;base64,'.length), 'base64');
          const upload = await fetch(`${supabaseUrl}/storage/v1/object/waiver-signatures/${storagePath}`, {
            method: 'POST',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              'Content-Type': 'image/png',
              'x-upsert': 'true',
            },
            body: new Uint8Array(bytes),
          });
          if (!upload.ok) throw new Error('Signature upload failed. The waiver was not signed.');
        }
        const inserted = await client.from('family_waivers').insert({
          family_id: current.familyId,
          waiver_id: current.waiverId,
          signature_image_path: storagePath,
          app_version: 'checkout-link',
        }).select('id').single();
        if (inserted.error) throw new Error(inserted.error.message);
      }
      return this.load(id);
    },
    async remove(id) {
      const current = await this.load(id);
      if (!current) return;
      await client.from('memberships').delete().eq('id', id);
      await client.from('kids').delete().eq('family_id', current.familyId);
      await client.from('families').delete().eq('id', current.familyId);
    },
  };
}

export function recordingCheckoutStore(input: {
  origin: string;
  plan: { id: string; name: string; plan_type: string; amount_cents: number };
  waiver: { id: string; body_text: string };
}): { store: CheckoutStore; memberships: CheckoutRecord[]; waivers: { familyId: string; waiverId: string; signature: string }[] } {
  const memberships: CheckoutRecord[] = [];
  const waivers: { familyId: string; waiverId: string; signature: string }[] = [];
  const store: CheckoutStore = {
    async createPending(start) {
      const id = crypto.randomUUID();
      const record: CheckoutRecord = {
        id,
        email: start.email ?? '',
        familyId: crypto.randomUUID(),
        waiverId: input.waiver.id,
        waiverBody: input.waiver.body_text,
        waiverSigned: false,
        membershipStatus: 'pending_enrollment',
        link: `${input.origin.replace(/\/$/, '')}/checkout/${id}`,
      };
      if (start.planId !== input.plan.id) throw new Error('Plan not found. Nothing was enrolled.');
      memberships.push(record);
      return record;
    },
    async load(id) {
      const record = memberships.find((row) => row.id === id);
      if (!record) return null;
      return { ...record, waiverSigned: waivers.some((row) => row.familyId === record.familyId) };
    },
    async sign(id, signaturePng) {
      const record = memberships.find((row) => row.id === id);
      if (!record) return null;
      if (!waivers.some((row) => row.familyId === record.familyId)) {
        waivers.push({ familyId: record.familyId, waiverId: record.waiverId, signature: signaturePng });
      }
      record.waiverSigned = true;
      record.membershipStatus = 'pending_enrollment';
      return { ...record };
    },
    async remove(id) {
      const index = memberships.findIndex((row) => row.id === id);
      if (index >= 0) memberships.splice(index, 1);
    },
  };
  return { store, memberships, waivers };
}
