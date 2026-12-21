/**
 * Checkout and waiver link.
 *
 * Sending the link creates a pending enrollment and emails the checkout page.
 * It does not insert family_waivers and it does not activate the membership.
 * The signature is stored only when the member submits it on that page.
 * The email is reported as sent only when the mailer accepts it.
 */

import { buildEmailSender, renderEmailLayout, sendResendEmail, type EmailTheme } from '@/lib/email';

export const TEXT_CHECKOUT_SENT =
  'Checkout and waiver link texted. They sign and pay on that page. The waiver is not signed yet and the membership is not active.';

export const TEXT_CHECKOUT_NOT_DELIVERED =
  'The checkout link was not texted. Nothing was enrolled.';

export const TEXT_CHECKOUT_STILL_UNSIGNED =
  'The waiver is still unsigned and the membership is still not active.';

export const TEXT_CHECKOUT_SIGNED =
  'Waiver signed and the image was saved. Pay on this page to finish. The membership is not active yet.';

export const TEXT_CHECKOUT_PAID =
  'Waiver signed and test payment accepted. The membership is active.';

export interface CheckoutRecord {
  /** Public checkout token. This is not the membership id. */
  token: string;
  membershipId: string;
  email: string;
  phone: string;
  familyId: string;
  waiverId: string;
  waiverBody: string;
  planName: string;
  amountCents: number;
  waiverSigned: boolean;
  signatureSaved: boolean;
  membershipStatus: 'pending_enrollment' | 'active';
  link: string;
}

export interface CheckoutStartInput {
  tenantId: string;
  email?: string;
  phone?: string;
  parentFirst?: string;
  parentLast?: string;
  kidFirst?: string;
  age?: number;
  planId?: string;
  waiverId?: string;
  locationId?: string;
  origin: string;
}

export interface CheckoutStore {
  createPending(input: CheckoutStartInput): Promise<CheckoutRecord>;
  load(token: string): Promise<CheckoutRecord | null>;
  /** Returns the record only after the signature image is saved. A failed save leaves the waiver unsigned. */
  sign(token: string, signaturePng: string): Promise<CheckoutRecord | null>;
  markPaid(token: string): Promise<CheckoutRecord | null>;
  remove(token: string): Promise<void>;
}

export type CheckoutMailer = (message: {
  to: string;
  subject: string;
  text: string;
  html: string;
}) => Promise<{ ok: boolean; error?: string }>;

/** Same acceptance statuses as the CRM text path. A phone number is never handed to email. */
export type CheckoutText = (message: {
  to: string;
  text: string;
  adultName?: string;
  athleteName?: string;
  age?: number;
}) => Promise<{ status: string }>;

export type CheckoutCharge = (input: { cardNumber: string; amountCents: number }) => Promise<{ ok: boolean; testMode: boolean }>;

export const DEPLOYED_PORTAL_ORIGIN = 'https://ih.fittcoaching.ai';

/** Checkout links use the deployed portal. Localhost and phone.test are not member links. */
export function publicCheckoutOrigin(requestUrl: string): string {
  const configured = process.env.NEXT_PUBLIC_PORTAL_URL?.trim().replace(/\/$/, '') ?? '';
  if (/^https:\/\/[^/\s]+/i.test(configured)) {
    const host = new URL(configured).hostname;
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== 'phone.test') {
      return configured;
    }
  }
  void requestUrl;
  return DEPLOYED_PORTAL_ORIGIN;
}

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
  text: CheckoutText;
  mailer?: CheckoutMailer;
  branding?: { theme?: EmailTheme | null; businessName?: string | null; logoUrl?: string | null };
}): Promise<
  | { ok: true; sent: true; channel: 'sms' | 'email'; record: CheckoutRecord; message: string }
  | { ok: false; status: number; sent: false; message: string }
