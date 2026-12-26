import { moneyExact } from './money';
import type { ResolvedPosCustomer } from './posCustomer';
import type { CheckoutDraft, PayMethod } from './types';

/**
 * Takes the money for one front-desk sale. The sale keeps one identity, stored
 * on the phone before any request that could charge, until it is paid or staff
 * start a new one. So a retry, a lost connection or a closed app never charges
 * or records the same sale or split part twice.
 */

export type PosReply = { ok: boolean; status: number; message: string; json: Record<string, unknown> | null };
export type PosSend = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<PosReply>;
export type PosAttempt = { key: string; content: string; draft: CheckoutDraft };
export interface PosStore {
  read(locationId: string): Promise<PosAttempt | null>;
  write(locationId: string, attempt: PosAttempt | null): Promise<void>;
}
export type PosDeps = { send: PosSend; store: PosStore; newKey: () => string };

export type ServerSale = {
  order_id: string;
  status: string;
  total_cents: number;
  collected_cents: number;
  remaining_cents: number;
  payments: Array<{ part_no: number; method: string; amount_cents: number; status: string; url: string | null }>;
  problems: string[];
  receipt: 'sent' | 'off' | 'pending' | 'failed';
  receipt_email: string | null;
  transaction_id: string | null;
  card_last4: string | null;
};

export type PosIntent = { client_secret: string; order_id: string; payment_intent_id: string; total_cents: number };

export type PosRequest = {
  locationId: string;
  draft: CheckoutDraft;
  customer: ResolvedPosCustomer;
  kidId: string | null;
  items: unknown[];
  totalCents: number;
  /** One entry, or two for a split. */
  legs: Array<{ method: PayMethod; amountCents: number }>;
};

export type PosOutcome =
  | { type: 'paid'; sale: ServerSale }
  | { type: 'pending'; sale: ServerSale | null; message: string; linkUrl: string | null }
  | { type: 'card-entry'; intent: PosIntent }
  | { type: 'error'; message: string; sale: ServerSale | null; reload: boolean };

const UNSURE = 'The payment could not be confirmed. Try again: you will not be charged twice.';
const SERVER_METHOD: Record<PayMethod, string> = { 'saved-card': 'saved_card', card: 'new_card', cash: 'cash', link: 'link' };

/** Changes whenever the next charge would be for something else. */
export function saleContent(request: PosRequest): string {
  return JSON.stringify([
    request.locationId, request.customer.familyId ?? 'walk-in', request.kidId,
    (request.draft.promoCode ?? '').toLowerCase(), request.totalCents, request.items,
  ]);
}

function failure(message: string, sale: ServerSale | null = null, reload = false): PosOutcome {
  return { type: 'error', message, sale, reload };
}

function readSale(reply: PosReply): ServerSale | null {
  const sale = reply.json?.sale;
  return sale && typeof sale === 'object' ? sale as ServerSale : null;
}

export async function fetchSale(send: PosSend, key: string) {
  const reply = await send('GET', `/api/owner/pos/sale?sale_key=${encodeURIComponent(key)}`);
  return { ok: reply.ok, message: reply.message, sale: readSale(reply) };
}

const lockedMessage = (sale: ServerSale) =>
  `${moneyExact(sale.collected_cents)} was already collected on an unfinished sale of ${moneyExact(sale.total_cents)}. `
  + 'Put the same items and customer back to collect the rest, or tap Start new sale.';

