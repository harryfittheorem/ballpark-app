import { approval } from './confirmations';
import * as inputs from './inputSchemas';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AssistantContext } from '@/lib/assistant/context';
import { ToolInputError, type JsonSchema } from '@/lib/assistant/toolKit';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRevenueReportsData, getRevenueTransactions } from '@/lib/supabase/ownerQueries';
import { dispatch, routeFor, type HttpMethod } from './dispatch';
import { zonedWallTimeToUtc } from '@/lib/assistant/zonedTime';
import { ANNOUNCEMENT_CATEGORIES } from '@/lib/announcementCategories';
import { enrollmentLinkOutcome, enrollmentOutcome, posSaleOutcome, refundOutcome } from './operations';
import type { CapabilityGroup } from './scopes';
import {
  WRITE_PROPS, UUID, requireStripeLocation, coachOrAbove, frontDeskOrAbove, adminOrAbove, ownerOrSuperAdmin, superAdminOnly, reqStr, optStr, reqId, isoDay, today, daysAgo, LOCATION_TIME_ZONE, deny, write, readAction,
  queryFrom, objArg, cents, type AgentTool, type DelegatedContext, type WriteSpec,
} from './toolKit';

/**
 * Delegated-agent tools covering the rest of the web portal: POS and
 * payments, enrollment, catalogue, operations, CRM areas, reporting, HQ and
 * Stripe Connect. Each one reaches ONLY an allow-listed route handler or
 * server action (see dispatch.ts and actionBridge.ts) and runs as the
 * delegating person, so the handler's own role, tenant, location, consent,
 * STOP/DND and billing rules apply unchanged. The capability matrix in
 * docs/agent-delegation/capability-matrix.md maps every portal operation to
 * one of these tools or records why it cannot be performed by an agent.
 */

const FOLLOWUP_CATEGORIES = ['failed_payments', 'at_risk', 'missing_in_action', 'cancellations', 'expiring_packs', 'low_balance_packs'] as const;

const ID = (description: string) => ({ type: 'string', description });
const OBJ = (description: string) => ({ type: 'object', description });

function optId(args: Record<string, unknown>, key: string): string | undefined {
  const value = optStr(args, key, 40);
  if (value && !UUID.test(value)) throw new ToolInputError(`${key} must be an id returned by a read tool.`);
  return value;
}

/** Look something up through an allow-listed route without recording an operation (no effect). */
async function lookup(d: DelegatedContext, method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
  deny(d, 'read');
  const found = routeFor(method, path.split('?')[0]);
  if (!found || (method !== 'GET' && !found.spec.replaySafe)) throw new ToolInputError('That lookup is not available to agents.');
  const result = await dispatch(d.origin, method, path, body ?? {}, `lookup-${crypto.randomUUID()}`, d.grant.limits.max_amount_cents ?? null);
  if (result.status >= 300) {
    const err = (result.body as { error?: unknown; message?: unknown } | null);
    const message = typeof err?.error === 'string' ? err.error : typeof (err?.error as { message?: unknown })?.message === 'string' ? (err!.error as { message: string }).message : typeof err?.message === 'string' ? err.message : `Request failed (${result.status})`;
    throw new ToolInputError(message);
  }
  return result.body;
}

/** MCP connectors reject a bare array as a tool result; always answer with an object. */
export function asObject(key: string, body: unknown): Record<string, unknown> {
  if (Array.isArray(body)) return { [key]: body, count: body.length };
  if (body && typeof body === 'object') return body as Record<string, unknown>;
  return { [key]: [], count: 0 };
}

/** Simple route-backed write tool. */
function routeTool(def: {
  name: string; title: string; description: string; group: CapabilityGroup; allowed?: (ctx: AssistantContext) => boolean;
  properties: Record<string, unknown>; required?: string[];
  spec: (args: Record<string, unknown>, d: DelegatedContext) => Omit<WriteSpec, 'group'>;
  /** Up-front refusal (after the grant check, before anything is recorded). */
  precheck?: (d: DelegatedContext, args: Record<string, unknown>) => Promise<void>;
}): AgentTool {
  return {
    name: def.name, title: def.title, kind: 'write', group: def.group, allowed: def.allowed, description: def.description,
    inputSchema: { type: 'object', properties: { ...def.properties, ...WRITE_PROPS }, required: def.required ?? [] } as JsonSchema,
    run: async (d, args) => {
      const spec = def.spec(args, d);
      if (def.precheck) { deny(d, def.group); await def.precheck(d, args); }
      return write(d, args, { ...spec, group: def.group });
    },
  };
}

function readTool(def: {
  name: string; title: string; description: string; allowed?: (ctx: AssistantContext) => boolean;
  properties?: Record<string, unknown>; required?: string[]; run: (d: DelegatedContext, args: Record<string, unknown>) => Promise<unknown>;
}): AgentTool {
  return {
    name: def.name, title: def.title, kind: 'read', group: 'read', allowed: def.allowed, description: def.description,
    inputSchema: { type: 'object', properties: def.properties ?? {}, required: def.required ?? [] } as JsonSchema, run: def.run,
  };
}

/** Never hand a client secret back to the model; the agent cannot collect cards. */
function withoutSecrets(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const { client_secret: _secret, ...rest } = body as Record<string, unknown>;
  return rest;
}