> {
  const email = (input.body.email ?? '').trim();
  const phone = (input.body.phone ?? '').trim();
  const textPhone = isTestRecipient(phone);
  const textEmail = isTestRecipient(email);
  if (!textPhone && !textEmail) {
    return {
      ok: false,
      status: 422,
      sent: false,
      message: 'Test mode only sends payment + waiver links to a 555 phone number or an @example.com / @ballpark.test email. Nothing was enrolled.',
    };
  }
  if ((!email && !phone) || !input.body.planId || !input.body.waiverId || !input.body.parentFirst || !input.body.kidFirst) {
    return { ok: false, status: 422, sent: false, message: 'Name, a test phone or email, plan, and waiver are required. Nothing was enrolled.' };
  }
  let record: CheckoutRecord;
  try {
    record = await input.store.createPending(input.body);
  } catch (error) {
    const message = error instanceof Error ? error.message : TEXT_CHECKOUT_NOT_DELIVERED;
    return { ok: false, status: 502, sent: false, message };
  }
  const body = `Finish checkout and sign the waiver: ${record.link} The waiver is not signed yet and the membership is not active.`;
  if (textPhone) {
    const sent = await input.text({
      to: phone,
      text: body,
      adultName: input.body.parentFirst,
      athleteName: input.body.kidFirst,
      age: input.body.age,
    });
    if (sent.status === 'accepted' || sent.status === 'queued') {
      return { ok: true, sent: true, channel: 'sms', record, message: TEXT_CHECKOUT_SENT };
    }
    await input.store.remove(record.token).catch(() => undefined);
    return { ok: false, status: 502, sent: false, message: TEXT_CHECKOUT_NOT_DELIVERED };
  }
  const checkoutHtml = renderEmailLayout({
    theme: input.branding?.theme,
    businessName: input.branding?.businessName?.trim() || 'Clubhouse',
    logoUrl: input.branding?.logoUrl,
    eyebrow: 'Enrollment Checkout',
    heading: 'Finish checkout and sign your waiver',
    paragraphs: [
      `Complete your enrollment for ${record.planName} by reviewing and signing the waiver, then submitting payment.`,
      'The waiver is not signed yet and the membership is not active.',
    ],
    cta: { label: 'Finish Checkout & Sign Waiver', url: record.link },
  });
  const mailed = await (input.mailer ?? resendCheckoutMail)({
    to: email,
    subject: 'Finish checkout and sign the waiver',
    text: body,
    html: checkoutHtml,
  });
  if (!mailed.ok) {
    await input.store.remove(record.token).catch(() => undefined);
    return { ok: false, status: 502, sent: false, message: TEXT_CHECKOUT_NOT_DELIVERED };
  }
  return {
    ok: true,
    sent: true,
    channel: 'email',
    record,
    message: 'Checkout and waiver link emailed. They sign and pay on that page. The waiver is not signed yet and the membership is not active.',
  };
}

export function toE164(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

/** A new desk signup has no thread yet. STOP on that number blocks every send. */
export function checkoutThreadDecision(threads: { id: string; hold: string | null }[]): { action: 'refuse' | 'send' | 'start'; threadId?: string } {
  if (threads.some((thread) => thread.hold === 'STOP')) return { action: 'refuse' };
  const open = threads.find((thread) => thread.hold !== 'STOP');
  if (open) return { action: 'send', threadId: open.id };
  return { action: 'start' };
}

/**
 * Texts a checkout link through crm_execute. A new test number is started
 * with kind "intake", which is the desk path that opens a conversation.
 * STOP is not cleared. The text counts as sent only when that send accepts it.
 */
function threadIdFromIntake(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const direct = (data as { thread_id?: unknown }).thread_id;
  if (typeof direct === 'string' && direct) return direct;
  const records = (data as { records?: { data?: { thread_id?: unknown } }[] }).records;
  if (!Array.isArray(records)) return undefined;
  for (const row of records) {
    const id = row?.data?.thread_id;
    if (typeof id === 'string' && id) return id;
  }
  return undefined;
}

/** Only an exact queued or accepted status counts. A sentence that mentions those words does not. */
export function deliveryStatusFromExecute(data: unknown): 'accepted' | 'queued' | 'not_accepted' {
  const rows = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { outbox?: unknown }).outbox)
      ? (data as { outbox: unknown[] }).outbox
      : [data];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const status = (row as { status?: unknown }).status;
    if (status === 'accepted') return 'accepted';
    if (status === 'queued') return 'queued';
  }
  return 'not_accepted';
}