export async function runPosSale(deps: PosDeps, request: PosRequest): Promise<PosOutcome> {
  const { send, store } = deps;
  const content = saleContent(request);
  let attempt = await store.read(request.locationId);
  let sale: ServerSale | null = null;

  if (attempt) {
    const status = await fetchSale(send, attempt.key);
    if (!status.ok) return failure(`${status.message} Nothing new was charged.`);
    sale = status.sale;
    if (sale?.status === 'paid') {
      await store.write(request.locationId, null);
      if (attempt.content === content) return { type: 'paid', sale };
      return failure(`The earlier sale of ${moneyExact(sale.total_cents)} was already paid. Check Recent POS Sales, then tap again to charge this one.`, sale);
    }
    if (attempt.content !== content) {
      if (sale && sale.collected_cents > 0) return failure(lockedMessage(sale), sale);
      // Void the earlier attempt first, so its card entry or link can never be paid too.
      const voided = await send('POST', '/api/owner/pos/sale', { action: 'abandon', sale_key: attempt.key });
      if (!voided.ok) return failure(`${voided.message} Nothing new was charged.`);
      const after = readSale(voided);
      if (after && after.collected_cents > 0) return failure(lockedMessage(after), after);
      attempt = null;
      sale = null;
    }
  }

  attempt = { key: attempt?.key ?? deps.newKey(), content, draft: request.draft };
  // Saved before any money moves, so a closed app can still find this sale.
  await store.write(request.locationId, attempt);

  const collected = sale?.collected_cents ?? 0;
  let todo: Array<{ method: PayMethod; partNo: number; amountCents?: number }>;
  if (sale && collected > 0) {
    // Only the remainder is ever collected on a part-paid sale.
    const paid = sale.payments.filter((part) => part.status === 'paid');
    const open = sale.payments.find((part) => part.status !== 'paid');
    const leg = request.legs.find((row) => !paid.some((part) => part.method === SERVER_METHOD[row.method])) ?? request.legs[0]!;
    todo = [{ method: leg.method, partNo: open?.part_no ?? (paid[0]?.part_no === 1 ? 2 : 1), amountCents: sale.remaining_cents }];
  } else {
    // Cards first (they can be declined), then cash, then the link that waits.
    const rank = (method: PayMethod) => (method === 'cash' ? 1 : method === 'link' ? 2 : 0);
    todo = [...request.legs]
      .sort((a, b) => rank(a.method) - rank(b.method))
      .map((leg, index) => ({
        method: leg.method,
        partNo: index + 1,
        amountCents: request.legs.length > 1 ? leg.amountCents : undefined,
      }));
  }

  const email = request.draft.email?.trim() || '';
  let linkUrl: string | null = null;
  let linkMessage = '';
  for (const part of todo) {
    const path = part.method === 'cash' ? '/api/owner/pos/record-tender'
      : part.method === 'link' ? '/api/owner/pos/send-link'
      : '/api/owner/pos/create-intent';
    const reply = await send('POST', path, {
      location_id: request.locationId,
      customer_type: request.customer.customerType,
      family_id: request.customer.familyId,
      kid_id: request.kidId,
      customer_name: request.customer.customerName,
      customer_email: email || request.customer.customerEmail,
      receipt_email: email || null,
      send_receipt: request.draft.receiptOn,
      promo_code: request.draft.promoCode,
      idempotency_key: attempt.key,
      items: request.items,
      part_no: part.partNo,
      amount_cents: part.amountCents,
      expected_total_cents: request.totalCents,
      payment_mode: path.endsWith('create-intent') ? SERVER_METHOD[part.method] : undefined,
    });
    if (!reply.ok) {
      const message = reply.status === 0 || reply.status >= 500 ? `${reply.message} ${UNSURE}` : reply.message;
      const done = sale?.collected_cents ?? 0;
      return failure(
        done > 0 ? `${moneyExact(done)} is collected. ${moneyExact(sale!.remaining_cents)} is still due. ${message}` : message,
        sale,
        reply.status >= 400 && reply.status < 500,
      );
    }
    sale = readSale(reply) ?? sale;
    if (part.method === 'card' && reply.json?.status !== 'succeeded') {
      const json = reply.json ?? {};
      if (typeof json.client_secret === 'string' && json.client_secret && typeof json.order_id === 'string') {
        return {
          type: 'card-entry',
          intent: {
            client_secret: json.client_secret,
            order_id: json.order_id,
            payment_intent_id: String(json.payment_intent_id ?? ''),
            total_cents: Number(json.total_cents ?? request.totalCents),
          },
        };
      }
      return failure(UNSURE, sale);
    }
    if (part.method === 'saved-card' && reply.json?.status !== 'succeeded') return failure(UNSURE, sale);
    if (part.method === 'link' && sale?.status !== 'paid') {
      linkUrl = typeof reply.json?.payment_url === 'string' ? reply.json.payment_url : null;
      linkMessage = typeof reply.json?.message === 'string' ? reply.json.message : 'Payment link ready. Nothing was charged yet.';
    }
  }

  if (sale?.status === 'paid') {
    await store.write(request.locationId, null);
    return { type: 'paid', sale };
  }
  if (linkMessage) {
    const done = sale?.collected_cents ?? 0;
    return {
      type: 'pending',
      sale,
      linkUrl,
      message: done > 0 ? `${moneyExact(done)} collected. ${linkMessage} The sale completes when the link is paid.` : `${linkMessage} The sale completes when it is paid.`,
    };
  }
  return failure(sale ? `${moneyExact(sale.collected_cents)} is collected. ${moneyExact(sale.remaining_cents)} is still due.` : UNSURE, sale);
}

/** Records the card sheet's payment. Safe to repeat. */
export async function confirmPosCard(deps: PosDeps, locationId: string, intent: PosIntent): Promise<PosOutcome> {
  const reply = await deps.send('POST', '/api/owner/pos/confirm', {
    order_id: intent.order_id,
    payment_intent_id: intent.payment_intent_id,
  });
  const sale = readSale(reply);
  if (!reply.ok || !sale) {
    return failure(`${reply.ok ? '' : `${reply.message} `}The card payment is not recorded yet. Tap Enter card again: you will not be charged twice.`);
  }
  if (sale.status !== 'paid') return failure(UNSURE, sale);
  await deps.store.write(locationId, null);
  return { type: 'paid', sale };
}

/** The unfinished sale for this location, after asking the server what happened to it. */
export async function resumePosSale(deps: PosDeps, locationId: string): Promise<{ draft: CheckoutDraft; sale: ServerSale | null } | null> {
  const attempt = await deps.store.read(locationId);
  if (!attempt) return null;
  const status = await fetchSale(deps.send, attempt.key);
  if (!status.ok) return { draft: attempt.draft, sale: null };
  if (status.sale?.status === 'paid' || status.sale?.status === 'cancelled') {
    await deps.store.write(locationId, null);
  }
  return { draft: attempt.draft, sale: status.sale };
}

/** Leaves the unfinished sale behind. Anything already collected stays recorded. */
export async function discardPosSale(deps: PosDeps, locationId: string): Promise<{ ok: boolean; message: string }> {
  const attempt = await deps.store.read(locationId);
  if (!attempt) return { ok: true, message: '' };
  const reply = await deps.send('POST', '/api/owner/pos/sale', { action: 'abandon', sale_key: attempt.key });
  if (!reply.ok) return { ok: false, message: `${reply.message} The earlier sale is still open.` };
  await deps.store.write(locationId, null);
  return { ok: true, message: '' };
}

/** Redoes stock, pack credits and the receipt. Never charges. */
export async function retryPosSteps(send: PosSend, orderId: string) {
  const reply = await send('POST', '/api/owner/pos/sale', { action: 'retry', order_id: orderId });
  return { ok: reply.ok, message: reply.message, sale: readSale(reply) };
}