// ── Payments and POS ─────────────────────────────────────────────────────────
const PAYMENTS: AgentTool[] = [
  readTool({
    name: 'pos_context', title: 'POS catalogue, families and saved cards', allowed: adminOrAbove,
    description: 'Point-of-sale setup for the authorized location: purchasable products and packs with prices, families (with hasSavedCard), tax and Stripe readiness. Use before pos_checkout_saved_card.',
    run: d => lookup(d, 'GET', '/api/owner/pos/context'),
  }),
  readTool({
    name: 'pos_validate_promo', title: 'Check a promo code for a POS cart', allowed: adminOrAbove,
    description: 'Validate a promo code against a cart subtotal and get the discount. Nothing is charged.',
    properties: { code: { type: 'string' }, subtotal_cents: { type: 'number' } }, required: ['code', 'subtotal_cents'],
    run: (d, a) => lookup(d, 'POST', '/api/owner/pos/validate-promo', { code: reqStr(a, 'code', 60), subtotal_cents: cents(a, 'subtotal_cents') }),
  }),
  readTool({
    name: 'promo_code_validate', title: 'Check a promo code for a membership plan', allowed: adminOrAbove,
    description: 'Validate a membership promo code for a plan (e.g. before membership_activate). Nothing is charged.',
    properties: { code: { type: 'string' }, plan_name: { type: 'string' } }, required: ['code'],
    run: (d, a) => lookup(d, 'POST', '/api/admin/promo-codes/validate', { code: reqStr(a, 'code', 60), plan_name: optStr(a, 'plan_name', 120) }),
  }),
  routeTool({
    name: 'pos_checkout_saved_card', title: 'Ring up a POS sale on the family’s saved card', group: 'payments', allowed: adminOrAbove,
    description: 'Sell products or packs (catalog items from pos_context, or custom lines) to a family and charge the card they already saved. Prices, tax, promo and stock are computed by the POS itself; the owner’s payment limit is checked against the real total. Success means paid. Report receipt_sent and receipt_error separately; never recharge for an email failure. Refused, naming the location, when the sale’s location is not connected to Stripe. If the family has no saved card the sale is refused: use enrollment_send_link / the family’s own payment link instead. Never repeat a sale with a new key; check with pos_confirm_sale.',
    properties: {
      family_id: ID('Family id from pos_context or list_families.'), location_id: ID('Location id from pos_context.'),
      items: { type: 'array', items: { type: 'object', properties: { item_type: { type: 'string', enum: ['catalog', 'custom'] }, product_id: { type: 'string' }, name: { type: 'string' }, unit_price_cents: { type: 'number' }, quantity: { type: 'number' }, category: { type: 'string', enum: [...inputs.productCategories, 'other'] } }, required: ['item_type', 'quantity'] } },
      promo_code: { type: 'string' },
    },
    required: ['family_id', 'location_id', 'items'],
    precheck: (d, a) => requireStripeLocation({ tenantId: d.ctx.tenantId, locationId: reqId(a, 'location_id') }),
    spec: a => {
      const familyId = reqId(a, 'family_id');
      if (!Array.isArray(a.items) || a.items.length === 0 || a.items.length > 50) throw new ToolInputError('items must list 1-50 cart lines.');
      return {
        command: 'pos.checkout_saved_card', summary: [`POS sale (${a.items.length} line${a.items.length === 1 ? '' : 's'}) on saved card for family ${familyId}`],
        method: 'POST', path: '/api/owner/pos/create-intent',
        body: operationId => ({ customer_type: 'family', family_id: familyId, payment_mode: 'saved_card', items: a.items, location_id: reqId(a, 'location_id'), promo_code: optStr(a, 'promo_code', 60) ?? null, idempotency_key: operationId }),
        targetKey: `family-pos:${familyId}`, shape: withoutSecrets, interpret: posSaleOutcome,
      };
    },
  }),
  routeTool({
    name: 'pos_confirm_sale', title: 'Confirm a POS sale', group: 'payments', allowed: adminOrAbove,
    description: 'Check a POS order with Stripe and record it if the payment succeeded (safe to repeat). Fails if the charge is not confirmed.',
    properties: { order_id: ID('Order id from pos_checkout_saved_card.'), payment_intent_id: { type: 'string' } }, required: ['order_id'],
    spec: a => ({ command: 'pos.confirm', summary: [`Confirm POS order ${String(a.order_id)}`], method: 'POST', path: '/api/owner/pos/confirm', body: () => ({ order_id: reqId(a, 'order_id'), ...(optStr(a, 'payment_intent_id', 80) ? { payment_intent_id: optStr(a, 'payment_intent_id', 80) } : {}) }), targetKey: `pos-order:${String(a.order_id)}`, shape: withoutSecrets }),
  }),
  routeTool({
    name: 'transaction_refund', title: 'Refund a transaction in full', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Fully refund a recorded transaction (id from report_revenue_transactions) to the original card. Done only when Stripe reports the refund succeeded; pending refunds are reported as queued. The owner’s payment limit applies to the refunded amount. Refused while billing safety is locked (see payment_safety_status).',
    properties: { transaction_id: ID('Transaction id.'), reason: { type: 'string' } }, required: ['transaction_id', 'reason'],
    spec: a => {
      const id = reqId(a, 'transaction_id');
      return { command: 'payments.refund', summary: [`Refund transaction ${id}`], method: 'POST', path: '/api/owner/transactions/refund', body: () => ({ transactionId: id, reason: reqStr(a, 'reason', 300) }), targetKey: `transaction:${id}`, interpret: refundOutcome };
    },
  }),
  {
    name: 'payment_refund_partial', title: 'Refund part of a payment', kind: 'write', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Refund a specific amount of a payment (id from payment_safety_status or report_billing). Uses the payment-safety ledger so the same request can never refund twice. Owner only. Refused while billing safety is locked (see payment_safety_status).',
    inputSchema: { type: 'object', properties: { payment_id: ID('Payment id.'), amount_cents: { type: 'number' }, reason: { type: 'string' }, ...WRITE_PROPS }, required: ['payment_id', 'amount_cents', 'reason'] },
    run: async (d, a) => {
      const id = reqId(a, 'payment_id');
      const amount = cents(a, 'amount_cents', { min: 1 })!;
      return write(d, a, {
        command: 'payments.refund_partial', group: 'payments', summary: [`Refund $${(amount / 100).toFixed(2)} of payment ${id}`], method: 'POST', path: '/api/owner/payments/safety',
        body: operationId => ({ action: 'refund', requestId: operationId, paymentId: id, amountCents: amount, reason: reqStr(a, 'reason', 300) }),
        targetKey: `payment:${id}`, amountCents: amount, interpret: refundOutcome,
      });
    },
  },
  routeTool({
    name: 'transaction_resend_receipt', title: 'Resend a receipt', group: 'payments', allowed: adminOrAbove,
    description: 'Email the receipt for a transaction to the family again.',
    properties: { transaction_id: ID('Transaction id.') }, required: ['transaction_id'],
    spec: a => ({ command: 'payments.resend_receipt', summary: [`Resend receipt for ${String(a.transaction_id)}`], method: 'POST', path: '/api/owner/transactions/resend-receipt', body: () => ({ transactionId: reqId(a, 'transaction_id') }), targetKey: `transaction:${String(a.transaction_id)}` }),
  }),
  readTool({
    name: 'payment_safety_status', title: 'Payment safety status', allowed: adminOrAbove,
    description: 'Billing agreements, pending/uncertain charges and refunds, and anything needing reconciliation, for the authorized location. Call this before saying refunds are available: while billing safety is not activated it returns the lock message instead, and every refund (full, partial or pack) is refused with that lock.',
    run: d => lookup(d, 'GET', '/api/owner/payments/safety'),
  }),
  {
    name: 'membership_change_price', title: 'Change a membership price', kind: 'write', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Set a new recurring price for a membership from the next billing cycle, with a note for the family record. The owner’s payment limit applies to the new amount.',
    inputSchema: { type: 'object', properties: { membership_id: ID('Membership id.'), amount_cents: { type: 'number' }, note: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id', 'amount_cents', 'note'] },
    run: async (d, a) => {
      const id = reqId(a, 'membership_id');
      const amount = cents(a, 'amount_cents', { min: 1 })!;
      return write(d, a, { command: 'payments.change_price', group: 'payments', summary: [`Price → $${(amount / 100).toFixed(2)} for membership ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/price`, body: () => ({ amount_cents: amount, note: reqStr(a, 'note', 300) }), targetKey: `membership:${id}`, amountCents: amount });
    },
  },
  routeTool({
    name: 'scheduled_charge_update', title: 'Reschedule or cancel a scheduled charge', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Move a scheduled (balance) charge to a new date, or cancel it. The owner’s payment limit applies when rescheduling.',
    properties: { charge_id: ID('Scheduled charge id.'), action: { type: 'string', enum: ['reschedule', 'cancel'] }, charge_date: { type: 'string', description: 'YYYY-MM-DD, for reschedule.' } }, required: ['charge_id', 'action'],
    spec: a => {
      const id = reqId(a, 'charge_id');
      const action = a.action === 'cancel' ? 'cancel' : a.action === 'reschedule' ? 'reschedule' : null;
      if (!action) throw new ToolInputError('action must be reschedule or cancel.');
      return { command: `payments.scheduled_charge_${action}`, summary: [`${action === 'cancel' ? 'Cancel' : 'Reschedule'} scheduled charge ${id}`], method: 'PATCH', path: `/api/owner/scheduled-charges/${id}`, body: () => action === 'cancel' ? { action } : { action, charge_date: isoDay(a.charge_date, '') }, targetKey: `scheduled-charge:${id}` };
    },
  }),
  routeTool({
    name: 'membership_cancel', title: 'Cancel a membership subscription', group: 'payments', allowed: adminOrAbove,
    description: 'Cancel a membership’s Stripe subscription at period end, on a date, or immediately, following the location’s notice policy. OTC packs require immediate: true.',
    properties: { membership_id: ID('Membership id.'), cancel_date: { type: 'string', description: 'Optional YYYY-MM-DD.' }, immediate: { type: 'boolean' } }, required: ['membership_id'],
    spec: a => {
      const id = reqId(a, 'membership_id');
      return { command: 'payments.cancel_subscription', summary: [`Cancel membership ${id}${a.immediate === true ? ' immediately' : ''}`], method: 'POST', path: '/api/stripe/subscription/cancel', body: () => ({ membership_id: id, ...(optStr(a, 'cancel_date', 10) ? { cancel_date: isoDay(a.cancel_date, '') } : {}), immediate: a.immediate === true }), targetKey: `membership:${id}` };
    },
  }),
  routeTool({
    name: 'pack_update', title: 'Log, extend, top up or refund a session pack', group: 'payments', allowed: adminOrAbove,
    description: 'Session-pack actions: log_session, extend_expiry (days or new_expires_at), add_sessions (sessions_to_add) or refund (reason; refunds the latest paid purchase, owner limit applies).',
    properties: { pack_id: ID('Pack id.'), action: { type: 'string', enum: ['log_session', 'extend_expiry', 'add_sessions', 'refund'] }, days: { type: 'number' }, new_expires_at: { type: 'string' }, sessions_to_add: { type: 'number' }, reason: { type: 'string' } }, required: ['pack_id', 'action'],
    spec: a => {
      const id = reqId(a, 'pack_id');
      const action = reqStr(a, 'action', 20);
      const body = action === 'extend_expiry' ? { action, ...(a.days !== undefined ? { days: Number(a.days) } : {}), ...(optStr(a, 'new_expires_at', 30) ? { newExpiresAt: optStr(a, 'new_expires_at', 30) } : {}) }
        : action === 'add_sessions' ? { action, sessionsToAdd: Number(a.sessions_to_add) }
        : action === 'refund' ? { action, reason: reqStr(a, 'reason', 300) }
        : action === 'log_session' ? { action } : null;
      if (!body) throw new ToolInputError('Unknown pack action.');
      return { command: `packs.${action}`, summary: [`Pack ${id}: ${action}`], method: 'POST', path: `/api/owner/packs/${id}`, body: () => body, targetKey: `pack:${id}`, interpret: action === 'refund' ? refundOutcome : undefined };
    },
  }),
  readTool({
    name: 'report_mrr', title: 'Monthly recurring revenue', allowed: ownerOrSuperAdmin,
    description: 'Current MRR from active subscriptions on the location’s Stripe account.',
    run: d => lookup(d, 'GET', '/api/stripe/mrr'),
  }),
];

// ── Enrollment ───────────────────────────────────────────────────────────────
const ENROLLMENT: AgentTool[] = [
  readTool({ name: 'list_families', title: 'Families and kids', allowed: adminOrAbove, description: 'Families (parent names) with their kids, for picking ids. Search parent or child names. Pages of 25; advance offset by 25 until fewer returned.', properties:{search:{type:'string'},offset:{type:'integer',minimum:0}}, run: async (d,a) => asObject('families', await lookup(d, 'GET', a.search || a.offset ? '/api/owner/families?'+new URLSearchParams({search:optStr(a,'search',80)??'',offset:String(a.offset??0)}) : '/api/owner/families')) }),
  readTool({ name: 'list_membership_plans', title: 'Membership plans', allowed: adminOrAbove, description: 'Active membership plans with prices, for enrollment. Covers the authorized location.', run: async d => ({ ...asObject('plans', await lookup(d, 'GET', '/api/owner/membership-plans')), scope: 'All active membership_plans in this business, all locations. No EFT/OTC filter. Billing packages group existing memberships, not the enrollment catalog.' }) }),
  {
    name: 'enrollment_create', title: 'Enroll a new family', kind: 'write', group: 'memberships', allowed: adminOrAbove,
    description: 'Create a family, athlete and pending membership with the signed waiver, then email the parent their secure enrollment link. The parent enters their own card on that link; the membership becomes active only after card setup AND the first payment succeed, so the result is "queued: awaiting family card", never "paid". Ask the parent for: first/last name, email, phone, athlete first name, plan, and their own waiver signature (PNG data URL they drew). Never invent a signature.',
    inputSchema: { type: 'object', properties: {
      parent_first_name: { type: 'string' }, parent_last_name: { type: 'string' }, parent_email: { type: 'string' }, parent_phone: { type: 'string' },
      kid_first_name: { type: 'string' }, kid_last_name: { type: 'string' }, age_group: { type: 'string' },
      plan_id: ID('From list_membership_plans.'), waiver_id: ID('Current waiver id.'), location_id: { type: 'string' },
      signature_image_data: { type: 'string', description: 'The parent’s own signature as a data:image/png;base64 URL.' }, ...WRITE_PROPS,
    }, required: ['parent_first_name', 'parent_last_name', 'parent_email', 'kid_first_name', 'plan_id', 'waiver_id', 'signature_image_data'] },
    run: async (d, a) => {
      const signature = reqStr(a, 'signature_image_data', 2_000_000);
      if (!signature.startsWith('data:image/png;base64,')) throw new ToolInputError('signature_image_data must be the parent’s signature as a PNG data URL.');
      const payload = {
        parent_first_name: reqStr(a, 'parent_first_name', 80), parent_last_name: reqStr(a, 'parent_last_name', 80), parent_email: reqStr(a, 'parent_email', 200),
        parent_phone: optStr(a, 'parent_phone', 40), kid_first_name: reqStr(a, 'kid_first_name', 80), kid_last_name: optStr(a, 'kid_last_name', 80),
        age_group: optStr(a, 'age_group', 40), plan_id: reqId(a, 'plan_id'), waiver_id: reqId(a, 'waiver_id'), location_id: optId(a, 'location_id'),
        signature_image_data: signature,
      };
      return write(d, a, {
        command: 'enrollment.create', group: 'memberships', summary: [`Enroll ${payload.kid_first_name} (plan ${payload.plan_id})`],
        targetKey: `enroll:${payload.parent_email.toLowerCase()}`, interpret: enrollmentOutcome,
        steps: {
          replaySafe: false,
          routes: [['POST', '/api/owner/enroll'], ['POST', '/api/owner/enroll/resend-link']],
          run: async (_operationId, call) => {
            const created = await call('POST', '/api/owner/enroll', payload);
            const body = created.body as { membership_id?: string } | null;
            if (created.status >= 300 || typeof body?.membership_id !== 'string') return created;
            const link = await call('POST', '/api/owner/enroll/resend-link', { membership_id: body.membership_id });
            const linkBody = (link.body ?? {}) as Record<string, unknown>;
            return { status: 200, body: { ...body, link: { ok: link.status < 300 && linkBody.ok === true, emailSent: linkBody.emailSent === true, ...(link.status >= 300 ? { error: typeof linkBody.error === 'string' ? linkBody.error : `status ${link.status}` } : {}) } } };
          },
        },
      });
    },
  },
  routeTool({
    name: 'enrollment_send_link', title: 'Email the family their secure enrollment / payment link', group: 'messaging', allowed: adminOrAbove,
    description: 'Send (or resend) the secure link where the family enters their own card and pays for a pending membership. Use whenever no card is saved. The outcome stays pending until the family completes it.',
    properties: { membership_id: ID('Pending membership id.') }, required: ['membership_id'],
    spec: a => ({ command: 'enrollment.send_link', summary: [`Send enrollment link for membership ${String(a.membership_id)}`], method: 'POST', path: '/api/owner/enroll/resend-link', body: () => ({ membership_id: reqId(a, 'membership_id') }), targetKey: `membership:${String(a.membership_id)}`, interpret: enrollmentLinkOutcome }),
  }),
  routeTool({
    name: 'membership_set_sessions', title: 'Set remaining sessions on a membership', group: 'memberships', allowed: adminOrAbove,
    description: 'Correct the remaining-session count on a session-based membership.',
    properties: { membership_id: ID('Membership id.'), sessions_remaining: { type: 'number' } }, required: ['membership_id', 'sessions_remaining'],
    spec: a => ({ command: 'memberships.set_sessions', summary: [`Sessions remaining → ${String(a.sessions_remaining)} for ${String(a.membership_id)}`], method: 'PATCH', path: '/api/memberships/sessions', body: () => ({ membership_id: reqId(a, 'membership_id'), sessions_remaining: Number(a.sessions_remaining) }), targetKey: `membership:${String(a.membership_id)}` }),
  }),
];

// ── Catalogue ────────────────────────────────────────────────────────────────
const PLAN_FIELDS = { type: 'object', description: 'Plan form fields: name, plan_type, amount_dollars, sessions_per_week, description, sort_order, is_active (update also needs id).' };

const CATALOG: AgentTool[] = [
  readTool({ name: 'products_list', title: 'Products and packs', allowed: adminOrAbove, description: 'Store products and packs. purchasable/active filter.', properties: { purchasable: { type: 'boolean' }, active: { type: 'boolean' } }, run: (d, a) => lookup(d, 'GET', `/api/owner/products${queryFrom(a, ['purchasable', 'active'])}`) }),
  routeTool({ name: 'product_create', title: 'Create a product', group: 'catalog', allowed: adminOrAbove, description: 'Add a store product or pack.', properties: { fields: inputs.newProduct }, required: ['fields'], spec: a => ({ command: 'catalog.product_create', summary: [`Create product ${String(objArg(a, 'fields').name ?? '')}`], method: 'POST', path: '/api/owner/products', body: () => objArg(a, 'fields') }) }),
  routeTool({ name: 'product_update', title: 'Edit a product', group: 'catalog', allowed: adminOrAbove, description: 'Change a product’s price, stock, visibility or details (only the fields given).', properties: { product_id: ID('Product id.'), fields: inputs.product }, required: ['product_id', 'fields'], spec: a => ({ command: 'catalog.product_update', summary: [`Edit product ${String(a.product_id)}`], method: 'PATCH', path: `/api/owner/products/${reqId(a, 'product_id')}`, body: () => objArg(a, 'fields'), targetKey: `product:${String(a.product_id)}` }) }),
  readTool({ name: 'promo_codes_list', title: 'Promo codes', allowed: adminOrAbove, description: 'Promo codes with discount, limits, expiry and usage.', run: d => lookup(d, 'GET', '/api/admin/promo-codes') }),
  routeTool({ name: 'promo_code_create', title: 'Create a promo code', group: 'catalog', allowed: adminOrAbove, description: 'Create a promo code: code, discount_type (percent|fixed), discount_value, optional max_redemptions, expires_at, applicable_plan_names.', properties: { fields: inputs.promo }, required: ['fields'], spec: a => ({ command: 'catalog.promo_create', summary: [`Create promo code ${String(objArg(a, 'fields').code ?? '')}`], method: 'POST', path: '/api/admin/promo-codes', body: () => objArg(a, 'fields') }) }),
  routeTool({ name: 'promo_code_update', title: 'Edit or deactivate a promo code', group: 'catalog', allowed: adminOrAbove, description: 'Set is_active to switch a promo code off or on.', properties: { promo_code_id: ID('Promo code id.'), fields: inputs.togglePromo }, required: ['promo_code_id', 'fields'], spec: a => ({ command: 'catalog.promo_update', summary: [`Edit promo code ${String(a.promo_code_id)}`], method: 'PATCH', path: `/api/admin/promo-codes/${reqId(a, 'promo_code_id')}`, body: () => objArg(a, 'fields'), targetKey: `promo:${String(a.promo_code_id)}` }) }),
  {
    name: 'membership_plan_change', title: 'Create, edit or switch a membership plan', kind: 'write', group: 'catalog', allowed: ownerOrSuperAdmin,
    description: 'Membership plan catalogue: action create, update (needs fields.id) or set_active (fields.id, fields.is_active "true"/"false"). Existing members keep their current price.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['create', 'update', 'set_active'] }, fields: PLAN_FIELDS, ...WRITE_PROPS }, required: ['action', 'fields'] },
    run: async (d, a) => {
      const action = a.action === 'create' ? 'plans.create' : a.action === 'update' ? 'plans.update' : a.action === 'set_active' ? 'plans.set_active' : null;
      if (!action) throw new ToolInputError('action must be create, update or set_active.');
      const fields = objArg(a, 'fields');
      return write(d, a, { command: `catalog.${action}`, group: 'catalog', summary: [`Membership plan ${String(a.action)} ${String(fields.name ?? fields.id ?? '')}`], action: { name: action, input: () => fields }, targetKey: typeof fields.id === 'string' ? `plan:${fields.id}` : null });
    },
  },
  readTool({ name: 'homework_rules', title: 'Homework rules', allowed: adminOrAbove, description: 'Session-number homework rules, prompt options and drills.', run: d => lookup(d, 'GET', '/api/owner/homework-rules') }),
  routeTool({
    name: 'homework_rules_change', title: 'Change homework rules', group: 'catalog', allowed: adminOrAbove,
    description: 'Homework rule edits. action: create_session_rule, update_session_rule, delete_session_rule, create_prompt_option, update_prompt_option, delete_prompt_option, create_prompt_drill, update_prompt_drill, delete_prompt_drill or seed_defaults; fields carries that action’s values (e.g. session_number, title, id).',
    properties: { action: { type: 'string' }, fields: OBJ('Values for the action.') }, required: ['action'],
    spec: a => ({ command: `catalog.homework_${reqStr(a, 'action', 40)}`, summary: [`Homework rules: ${String(a.action)}`], method: 'POST', path: '/api/owner/homework-rules', body: () => ({ ...objArg(a, 'fields', false), action: reqStr(a, 'action', 40) }) }),
  }),
  readTool({ name: 'camps_list', title: 'Camps and clinics', allowed: adminOrAbove, description: 'Camp/clinic events for a location with status, days, capacity and sales state.', properties: { location_id: ID('Location id.') }, required: ['location_id'], run: (d, a) => readAction(d, 'camps.list', { locationId: reqId(a, 'location_id') }) }),
  readTool({ name: 'camp_roster', title: 'Camp roster', allowed: adminOrAbove, description: 'Registrations for a camp event.', properties: { event_id: ID('Camp event id.') }, required: ['event_id'], run: (d, a) => readAction(d, 'camps.roster', { eventId: reqId(a, 'event_id') }) }),
  {
    name: 'camp_change', title: 'Draft, sell, stop, archive or cancel a camp', kind: 'write', group: 'catalog', allowed: adminOrAbove,
    description: 'Camp actions. save_draft: fields = { eventId|null, locationId, name, category camp|clinic, sessionTypeId, capacity, priceCents, description, expectedVersion, days:[{starts_at, ends_at, cage_number}] }. enable_sales: { eventId, priceCents, description, policyReference }. disable_sales / archive: { eventId }. To cancel a camp or clinic that has registrations use archive: after the person confirms, it is cancelled (never refunded or announced automatically). Location policy (camp sales may be disabled) still applies.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['save_draft', 'enable_sales', 'disable_sales', 'archive'] }, fields: OBJ('Values for the action.'), ...WRITE_PROPS }, required: ['action', 'fields'] },
    run: async (d, a) => {
      const action = reqStr(a, 'action', 20);
      if (!['save_draft', 'enable_sales', 'disable_sales', 'archive'].includes(action)) throw new ToolInputError('Unknown camp action.');
      const fields = objArg(a, 'fields');
      return write(d, a, { command: `catalog.camp_${action}`, group: 'catalog', summary: [`Camp ${action} ${String(fields.name ?? fields.eventId ?? '')}`], action: { name: `camps.${action}`, input: operationId => (action === 'save_draft' ? { ...fields, requestId: operationId }
          // Only the person's tap turns "archive" into cancelling a booked camp; the model cannot set this.
          : action === 'archive' ? { ...fields, confirmed: approval.getStore()?.claimed === true } : fields) }, targetKey: typeof fields.eventId === 'string' ? `camp:${fields.eventId}` : null });
    },
  },
  {
    name: 'training_video_change', title: 'Add, edit, publish, feature or delete a training video', kind: 'write', group: 'catalog', allowed: adminOrAbove,
    description: 'action create (fields: title, category, level, description, coach_name, duration_sec, mux_playback_id of an already-uploaded video, featured/publish_now "on"), update (id, title, description, category, level, duration_sec, sort_order), publish (id, publish "true"/"false"), feature (id, featured "true"/"false") or delete (id). Uploading new video files is browser-only.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['create', 'update', 'publish', 'feature', 'delete'] }, fields: OBJ('Form values.'), ...WRITE_PROPS }, required: ['action', 'fields'] },
    run: async (d, a) => {
      const action = reqStr(a, 'action', 20);
      if (!['create', 'update', 'publish', 'feature', 'delete'].includes(action)) throw new ToolInputError('Unknown video action.');
      const fields = objArg(a, 'fields');
      return write(d, a, { command: `catalog.video_${action}`, group: 'catalog', summary: [`Training video ${String(fields.id ?? '')}: ${action}`], action: { name: `videos.${action}`, input: () => fields }, targetKey: typeof fields.id === 'string' ? `video:${fields.id}` : null });
    },
  },
];

// ── Operations: check-in, coaches, announcements, checklists, coaching ──────
function actionTool(def: { name: string; title: string; description: string; group: CapabilityGroup; allowed?: (ctx: AssistantContext) => boolean; properties: Record<string, unknown>; required?: string[]; action: string; actionFor?: (ctx: AssistantContext) => string; input: (a: Record<string, unknown>, operationId: string) => unknown; summary: (a: Record<string, unknown>) => string; target?: (a: Record<string, unknown>) => string | null }): AgentTool {
  return {
    name: def.name, title: def.title, kind: 'write', group: def.group, allowed: def.allowed, description: def.description,
    inputSchema: { type: 'object', properties: { ...def.properties, ...WRITE_PROPS }, required: def.required ?? [] } as JsonSchema,
    run: async (d, a) => {
      def.input(a, 'validate'); // validate arguments before recording an operation
      const name = def.actionFor ? def.actionFor(d.ctx) : def.action;
      return write(d, a, { command: def.action, group: def.group, summary: [def.summary(a)], action: { name, input: operationId => def.input(a, operationId) }, targetKey: def.target ? def.target(a) : null });
    },
  };
}

const CHECKIN_ACTIONS = { check_in: 'checkin.check_in', no_show: 'checkin.no_show', undo: 'checkin.undo', correct_instructor: 'checkin.correct_instructor' } as const;

const OPERATIONS: AgentTool[] = [
  readTool({ name: 'checkin_roster', title: 'Check-in roster', allowed: frontDeskOrAbove, description: 'Bookings to check in between two ISO times (defaults to today, Central time, America/Chicago).', properties: { start: { type: 'string' }, end: { type: 'string' } }, run: async (d, a) => { const day = today(); const range = { start: optStr(a, 'start', 40) ?? zonedWallTimeToUtc(day, '00:00', LOCATION_TIME_ZONE).toISOString(), end: optStr(a, 'end', 40) ?? new Date(zonedWallTimeToUtc(daysAgo(-1), '00:00', LOCATION_TIME_ZONE).getTime() - 1).toISOString() }; const [roster, waitlist] = await Promise.all([readAction(d, 'checkin.roster', range), readAction(d, 'checkin.waitlist_counts', range)]); return { roster, waitlist_counts: waitlist }; } }),
  readTool({ name: 'scheduling_resources', title: 'Cages and resources', allowed: adminOrAbove, description: 'Cages/resources at a location with their purpose and change history (the Schedule → Resources screen).', properties: { location_id: ID('Location id.') }, required: ['location_id'], run: (d, a) => readAction(d, 'schedule.resources', { locationId: reqId(a, 'location_id') }) }),
  readTool({ name: 'checkin_instructors', title: 'Instructors at a location', allowed: frontDeskOrAbove, description: 'Coaches (id, first and last name) who work at a location and can be recorded as the actual instructor. Use it to find a coach id by name.', properties: { location_id: ID('Location id.') }, required: ['location_id'], run: (d, a) => readAction(d, 'checkin.instructors', { locationId: reqId(a, 'location_id') }) }),
  {
    name: 'checkin_update', title: 'Check in, no-show, undo or correct instructor', kind: 'write', group: 'scheduling', allowed: frontDeskOrAbove,
    description: 'Front-desk attendance on a booking: check_in (optional actual_coach_id), no_show, undo, or correct_instructor (actual_coach_id and reason). Session credits follow the normal rules.',
    inputSchema: { type: 'object', properties: { booking_id: ID('Booking id from checkin_roster.'), action: { type: 'string', enum: Object.keys(CHECKIN_ACTIONS) }, actual_coach_id: { type: 'string' }, reason: { type: 'string' }, ...WRITE_PROPS }, required: ['booking_id', 'action'] },
    run: async (d, a) => {
      const bookingId = reqId(a, 'booking_id');
      const name = CHECKIN_ACTIONS[a.action as keyof typeof CHECKIN_ACTIONS];
      if (!name) throw new ToolInputError('Unknown check-in action.');
      const input = { bookingId, actualCoachId: optId(a, 'actual_coach_id') ?? '', reason: a.action === 'correct_instructor' ? reqStr(a, 'reason', 300) : '' };
      if (a.action === 'correct_instructor' && !input.actualCoachId) throw new ToolInputError('actual_coach_id is required.');
      return write(d, a, { command: `scheduling.${String(a.action)}`, group: 'scheduling', summary: [`Booking ${bookingId}: ${String(a.action)}`], action: { name, input: () => input }, targetKey: `booking:${bookingId}` });
    },
  },
  actionTool({ name: 'cage_assign', title: 'Assign a cage to a booking', group: 'scheduling', allowed: frontDeskOrAbove, description: 'Assign (or clear with null) the cage for a booking. cage_number is the exact cage name from scheduling_resources for the booking\'s location (e.g. "Cage 1 (HitTrax)").', properties: { booking_id: ID('Booking id.'), cage_number: { type: 'string', description: 'Exact cage name from scheduling_resources.' } }, required: ['booking_id'], action: 'schedule.assign_cage', input: a => ({ bookingId: reqId(a, 'booking_id'), cageNumber: optStr(a, 'cage_number', 60) ?? '' }), summary: a => `Cage ${String(a.cage_number ?? 'none')} for booking ${String(a.booking_id)}`, target: a => `booking:${String(a.booking_id)}` }),
  actionTool({ name: 'scheduling_resource_save', title: 'Set a cage’s purpose or availability', group: 'scheduling', allowed: adminOrAbove, description: 'Turn a cage on/off or change its purpose, with a reason.', properties: { location_id: ID('Location id.'), cage: { type: 'string' }, purpose: { type: 'string' }, active: { type: 'boolean' }, reason: { type: 'string' } }, required: ['location_id', 'cage', 'purpose', 'active', 'reason'], action: 'schedule.save_resource', input: a => ({ locationId: reqId(a, 'location_id'), cage: reqStr(a, 'cage', 60), purpose: reqStr(a, 'purpose', 40), active: a.active === true, reason: reqStr(a, 'reason', 300) }), summary: a => `Cage ${String(a.cage)} ${a.active === true ? 'on' : 'off'}`, target: a => `cage:${String(a.location_id)}:${String(a.cage)}` }),
  readTool({ name: 'followups_due', title: 'Calendar follow-ups', allowed: adminOrAbove, description: 'Owner follow-up items from the calendar.', run: d => readAction(d, 'schedule.followups', {}) }),
  readTool({ name: 'coach_availability', title: 'A coach’s weekly availability', allowed: adminOrAbove, description: 'Weekly availability windows per location for a coach. Find the coach id by name with checkin_instructors for each location (coaches are not members; find_members does not list them).', properties: { coach_id: ID('Coach id from checkin_instructors.') }, required: ['coach_id'], run: (d, a) => readAction(d, 'coaches.availability', { coachId: reqId(a, 'coach_id') }) }),
  actionTool({ name: 'coach_availability_save', title: 'Set a coach’s weekly availability', group: 'scheduling', allowed: adminOrAbove, description: 'Replace a coach’s weekly availability at a location. windows: [{ day_of_week 0-6, start_time "HH:MM", end_time "HH:MM" }].', properties: { coach_id: ID('Coach id.'), location_id: ID('Location id.'), windows: { type: 'array', items: { type: 'object', properties: { day_of_week: { type: 'number' }, start_time: { type: 'string' }, end_time: { type: 'string' } } } } }, required: ['coach_id', 'location_id', 'windows'], action: 'coaches.save_availability', input: a => { if (!Array.isArray(a.windows)) throw new ToolInputError('windows must be a list.'); return { coachId: reqId(a, 'coach_id'), locationId: reqId(a, 'location_id'), windows: a.windows }; }, summary: a => `Availability for coach ${String(a.coach_id)}`, target: a => `coach:${String(a.coach_id)}` }),
  actionTool({ name: 'coach_set_preset', title: 'Change a coach’s access preset', group: 'admin', allowed: adminOrAbove, description: 'Set a coach’s permission preset: instructor (coaching only) or staff (front desk).', properties: { coach_id: ID('Coach id.'), preset: { type: 'string', enum: ['instructor', 'staff'] } }, required: ['coach_id', 'preset'], action: 'coaches.set_preset', input: a => ({ coachId: reqId(a, 'coach_id'), preset: reqStr(a, 'preset', 40) }), summary: a => `Coach ${String(a.coach_id)} preset → ${String(a.preset)}`, target: a => `coach:${String(a.coach_id)}` }),
  {
    name: 'coach_location', title: 'Add or remove a coach at a location', kind: 'write', group: 'admin', allowed: adminOrAbove,
    description: 'Assign a coach to a location or remove them from it.',
    inputSchema: { type: 'object', properties: { coach_id: ID('Coach id.'), location_id: ID('Location id.'), action: { type: 'string', enum: ['assign', 'remove'] }, ...WRITE_PROPS }, required: ['coach_id', 'location_id', 'action'] },
    run: async (d, a) => {
      const input = { coachId: reqId(a, 'coach_id'), locationId: reqId(a, 'location_id') };
      const name = a.action === 'remove' ? 'coaches.remove_location' : 'coaches.assign_location';
      return write(d, a, { command: name, group: 'admin', summary: [`${a.action === 'remove' ? 'Remove' : 'Assign'} coach ${input.coachId} at ${input.locationId}`], action: { name, input: () => input }, targetKey: `coach:${input.coachId}` });
    },
  },
  routeTool({ name: 'coach_add', title: 'Add a coach', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Invite a new coach by email to a primary location. They set their own password from the invitation.', properties: { first_name: { type: 'string' }, last_name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, coach_type: { type: 'string' }, primary_location_id: ID('Location id.') }, required: ['first_name', 'last_name', 'email', 'primary_location_id'], spec: a => ({ command: 'admin.coach_add', summary: [`Add coach ${String(a.first_name)} ${String(a.last_name)}`], method: 'POST', path: '/api/owner/coaches', body: () => ({ firstName: reqStr(a, 'first_name', 80), lastName: reqStr(a, 'last_name', 80), email: reqStr(a, 'email', 200), phone: optStr(a, 'phone', 40), coachType: optStr(a, 'coach_type', 40), primaryLocationId: reqId(a, 'primary_location_id') }), targetKey: `coach-invite:${String(a.email).toLowerCase()}` }) }),
  readTool({ name: 'announcements_list', title: 'Announcements', allowed: adminOrAbove, description: 'Announcements (filter "all" or a location id) and the options (locations, camps) for writing one.', properties: { location_filter: { type: 'string' } }, run: async (d, a) => ({ announcements: await readAction(d, 'announcements.list', { locationFilter: optStr(a, 'location_filter', 40) ?? 'all' }), options: await readAction(d, 'announcements.options', {}) }) }),
  actionTool({ name: 'announcement_save', title: 'Create or edit an announcement', group: 'messaging', allowed: adminOrAbove, description: 'Save an announcement for the family app (new when id is omitted). Published announcements are visible to families.', properties: { id: { type: 'string' }, location_id: { type: 'string', description: 'Omit for all locations.' }, category: { type: 'string', enum: [...ANNOUNCEMENT_CATEGORIES], description: 'One of: announcement, location_update, news, camp.' }, title: { type: 'string' }, body: { type: 'string' }, camp_event_id: { type: 'string' }, is_pinned: { type: 'boolean' }, is_published: { type: 'boolean' }, expires_at: { type: 'string' } }, required: ['category', 'title', 'body'], action: 'announcements.save', input: a => ({ id: optId(a, 'id') ?? null, locationId: optId(a, 'location_id') ?? null, category: reqStr(a, 'category', 40), title: reqStr(a, 'title', 200), body: reqStr(a, 'body', 5000), campEventId: optId(a, 'camp_event_id') ?? null, isPinned: a.is_pinned === true, isPublished: a.is_published === true, expiresAt: optStr(a, 'expires_at', 40) ?? null }), summary: a => `${a.id ? 'Edit' : 'Create'} announcement “${String(a.title)}”`, target: a => (a.id ? `announcement:${String(a.id)}` : null) }),
  actionTool({ name: 'announcement_publish', title: 'Publish or unpublish an announcement', group: 'messaging', allowed: adminOrAbove, description: 'Show or hide an announcement in the family app.', properties: { id: ID('Announcement id.'), is_published: { type: 'boolean' } }, required: ['id', 'is_published'], action: 'announcements.publish', input: a => ({ id: reqId(a, 'id'), isPublished: a.is_published === true }), summary: a => `${a.is_published === true ? 'Publish' : 'Unpublish'} announcement ${String(a.id)}`, target: a => `announcement:${String(a.id)}` }),
  actionTool({ name: 'announcement_delete', title: 'Delete an announcement', group: 'messaging', allowed: adminOrAbove, description: 'Delete an announcement.', properties: { id: ID('Announcement id.') }, required: ['id'], action: 'announcements.delete', input: a => ({ id: reqId(a, 'id') }), summary: a => `Delete announcement ${String(a.id)}`, target: a => `announcement:${String(a.id)}` }),
  readTool({ name: 'checklist', title: 'Daily operations checklist', allowed: frontDeskOrAbove, description: 'Today’s checklist items for a location (and the rules that generate them when rules=true).', properties: { location_id: ID('Location id.'), rules: { type: 'boolean' } }, run: async (d, a) => { const q = optId(a, 'location_id') ? `?locationId=${optId(a, 'location_id')}` : ''; return { checklist: await lookup(d, 'GET', `/api/owner/checklist${q}`), ...(a.rules === true ? { rules: await lookup(d, 'GET', `/api/owner/checklist/rules${q}`) } : {}) }; } }),
  routeTool({ name: 'checklist_item_set', title: 'Tick or untick a checklist item', group: 'scheduling', allowed: frontDeskOrAbove, description: 'Mark a checklist item complete or not.', properties: { item_id: ID('Checklist item id.'), location_id: ID('Location id.'), completed: { type: 'boolean' } }, required: ['item_id', 'location_id', 'completed'], spec: a => ({ command: 'admin.checklist_item', summary: [`Checklist item ${String(a.item_id)} ${a.completed === true ? 'done' : 'not done'}`], method: 'POST', path: '/api/owner/checklist/items', body: () => ({ itemId: reqId(a, 'item_id'), locationId: reqId(a, 'location_id'), completed: a.completed === true, via: 'agent' }), targetKey: `checklist-item:${String(a.item_id)}` }) }),
  routeTool({ name: 'checklist_regenerate', title: 'Regenerate today’s checklist', group: 'admin', allowed: adminOrAbove, description: 'Rebuild today’s checklist from the current rules.', properties: { location_id: ID('Location id.') }, required: ['location_id'], spec: a => ({ command: 'admin.checklist_regenerate', summary: ['Regenerate checklist'], method: 'POST', path: '/api/owner/checklist/regenerate', body: () => ({ locationId: reqId(a, 'location_id') }) }) }),
  routeTool({ name: 'checklist_rule_save', title: 'Change a checklist rule', group: 'admin', allowed: adminOrAbove, description: 'Enable/disable or tune a checklist rule. fields: sourceKey, scope, section, priority, enabled, locked, params.', properties: { location_id: ID('Location id.'), fields: OBJ('Rule values.') }, required: ['location_id', 'fields'], spec: a => ({ command: 'admin.checklist_rule', summary: [`Checklist rule ${String(objArg(a, 'fields').sourceKey ?? '')}`], method: 'POST', path: '/api/owner/checklist/rules', body: () => ({ ...objArg(a, 'fields'), locationId: reqId(a, 'location_id'), via: 'agent' }) }) }),
  readTool({ name: 'game_stats', title: 'An athlete’s game stats', allowed: frontDeskOrAbove, description: 'Recorded games for an athlete.', properties: { kid_id: ID('Athlete id.') }, required: ['kid_id'], run: (d, a) => lookup(d, 'GET', `/api/owner/game-stats?kidId=${reqId(a, 'kid_id')}`) }),
  routeTool({ name: 'game_stats_record', title: 'Record a game', group: 'memberships', allowed: frontDeskOrAbove, description: 'Record a game for an athlete: game_date plus any of opponent, result (win|loss|tie|scrimmage), atBats, hits, homeRuns, rbi, avgExitVelo, peakExitVelo, notes.', properties: { kid_id: ID('Athlete id.'), game_date: { type: 'string' }, stats: OBJ('Game values.') }, required: ['kid_id', 'game_date'], spec: a => ({ command: 'memberships.game_stats', summary: [`Game on ${String(a.game_date)} for ${String(a.kid_id)}`], method: 'POST', path: '/api/owner/game-stats', body: () => ({ ...objArg(a, 'stats', false), kidId: reqId(a, 'kid_id'), gameDate: isoDay(a.game_date, '') }) }) }),
  routeTool({ name: 'coach_message_send', title: 'Send a coach message to a family', group: 'messaging', allowed: ownerOrSuperAdmin, description: 'Post a message (optionally with an existing video id) from a coach to a family’s athlete thread, under the communication policy.', properties: { coach_user_id: ID('Coach user id.'), family_id: ID('Family id.'), kid_id: ID('Athlete id.'), message_text: { type: 'string' }, video_id: { type: 'string' } }, required: ['coach_user_id', 'family_id', 'kid_id', 'message_text'], spec: (a, d) => ({ command: 'messaging.coach_message', summary: [`Coach message to athlete ${String(a.kid_id)}`], method: 'POST', path: '/api/owner/coach-messages', body: () => ({ coachUserId: reqId(a, 'coach_user_id'), familyId: reqId(a, 'family_id'), kidId: reqId(a, 'kid_id'), tenantId: d.ctx.tenantId, messageText: reqStr(a, 'message_text', 4000), videoId: optId(a, 'video_id') ?? null }) }) }),
  actionTool({ name: 'coach_reply_parent', title: 'Reply to a parent (coach)', group: 'messaging', allowed: coachOrAbove, description: 'As the coach, reply in a parent conversation about an athlete.', properties: { kid_id: ID('Athlete id.'), message_text: { type: 'string' } }, required: ['kid_id', 'message_text'], action: 'coach.reply', input: a => ({ kid_id: reqId(a, 'kid_id'), message_text: reqStr(a, 'message_text', 4000) }), summary: a => `Reply to parent of ${String(a.kid_id)}` }),
  {
    name: 'homework_assignment', title: 'Create, edit, cancel or review homework (coach)', kind: 'write', group: 'memberships', allowed: coachOrAbove,
    description: 'Coach homework: create (kid_id, title, description, drill_video_id, due_date), update (assignment_id + fields), cancel (assignment_id) or review (assignment_id, rating 1-5, feedback ≥10 chars).',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['create', 'update', 'cancel', 'review'] }, fields: OBJ('Form values.'), ...WRITE_PROPS }, required: ['action', 'fields'] },
    run: async (d, a) => {
      const action = reqStr(a, 'action', 10);
      if (!['create', 'update', 'cancel', 'review'].includes(action)) throw new ToolInputError('Unknown homework action.');
      const fields = objArg(a, 'fields');
      return write(d, a, { command: `memberships.assignment_${action}`, group: 'memberships', summary: [`Homework ${action} ${String(fields.assignment_id ?? fields.title ?? '')}`], action: { name: `assignments.${action}`, input: () => fields }, targetKey: typeof fields.assignment_id === 'string' ? `assignment:${fields.assignment_id}` : null });
    },
  },
  readTool({ name: 'waivers_list', title: 'Current enrollment waiver', allowed: adminOrAbove,
    description: 'Active waiver for enrollment_create. Title is the document heading or a version label when untitled.',
    run: async d => {
      deny(d, 'read');
      if (!d.ctx.tenantId) throw new ToolInputError('A business account is required.');
      const { data, error } = await createServiceClient().from('waivers').select('id, version, body_text')
        .eq('tenant_id', d.ctx.tenantId).eq('is_active', true).maybeSingle();
      if (error) throw new ToolInputError('Could not load the current waiver.');
      const heading = data?.body_text?.trim().split('\n')[0].replace(/^#+\s*/, '').trim();
      return { current: data ? { waiver_id: data.id, version: data.version,
        title: heading && heading.length <= 120 ? heading : `Waiver v${data.version}` } : null };
    } }),
  actionTool({ name: 'waiver_reminder', title: 'Remind a family to sign the waiver', group: 'messaging', allowed: adminOrAbove, description: 'Email a family a reminder to sign the current waiver.', properties: { family_id: ID('Family id.') }, required: ['family_id'], action: 'waivers.send_reminder', input: a => ({ familyId: reqId(a, 'family_id') }), summary: a => `Waiver reminder to family ${String(a.family_id)}` }),
  actionTool({ name: 'waiver_publish_version', title: 'Publish a new waiver version', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Publish new waiver text (fields: body_text, effective_date). Families sign the new version on their next visit.', properties: { fields: {type:'object',properties:{body_text:ID('Waiver text including title on the first line.'),effective_date:ID('YYYY-MM-DD')},required:['body_text']} }, required: ['fields'], action: 'waivers.publish_version', input: a => objArg(a, 'fields'), summary: () => 'Publish new waiver version' }),
  actionTool({ name: 'reward_fulfill', title: 'Fulfil a rewards redemption', group: 'memberships', allowed: frontDeskOrAbove, description: 'Mark a points-store redemption code as handed over.', properties: { code: { type: 'string' } }, required: ['code'], action: 'rewards.fulfill', input: a => ({ code: reqStr(a, 'code', 40) }), actionFor: ctx => ctx.role === 'coach' ? 'rewards.fulfill_coach' : 'rewards.fulfill', summary: a => `Fulfil redemption ${String(a.code)}`, target: a => `redemption:${String(a.code)}` }),
  routeTool({ name: 'policy_settings_update', title: 'Change cancellation and notice policy', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Booking cancellation window/fee and membership cancellation notice days.', properties: { booking_cancel_window_hours: { type: 'number' }, booking_cancel_fee_cents: { type: 'number' }, membership_cancel_notice_days: { type: 'number' } }, spec: a => ({ command: 'admin.policy', summary: ['Update cancellation policy'], method: 'POST', path: '/api/settings/policy', body: () => ({ booking_cancel_window_hours: a.booking_cancel_window_hours, booking_cancel_fee_cents: a.booking_cancel_fee_cents, membership_cancel_notice_days: a.membership_cancel_notice_days }) }) }),
  {
    name: 'facility_setting', title: 'HitTrax facility id or cage rental', kind: 'write', group: 'admin', allowed: adminOrAbove,
    description: 'setting hittrax_facility (fields.hittrax_facility_id) or cage_rental (fields.location_id and fields.enabled "true"/"false").',
    inputSchema: { type: 'object', properties: { setting: { type: 'string', enum: ['hittrax_facility', 'cage_rental'] }, fields: OBJ('Form values.'), ...WRITE_PROPS }, required: ['setting', 'fields'] },
    run: async (d, a) => {
      const name = a.setting === 'cage_rental' ? 'settings.cage_rental' : a.setting === 'hittrax_facility' ? 'settings.hittrax_facility' : null;
      if (!name) throw new ToolInputError('Unknown setting.');
      const fields = objArg(a, 'fields');
      return write(d, a, { command: `admin.${name}`, group: 'admin', summary: [`Update ${String(a.setting)}`], action: { name, input: () => fields } });
    },
  },
  readTool({ name: 'followup_email_queue', title: 'Follow-up email queue', allowed: adminOrAbove, description: `Recently sent follow-up emails for one category: ${FOLLOWUP_CATEGORIES.join(', ')}.`, properties: { category: { type: 'string', enum: [...FOLLOWUP_CATEGORIES] } }, required: ['category'], run: (d, a) => { const category = reqStr(a, 'category', 40); if (!(FOLLOWUP_CATEGORIES as readonly string[]).includes(category)) throw new ToolInputError('Unknown follow-up category.'); return lookup(d, 'GET', `/api/owner/followup/bulk-email?category=${category}`); } }),
  routeTool({ name: 'followup_bulk_email', title: 'Send follow-up emails', group: 'messaging', allowed: adminOrAbove, description: 'Send a category of follow-up email to a list of recipients (as on the Follow-ups page). Opt-outs and rate limits apply.', properties: { category: { type: 'string' }, recipients: { type: 'array', items: { type: 'object' } } }, required: ['category', 'recipients'], spec: a => ({ command: 'messaging.followup_bulk', summary: [`Follow-up email (${String(a.category)}) to ${Array.isArray(a.recipients) ? a.recipients.length : 0}`], method: 'POST', path: '/api/owner/followup/bulk-email', body: operationId => ({ category: reqStr(a, 'category', 40), recipients: Array.isArray(a.recipients) ? a.recipients.slice(0, 500) : [], idempotencyKey: operationId }) }) }),
  readTool({ name: 'training_playbook', title: 'Training Playbook', allowed: adminOrAbove, description: 'Staff training modules, lessons, assignments and progress. resource e.g. modules, lessons, assignments, progress; id for one item.', properties: { resource: { type: 'string' }, id: { type: 'string' } }, run: (d, a) => { const resource = optStr(a, 'resource', 40); if (resource && !/^[a-z-]+$/.test(resource)) throw new ToolInputError('Unknown resource.'); return lookup(d, 'GET', `/api/training${resource ? `/${resource}${optId(a, 'id') ? `/${optId(a, 'id')}` : ''}` : ''}`); } }),
  routeTool({
    name: 'training_playbook_change', title: 'Change Training Playbook content', group: 'admin', allowed: adminOrAbove,
    description: 'Create (POST), edit (PATCH) or delete (DELETE) Training Playbook items. resource e.g. modules, lessons, assignments, progress; fields per the Playbook editor. File uploads are browser-only.',
    properties: { method: { type: 'string', enum: ['POST', 'PATCH', 'DELETE'] }, resource: { type: 'string' }, id: { type: 'string' }, fields: OBJ('Item values.') }, required: ['method', 'resource'],
    spec: a => {
      const method = reqStr(a, 'method', 6) as 'POST' | 'PATCH' | 'DELETE';
      if (!['POST', 'PATCH', 'DELETE'].includes(method)) throw new ToolInputError('Unknown method.');
      const resource = reqStr(a, 'resource', 40);
      if (!/^[a-z-]+$/.test(resource)) throw new ToolInputError('Unknown resource.');
      const id = optId(a, 'id');
      return { command: `admin.training_${resource}_${method.toLowerCase()}`, summary: [`Training ${resource}${id ? ` ${id}` : ''}: ${method}`], method, path: `/api/training/${resource}${id ? `/${id}` : ''}`, body: () => objArg(a, 'fields', false), targetKey: id ? `training:${id}` : null };
    },
  }),
];

// ── CRM areas ────────────────────────────────────────────────────────────────
const COMMAND_AREAS = ['contacts', 'custom-data', 'pipelines', 'contact-workspace', 'calendars', 'forms'] as const;
const ACTION_AREAS = ['reviews', 'reviews/requests', 'workflow-folders', 'calendar-connections', 'connections', 'meta-lead-ads', 'gmail'] as const;
const READ_AREAS = [...COMMAND_AREAS, ...ACTION_AREAS, 'messaging', 'bulk-messaging', 'messages', 'lead-booking', 'evaluation-service'] as const;

function crmLocation(a: Record<string, unknown>): string {
  return reqId(a, 'location_id');
}

const CRM: AgentTool[] = [
  readTool({
    name: 'crm_area', title: 'Read a CRM area', allowed: adminOrAbove,
    description: `Read CRM data for a location. area: ${READ_AREAS.join(', ')}. query adds that area’s filters (e.g. search, contact_id, pipeline_id, channel). Message bodies and phone numbers appear only when you read one contact or thread.`,
    properties: { area: { type: 'string', enum: [...READ_AREAS] }, location_id: ID('CRM location id from crm_overview.'), query: OBJ('Extra filters as string values.') }, required: ['area', 'location_id'],
    run: async (d, a) => {
      const area = reqStr(a, 'area', 40);
      if (!(READ_AREAS as readonly string[]).includes(area)) throw new ToolInputError('Unknown CRM area.');
      const query = objArg(a, 'query', false);
      return lookup(d, 'GET', `/api/crm/${area}${queryFrom(query, Object.keys(query).slice(0, 10), { location_id: crmLocation(a) })}`);
    },
  }),
  routeTool({
    name: 'crm_command', title: 'Change contacts, custom data, pipelines, calendars or forms', group: 'crm', allowed: adminOrAbove,
    description: `Choose area and command.kind: ${JSON.stringify(inputs.commands)}. Use crm_area for ids. Tag commands use contact_id and tag_id or tag_name.`,
    properties: { area: { type: 'string', enum: [...COMMAND_AREAS] }, location_id: ID('CRM location id.'), command: inputs.commandSchema }, required: ['area', 'location_id', 'command'],
    spec: a => {
      const area = reqStr(a, 'area', 40);
      if (!(COMMAND_AREAS as readonly string[]).includes(area)) throw new ToolInputError('Unknown CRM area.');
      const command = objArg(a, 'command');
      const kind = typeof command.kind === 'string' ? command.kind : '';
      if (!inputs.commands[area].includes(kind)) throw new ToolInputError('Choose a supported command.kind for this area.');
      const location = crmLocation(a);
      if (area === 'contacts' && (kind === 'add_tag' || kind === 'remove_tag')) {
        const contact_id = reqStr(command, 'contact_id', 120);
        const id = optId(command, 'tag_id'), name = optStr(command, 'tag_name', 80);
        if (!!id === !!name) throw new ToolInputError('Choose tag_id or tag_name.');
        const path = `/api/crm/contacts?location_id=${location}`;
        return { command: `crm.contacts.${kind}`, targetKey:`crm-contacts:${contact_id}`, summary:[`${kind} for ${contact_id}`],
          steps:{ replaySafe:true, routes:[['POST','/api/crm/contacts'], ...(name ? [['GET','/api/crm/contacts'] as ['GET',string]] : [])],
            run:async (key,call) => {
              let tag_id = id;
              if (name) {
                const result = await call('GET',path,null);
                if (result.status >= 300) return result;
                const tags = (result.body as {data:{tags?:{name:string;id:string}[]}}).data.tags ?? [];
                const matches = tags.filter(t=>t.name.trim().toLowerCase()===name.toLowerCase());
                if (matches.length !== 1) return {status:422,body:{notPerformed:true,error:'Tag missing or ambiguous at this location. Use tag_id.'}};
                tag_id = matches[0].id;
              }
              const operation = kind === 'add_tag' ? 'add' : 'remove';
              const result = await call('POST', path, {location_id:location,command:{kind:'tag_update', key, tag_id, operation,
                targets:[{contact_id, athlete_id:command.athlete_id}]}});
              return result.status >= 300 ? result : {status:200,body:{ok:true, contact_id, tag_id, operation}};
            } },
        };
      }
      const target = ['contact_id', 'id', 'opportunity_id', 'form_id', 'calendar_id'].map(k => command[k]).find((v): v is string => typeof v === 'string');
      return { command: `crm.${area}.${kind}`, summary: [`CRM ${area}: ${kind}`], method: 'POST', path: `/api/crm/${area}?location_id=${location}`, body: operationId => ({ location_id: location, command: { ...command, ...((kind === 'contact_create' || kind === 'list_save') && !command.id ? { id: operationId } : {}), key: operationId } }), targetKey: target ? `crm-${area}:${target}` : null };
    },
  }),
  routeTool({
    name: 'crm_action', title: 'Reviews, review requests, workflow folders and connections', group: 'crm', allowed: adminOrAbove,
    description: `Choose area and fields.action: ${JSON.stringify(inputs.actions)}. Use crm_area for ids and current revision. Provider authorization and public reply rules still apply.`,
    properties: { area: { type: 'string', enum: [...ACTION_AREAS] }, location_id: ID('CRM location id.'), fields: inputs.actionSchema }, required: ['area', 'location_id', 'fields'],
    spec: a => {
      const area = reqStr(a, 'area', 40);
      if (!(ACTION_AREAS as readonly string[]).includes(area)) throw new ToolInputError('Unknown CRM area.');
      const fields = objArg(a, 'fields');
      const action = typeof fields.action === 'string' ? fields.action : '';
      if (!inputs.actions[area].includes(action)) throw new ToolInputError('Choose a supported fields.action for this area.');
      const location = crmLocation(a);
      return { command: `crm.${area}.${action}`, summary: [`CRM ${area}: ${action}`], method: 'POST', path: `/api/crm/${area}?location_id=${location}`, body: operationId => ({ ...fields, location_id: location, key: operationId, action_key: operationId }) };
    },
  }),
  routeTool({
    name: 'crm_evaluation_service', title: 'Choose the assessment session type', group: 'crm', allowed: adminOrAbove,
    description: 'Set which session type is the location’s lead assessment (evaluation) service, as on CRM calendar settings. Read options with crm_area area=evaluation-service.',
    properties: { location_id: ID('CRM location id.'), session_type_id: ID('Session type id from crm_area evaluation-service.') }, required: ['location_id', 'session_type_id'],
    spec: a => { const location = crmLocation(a); const type = reqId(a, 'session_type_id'); return { command: 'crm.evaluation_service', summary: [`Assessment service → ${type}`], method: 'POST', path: '/api/crm/evaluation-service', body: () => ({ location_id: location, session_type_id: type }), targetKey: `crm-eval:${location}` }; },
  }),
  routeTool({
    name: 'crm_messaging_setup', title: 'Configure CRM email/SMS sending', group: 'messaging', allowed: adminOrAbove,
    description: 'Messaging channel setup for a location (channel email or sms): fields = { action, ...values } as the Messaging settings screen sends it. Real provider activation still requires the facility’s own accounts.',
    properties: { location_id: ID('CRM location id.'), channel: { type: 'string', enum: ['email', 'sms'] }, fields: inputs.messaging }, required: ['location_id', 'channel', 'fields'],
    spec: a => {
      const location = crmLocation(a);
      const channel = a.channel === 'sms' ? 'sms' : a.channel === 'email' ? 'email' : null;
      if (!channel) throw new ToolInputError('channel must be email or sms.');
      const fields = objArg(a, 'fields');
      if (!inputs.messagingActions.includes(String(fields.action))) throw new ToolInputError('Choose a supported messaging setup action.');
      return { command: `crm.messaging.${String(fields.action ?? 'update')}`, summary: [`Messaging ${channel}: ${String(fields.action ?? '')}`], method: 'POST', path: `/api/crm/messaging?location_id=${location}&channel=${channel}`, body: operationId => ({ ...fields, location_id: location, key: fields.action === 'reconcile' ? reqId(fields,'attempt_id') : operationId }), targetKey: `crm-channel:${location}:${channel}` };
    },
  }),
  routeTool({
    name: 'crm_bulk_message', title: 'Bulk email or text CRM contacts', group: 'messaging', allowed: adminOrAbove,
    description: 'Bulk messaging campaigns: fields = { action (e.g. preview, send, schedule, cancel), ...values } as the bulk-messaging screen sends it. Contacts on DND/STOP are always excluded; the action key is the operation id so a retry never sends twice.',
    properties: { location_id: ID('CRM location id.'), fields: OBJ('{ action, ...values }') }, required: ['location_id', 'fields'],
    spec: a => {
      const location = crmLocation(a);
      const fields = objArg(a, 'fields');
      return { command: `crm.bulk.${String(fields.action ?? '')}`, summary: [`Bulk messaging: ${String(fields.action ?? '')}`], method: 'POST', path: `/api/crm/bulk-messaging?location_id=${location}`, body: operationId => ({ ...fields, location_id: location, action_key: operationId }) };
    },
  }),
  routeTool({
    name: 'crm_test_send', title: 'Send a workflow test email or SMS', group: 'messaging', allowed: adminOrAbove,
    description: 'Send a test of a workflow email or SMS to a staff address/number (fields as the workflow editor sends them: to, subject, body…).',
    properties: { location_id: ID('CRM location id.'), channel: { type: 'string', enum: ['email', 'sms'] }, fields: inputs.testSend }, required: ['location_id', 'channel', 'fields'],
    spec: a => {
      const location = crmLocation(a);
      const path = a.channel === 'sms' ? '/api/crm/workflows/test-sms' : a.channel === 'email' ? '/api/crm/workflows/test-email' : null;
      if (!path) throw new ToolInputError('channel must be email or sms.');
      return { command: `crm.test_${String(a.channel)}`, summary: [`Test ${String(a.channel)}`], method: 'POST', path: `${path}?location_id=${location}`, body: () => inputs.testPayload(a.channel, objArg(a, 'fields')) };
    },
  }),
  routeTool({
    name: 'crm_lead_booking', title: 'Book a lead into an assessment slot', group: 'crm', allowed: adminOrAbove,
    description: 'Book a prospect into a public calendar slot exactly as the self-booking link does (fields as the booking page sends: calendar slug, slot, contact details).',
    properties: { fields: inputs.leadBooking }, required: ['fields'],
    spec: a => {
      const fields = objArg(a, 'fields');
      if (fields.kind !== undefined && fields.kind !== 'book') throw new ToolInputError('Only new lead bookings are supported.');
      return { command: 'crm.lead_booking', summary: ['Book lead appointment'], method: 'POST', path: '/api/crm/lead-booking', body: operationId => ({ ...fields, kind:'book', key: operationId }) };
    },
  }),
];

// ── Reporting, marketing, HQ and Stripe Connect ──────────────────────────────
const ADMIN: AgentTool[] = [
  {
    name: 'revenue_report_send', title: 'Email the revenue report', kind: 'write', group: 'messaging', allowed: ownerOrSuperAdmin,
    description: 'Email the owner revenue report for a date range (default: last 12 months). Totals are computed by Clubhouse, exactly as the Revenue Reports page shows them.',
    inputSchema: { type: 'object', properties: { start_date: { type: 'string' }, end_date: { type: 'string' }, ...WRITE_PROPS } },
    run: async (d, a) => {
      deny(d, 'messaging');
      if (!d.ctx.tenantId) throw new ToolInputError('Revenue reports are per location.');
      const end = isoDay(a.end_date, today());
      const start = isoDay(a.start_date, daysAgo(365));
      // Same queries as the Revenue Reports page (the owner role was verified from the session).
      const client = createServiceClient() as unknown as SupabaseClient;
      const [data, transactions] = await Promise.all([getRevenueReportsData(client, d.ctx.tenantId, { from: start, to: end }), getRevenueTransactions(client, d.ctx.tenantId, start, end)]);
      return write(d, a, { command: 'messaging.revenue_report', group: 'messaging', summary: [`Email revenue report ${start} – ${end}`], method: 'POST', path: '/api/owner/send-revenue-report', body: () => ({ eftTotal: data.eftVsOtc.eftTotal, otcTotal: data.eftVsOtc.otcTotal, transactionCount: transactions.length, startDate: start, endDate: end }) });
    },
  },
  readTool({
    name: 'report_meta_ads_detail', title: 'Meta ads drill-down', allowed: ownerOrSuperAdmin,
    description: 'Meta ads detail beyond report_meta_ads: view=ads (ad-level results), audience (age/gender/placement breakdown) or preview (ad creative preview). location_id plus optional from/to (YYYY-MM-DD) and the screen’s other filters in query.',
    properties: { view: { type: 'string', enum: ['ads', 'audience', 'preview'] }, location_id: ID('Location id.'), from: { type: 'string' }, to: { type: 'string' }, query: OBJ('Extra filters (e.g. campaign, adset, ad).') }, required: ['view', 'location_id'],
    run: (d, a) => {
      const view = reqStr(a, 'view', 10);
      if (!['ads', 'audience', 'preview'].includes(view)) throw new ToolInputError('Unknown view.');
      const query = objArg(a, 'query', false);
      return lookup(d, 'GET', `/api/owner/marketing/meta/${view}${queryFrom({ ...query, from: a.from, to: a.to }, [...Object.keys(query).slice(0, 8), 'from', 'to'], { location: reqId(a, 'location_id') })}`);
    },
  }),
  readTool({ name: 'ad_accounts', title: 'Ad accounts and location links', allowed: ownerOrSuperAdmin, description: 'Meta ad accounts visible to Clubhouse and which location each is linked to.', properties: { location_id: { type: 'string' } }, run: async (d, a) => ({ accounts: d.ctx.network?await lookup(d, 'GET', '/api/marketing/ad-accounts'):undefined, links: await lookup(d, 'GET', `/api/marketing/ad-account-links${optId(a, 'location_id') ? `?location_id=${optId(a, 'location_id')}` : ''}`) }) }),
  {
    name: 'ad_account_link', title: 'Link or unlink an ad account', kind: 'write', group: 'admin', allowed: ownerOrSuperAdmin,
    description: 'Link a Meta ad account to a location for marketing reports (allow_shared to share one account), or unlink it.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['link', 'unlink'] }, location_id: ID('Location id.'), ad_account_id: { type: 'string' }, allow_shared: { type: 'boolean' }, ...WRITE_PROPS }, required: ['action', 'location_id'] },
    run: async (d, a) => {
      const location = reqId(a, 'location_id');
      if (a.action === 'unlink') return write(d, a, { command: 'admin.ad_account_unlink', group: 'admin', summary: [`Unlink ad account from ${location}`], method: 'DELETE', path: `/api/marketing/ad-account-links?location_id=${location}`, targetKey: `ad-link:${location}` });
      return write(d, a, { command: 'admin.ad_account_link', group: 'admin', summary: [`Link ad account ${String(a.ad_account_id)} to ${location}`], method: 'PUT', path: '/api/marketing/ad-account-links', body: () => ({ location_id: location, ad_account_id: reqStr(a, 'ad_account_id', 60), allow_shared: a.allow_shared === true }), targetKey: `ad-link:${location}` });
    },
  },
  routeTool({ name: 'hq_invite', title: 'Invite a staff member (HQ)', group: 'admin', allowed: superAdminOnly, description: 'Invite an owner/admin/coach to a location by email.', properties: { email: { type: 'string' }, first_name: { type: 'string' }, last_name: { type: 'string' }, role: { type: 'string' }, tenant_slug: { type: 'string' }, location_id: { type: 'string' } }, required: ['email', 'first_name', 'last_name', 'role', 'tenant_slug'], spec: a => ({ command: 'hq.invite', summary: [`Invite ${String(a.first_name)} ${String(a.last_name)} as ${String(a.role)}`], method: 'POST', path: '/api/hq/invite', body: () => ({ email: reqStr(a, 'email', 200), firstName: reqStr(a, 'first_name', 80), lastName: reqStr(a, 'last_name', 80), role: reqStr(a, 'role', 30), tenantSlug: reqStr(a, 'tenant_slug', 80), locationId: optId(a, 'location_id') }), targetKey: `invite:${String(a.email).toLowerCase()}` }) }),
  routeTool({ name: 'hq_invite_revoke', title: 'Revoke an invitation (HQ)', group: 'admin', allowed: superAdminOnly, description: 'Revoke a pending staff invitation.', properties: { invite_id: ID('Invitation id.') }, required: ['invite_id'], spec: a => ({ command: 'hq.invite_revoke', summary: [`Revoke invitation ${String(a.invite_id)}`], method: 'POST', path: `/api/hq/invite/${reqId(a, 'invite_id')}/revoke` }) }),
  routeTool({ name: 'hq_location_create', title: 'Create a location (HQ)', group: 'admin', allowed: superAdminOnly, description: 'Add a location to an existing franchise (existing_tenant_slug) or a new one (is_new_tenant, tenant_name, tenant_slug).', properties: { is_new_tenant: { type: 'boolean' }, tenant_name: { type: 'string' }, tenant_slug: { type: 'string' }, existing_tenant_slug: { type: 'string' }, location_name: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' } }, required: ['location_name'], spec: a => ({ command: 'hq.location_create', summary: [`Create location ${String(a.location_name)}`], method: 'POST', path: '/api/hq/locations', body: () => ({ isNewTenant: a.is_new_tenant === true, tenantName: optStr(a, 'tenant_name', 120), tenantSlug: optStr(a, 'tenant_slug', 80), existingTenantSlug: optStr(a, 'existing_tenant_slug', 80), locationName: reqStr(a, 'location_name', 120), city: optStr(a, 'city', 80), state: optStr(a, 'state', 40) }) }) }),
  routeTool({ name: 'hq_location_update', title: 'Edit a location (HQ)', group: 'admin', allowed: superAdminOnly, description: 'Change a location’s name, address, contact, timezone or active state (fields: name, address, city, state, zip, phone, email, timezone, is_active).', properties: { location_id: ID('Location id.'), fields: OBJ('Fields to change.') }, required: ['location_id', 'fields'], spec: a => ({ command: 'hq.location_update', summary: [`Edit location ${String(a.location_id)}`], method: 'PATCH', path: `/api/hq/locations/${reqId(a, 'location_id')}`, body: () => objArg(a, 'fields'), targetKey: `location:${String(a.location_id)}` }) }),
  readTool({ name: 'hq_settings', title: 'Network settings (HQ)', allowed: superAdminOnly, description: 'Network branding and royalty settings.', run: d => lookup(d, 'GET', '/api/hq/settings') }),
  routeTool({ name: 'hq_settings_update', title: 'Change network settings (HQ)', group: 'admin', allowed: superAdminOnly, description: 'Update branding or royalty settings: fields = { type: "branding"|"royalty", ...values }.', properties: { fields: OBJ('{ type, ...values }') }, required: ['fields'], spec: a => ({ command: 'hq.settings', summary: [`Update ${String(objArg(a, 'fields').type ?? '')} settings`], method: 'PATCH', path: '/api/hq/settings', body: () => objArg(a, 'fields') }) }),
  routeTool({ name: 'hq_team_update', title: 'Ban, unban or change a staff role (HQ)', group: 'admin', allowed: superAdminOnly, description: 'action ban, unban or update_role (from_role, role) for a user.', properties: { user_id: ID('User id.'), action: { type: 'string', enum: ['ban', 'unban', 'update_role'] }, from_role: { type: 'string' }, role: { type: 'string' } }, required: ['user_id', 'action'], spec: a => ({ command: `hq.team_${String(a.action)}`, summary: [`${String(a.action)} user ${String(a.user_id)}`], method: 'PATCH', path: '/api/hq/team', body: () => ({ userId: reqId(a, 'user_id'), action: reqStr(a, 'action', 20), fromRole: optStr(a, 'from_role', 30), role: optStr(a, 'role', 30) }), targetKey: `user:${String(a.user_id)}` }) }),
  routeTool({ name: 'stripe_connect_link', title: 'Get the Stripe onboarding link', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Create the Stripe Connect onboarding/refresh link for a location. Stripe onboarding happens in a browser: give the returned url to the owner to open.', properties: { location_id: ID('Location id.') }, required: ['location_id'], spec: a => ({ command: 'admin.stripe_connect_link', summary: [`Stripe onboarding link for ${String(a.location_id)}`], method: 'POST', path: '/api/stripe/connect/start', body: () => ({ location_id: reqId(a, 'location_id') }) }) }),
  routeTool({ name: 'stripe_connect_sync', title: 'Refresh Stripe account status', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Re-read the location’s Stripe account capabilities (card payments, payouts) from Stripe.', properties: { location_id: ID('Location id.') }, required: ['location_id'], spec: a => ({ command: 'admin.stripe_connect_sync', summary: [`Sync Stripe account status for ${String(a.location_id)}`], method: 'POST', path: '/api/stripe/connect/sync-status', body: () => ({ location_id: reqId(a, 'location_id') }), targetKey: `stripe-connect:${String(a.location_id)}` }) }),
  routeTool({ name: 'stripe_connect_disconnect', title: 'Disconnect Stripe from a location', group: 'admin', allowed: ownerOrSuperAdmin, description: 'Disconnect the location’s Stripe account. Card payments stop until it is reconnected.', properties: { location_id: ID('Location id.') }, required: ['location_id'], spec: a => ({ command: 'admin.stripe_connect_disconnect', summary: [`Disconnect Stripe for ${String(a.location_id)}`], method: 'POST', path: '/api/stripe/connect/disconnect', body: () => ({ location_id: reqId(a, 'location_id') }), targetKey: `stripe-connect:${String(a.location_id)}` }) }),
];

export const EXTENDED_TOOLS: AgentTool[] = [...PAYMENTS, ...ENROLLMENT, ...CATALOG, ...OPERATIONS, ...CRM, ...ADMIN];