export async function deliverCheckoutText(input: {
  to: string;
  text: string;
  locationId?: string;
  accessToken?: string;
  adultName?: string;
  athleteName?: string;
  age?: number;
  client?: {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => Promise<{ data: { id: string; data?: { hold?: string } }[] | null; error: { message: string } | null }>;
        };
      };
    };
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
}): Promise<{ status: string; attempted: 'refused' | 'conversation' }> {
  if (!isTestRecipient(input.to)) return { status: 'refused', attempted: 'refused' };
  const phone = toE164(input.to);
  if (!phone || !input.locationId || !input.accessToken) return { status: 'not_accepted', attempted: 'conversation' };
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    let client = input.client;
    if (!client) {
      if (!url || !anon) return { status: 'not_accepted', attempted: 'conversation' };
      const { createClient } = await import('@supabase/supabase-js');
      client = createClient(url, anon, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${input.accessToken}` } },
      }) as unknown as NonNullable<typeof input.client>;
    }
    const found = await client.from('crm_threads').select('id, data').eq('location_id', input.locationId).eq('phone', phone);
    if (found.error) return { status: 'not_accepted', attempted: 'conversation' };
    const threads = (found.data ?? []).map((row) => ({
      id: String(row.id),
      hold: typeof row.data?.hold === 'string' ? row.data.hold : null,
    }));
    const decision = checkoutThreadDecision(threads);
    if (decision.action === 'refuse') return { status: 'refused', attempted: 'conversation' };
    let threadId = decision.threadId;
    if (!threadId) {
      if (!input.adultName?.trim() || !input.athleteName?.trim() || !input.age || input.age < 1) {
        return { status: 'not_accepted', attempted: 'conversation' };
      }
      const opened = await client.rpc('crm_suite_execute', {
        p_location: input.locationId,
        p_command: {
          kind: 'intake',
          key: crypto.randomUUID(),
          adult_name: input.adultName.trim(),
          athlete_name: input.athleteName.trim(),
          age: input.age,
          phone,
          source: 'owner-checkout',
          source_id: `checkout-${phone}`,
        },
      });
      if (opened.error) return { status: 'not_accepted', attempted: 'conversation' };
      threadId = threadIdFromIntake(opened.data);
      if (!threadId) {
        const again = await client.from('crm_threads').select('id, data').eq('location_id', input.locationId).eq('phone', phone);
        threadId = again.data?.[0] ? String(again.data[0].id) : undefined;
      }
      if (!threadId) return { status: 'not_accepted', attempted: 'conversation' };
    }
    const current = await client.from('crm_threads').select('id, data').eq('location_id', input.locationId).eq('phone', phone);
    const revision = Number((current.data?.[0]?.data as { revision?: number } | undefined)?.revision ?? 0);
    const sent = await client.rpc('crm_execute', {
      p_location: input.locationId,
      p_command: {
        kind: 'send',
        key: crypto.randomUUID(),
        thread_id: threadId,
        revision: Number.isFinite(revision) ? revision : 0,
        text: input.text,
      },
    });
    if (sent.error) return { status: 'not_accepted', attempted: 'conversation' };
    const reported = deliveryStatusFromExecute(sent.data);
    if (reported !== 'not_accepted') return { status: reported, attempted: 'conversation' };
    const outbox = await client.from('crm_outbox').select('status, body').eq('thread_id', threadId).eq('body', input.text);
    return { status: deliveryStatusFromExecute(outbox.data), attempted: 'conversation' };
  } catch {
    return { status: 'not_accepted', attempted: 'conversation' };
  }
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
  if (!signed.signatureSaved || !signed.waiverSigned) {
    return { ok: true, record: signed, message: 'The signature image was not saved. The waiver is not signed and the membership is not active.' };
  }
  return { ok: true, record: signed, message: TEXT_CHECKOUT_SIGNED };
}

export async function payTextCheckout(input: {
  token: string;
  cardNumber: string;
  store: CheckoutStore;
  charge: CheckoutCharge;
}): Promise<{ ok: true; record: CheckoutRecord; message: string } | { ok: false; status: number; message: string }> {
  const current = await input.store.load(input.token);
  if (!current) return { ok: false, status: 404, message: 'That checkout link was not found. Nothing was charged.' };
  if (!current.signatureSaved || !current.waiverSigned) {
    return { ok: false, status: 409, message: 'The waiver is not signed. Nothing was charged and the membership is not active.' };
  }
  const payment = await input.charge({ cardNumber: input.cardNumber, amountCents: current.amountCents });
  if (!payment.ok || !payment.testMode) {
    return { ok: false, status: 402, message: 'The test payment was not accepted. The membership is not active.' };
  }
  const paid = await input.store.markPaid(input.token);
  if (!paid || paid.membershipStatus !== 'active') {
    return { ok: false, status: 409, message: 'The membership was not activated.' };
  }
  return { ok: true, record: paid, message: TEXT_CHECKOUT_PAID };
}

/** Stripe test mode only. A live secret key is refused and nothing is charged. */
export async function chargeStripeTestCard(input: { cardNumber: string; amountCents: number }): Promise<{ ok: boolean; testMode: boolean }> {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (!key.startsWith('sk_test_')) return { ok: false, testMode: false };
  if (input.cardNumber.replace(/\s/g, '') !== '4242424242424242') return { ok: false, testMode: true };
  const body = new URLSearchParams({
    amount: String(input.amountCents),
    currency: 'usd',
    payment_method: 'pm_card_visa',
    confirm: 'true',
    'automatic_payment_methods[enabled]': 'true',
    'automatic_payment_methods[allow_redirects]': 'never',
  });
  const response = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) return { ok: false, testMode: true };
  const payment = await response.json() as { status?: string; livemode?: boolean };
  return { ok: payment.status === 'succeeded' && payment.livemode === false, testMode: true };
}

export function checkoutPageHtml(record: CheckoutRecord): string {
  const body = escapeHtml(record.waiverBody);
  const amount = `$${(record.amountCents / 100).toFixed(2)}`;
  const state = record.membershipStatus === 'active'
    ? 'paid'
    : record.signatureSaved
      ? 'signed'
      : 'unsigned';
  const status = record.membershipStatus === 'active'
    ? 'Waiver signed and test payment accepted. The membership is active.'
    : record.signatureSaved
      ? 'Waiver signed and the image was saved. Pay below. The membership is not active yet.'
      : 'The waiver is not signed. The membership is not active.';
  const pad = record.signatureSaved
    ? ''
    : `<canvas id="pad" width="600" height="160" aria-label="Signature"></canvas>
      <form id="sign-form" method="post">
        <input type="hidden" name="signature_image_data" id="signature_image_data" />
        <button type="submit" id="sign-waiver">Sign waiver</button>
      </form>
      <script>
        const pad = document.getElementById('pad');
        const ink = pad.getContext('2d');
        ink.lineWidth = 2;
        ink.lineCap = 'round';
        let drawing = false;
        let dirty = false;
        function point(event) {
          const box = pad.getBoundingClientRect();
          return { x: (event.clientX - box.left) * (pad.width / box.width), y: (event.clientY - box.top) * (pad.height / box.height) };
        }
        pad.addEventListener('pointerdown', (event) => { drawing = true; dirty = true; const p = point(event); ink.beginPath(); ink.moveTo(p.x, p.y); });
        pad.addEventListener('pointermove', (event) => { if (!drawing) return; const p = point(event); ink.lineTo(p.x, p.y); ink.stroke(); });
        pad.addEventListener('pointerup', () => { drawing = false; });
        document.getElementById('sign-form').addEventListener('submit', (event) => {
          if (!dirty) { event.preventDefault(); return; }
          document.getElementById('signature_image_data').value = pad.toDataURL('image/png');
        });
      </script>`;
  const pay = record.signatureSaved && record.membershipStatus !== 'active'
    ? `<form method="post" id="pay-form">
        <label>Card number<input name="card_number" autocomplete="cc-number" inputmode="numeric" required /></label>
        <button type="submit" id="pay-test-card">Pay ${amount}</button>
      </form>`
    : '';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Checkout and waiver</title></head>
<body>
  <h1>Checkout and waiver</h1>
  <p>${escapeHtml(record.planName)} · ${amount}</p>
  <p data-waiver-state="${state}">${status}</p>
  <article>${body}</article>
  ${pad}
  ${pay}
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
    update(row: Record<string, unknown>): TableFilter;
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
      const token = crypto.randomUUID();
      const membership = await client.from('memberships').insert({
        family_id: familyId,
        kid_id: kid.data.id,
        tenant_id: input.tenantId,
        plan_name: plan.data.name,
        plan_type: plan.data.plan_type,
        status: 'pending_enrollment',
        amount_cents: plan.data.amount_cents,
        contract_url: `checkout:${token}`,
      }).select('id').single();
      if (membership.error || !membership.data?.id) throw new Error(membership.error?.message ?? 'Could not start enrollment.');
      return {
        token,
        membershipId: String(membership.data.id),
        email: input.email ?? '',
        phone: input.phone ?? '',
        familyId,
        waiverId: String(waiver.data.id),
        waiverBody: String(waiver.data.body_text ?? ''),
        planName: String(plan.data.name ?? ''),
        amountCents: Number(plan.data.amount_cents ?? 0),
        waiverSigned: false,
        signatureSaved: false,
        membershipStatus: 'pending_enrollment',
        link: `${origin.replace(/\/$/, '')}/checkout/${token}`,
      };
    },
    async load(id) {
      const membership = await client.from('memberships').select('id, status, family_id, tenant_id, plan_name, amount_cents, contract_url').eq('contract_url', `checkout:${id}`).maybeSingle();
      if (membership.error || !membership.data) return null;
      const status = membership.data.status === 'active' ? 'active' as const : membership.data.status === 'pending_enrollment' ? 'pending_enrollment' as const : null;
      if (!status) return null;
      const family = await client.from('families').select('id, parent_email').eq('id', String(membership.data.family_id)).maybeSingle();
      if (family.error || !family.data) return null;
      const signed = await client.from('family_waivers').select('id, waiver_id').eq('family_id', String(family.data.id)).maybeSingle();
      const waiver = signed.data?.waiver_id
        ? await client.from('waivers').select('id, body_text').eq('id', String(signed.data.waiver_id)).maybeSingle()
        : await client.from('waivers').select('id, body_text').eq('tenant_id', String(membership.data.tenant_id)).eq('is_active', true).maybeSingle();
      const waiverId = waiver.data?.id ? String(waiver.data.id) : '';
      return {
        token: id,
        membershipId: String(membership.data.id),
        email: String(family.data.parent_email ?? ''),
        phone: '',
        familyId: String(family.data.id),
        waiverId,
        waiverBody: String(waiver.data?.body_text ?? ''),
        planName: String(membership.data.plan_name ?? ''),
        amountCents: Number(membership.data.amount_cents ?? 0),
        waiverSigned: Boolean(signed.data?.id),
        signatureSaved: Boolean(signed.data?.id),
        membershipStatus: status,
        link: `${origin.replace(/\/$/, '')}/checkout/${id}`,
      };
    },
    async sign(id, signaturePng) {
      const current = await this.load(id);
      if (!current || !current.waiverId) return current;
      if (current.waiverSigned) return current;
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) return current;
      const storagePath = `${current.familyId}/${current.waiverId}.png`;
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
      if (!upload.ok) return current;
      const inserted = await client.from('family_waivers').insert({
        family_id: current.familyId,
        waiver_id: current.waiverId,
        signature_image_path: storagePath,
        app_version: 'checkout-link',
      }).select('id').single();
      if (inserted.error) return current;
      return this.load(id);
    },
    async markPaid(token) {
      const current = await this.load(token);
      if (!current?.signatureSaved) return current;
      await client.from('memberships').update({ status: 'active' }).eq('id', current.membershipId);
      const next = await this.load(token);
      return next;
    },
    async remove(id) {
      const current = await this.load(id);
      if (!current) return;
      await client.from('memberships').delete().eq('id', current.membershipId);
      await client.from('kids').delete().eq('family_id', current.familyId);
      await client.from('families').delete().eq('id', current.familyId);
    },
  };
}

export function recordingCheckoutStore(input: {
  origin: string;
  plan: { id: string; name: string; plan_type: string; amount_cents: number };
  waiver: { id: string; body_text: string };
  saveImages?: boolean;
}): { store: CheckoutStore; memberships: CheckoutRecord[]; waivers: { familyId: string; waiverId: string; signature: string; path: string }[] } {
  const memberships: CheckoutRecord[] = [];
  const waivers: { familyId: string; waiverId: string; signature: string; path: string }[] = [];
  const saveImages = input.saveImages !== false;
  const store: CheckoutStore = {
    async createPending(start) {
      const token = crypto.randomUUID();
      const membershipId = crypto.randomUUID();
      if (token === membershipId) throw new Error('public token collided with membership id');
      const record: CheckoutRecord = {
        token,
        membershipId,
        email: start.email ?? '',
        phone: start.phone ?? '',
        familyId: crypto.randomUUID(),
        waiverId: input.waiver.id,
        waiverBody: input.waiver.body_text,
        planName: input.plan.name,
        amountCents: input.plan.amount_cents,
        waiverSigned: false,
        signatureSaved: false,
        membershipStatus: 'pending_enrollment',
        link: `${(start.origin || input.origin).replace(/\/$/, '')}/checkout/${token}`,
      };
      if (start.planId !== input.plan.id) throw new Error('Plan not found. Nothing was enrolled.');
      if (record.link.includes(membershipId)) throw new Error('checkout link exposed the membership id');
      memberships.push(record);
      return record;
    },
    async load(token) {
      const record = memberships.find((row) => row.token === token);
      return record ? { ...record } : null;
    },
    async sign(token, signaturePng) {
      const record = memberships.find((row) => row.token === token);
      if (!record) return null;
      if (!saveImages) return { ...record, waiverSigned: false, signatureSaved: false };
      const path = `checkout/${record.familyId}/${record.waiverId}.png`;
      if (!waivers.some((row) => row.familyId === record.familyId)) {
        waivers.push({ familyId: record.familyId, waiverId: record.waiverId, signature: signaturePng, path });
      }
      record.waiverSigned = true;
      record.signatureSaved = true;
      return { ...record };
    },
    async markPaid(token) {
      const record = memberships.find((row) => row.token === token);
      if (!record?.signatureSaved) return record ? { ...record } : null;
      record.membershipStatus = 'active';
      return { ...record };
    },
    async remove(token) {
      const index = memberships.findIndex((row) => row.token === token);
      if (index >= 0) memberships.splice(index, 1);
    },
  };
  return { store, memberships, waivers };
}
