import type {
  CatalogItem,
  CheckoutDraft,
  LocationBooks,
  MoneyDesk,
  PayMethod,
  PromoOffer,
  SignupForm,
} from './types';

/**
 * Published Stripe test cards. Anything else is refused so a real card
 * number is never treated as a charge, even in the preview.
 * https://docs.stripe.com/testing#cards
 */
export const STRIPE_TEST_CARDS: Record<string, 'paid' | 'declined' | 'insufficient' | 'expired' | 'cvc'> = {
  '4242424242424242': 'paid',
  '4000056655665556': 'paid',
  '5555555555554444': 'paid',
  '5200828282828210': 'paid',
  '378282246310005': 'paid',
  '6011111111111117': 'paid',
  '4000000000000002': 'declined',
  '4000000000009995': 'insufficient',
  '4000000000009987': 'declined',
  '4000000000000069': 'expired',
  '4000000000000127': 'cvc',
};

/**
 * Room under the last control so it can sit fully above the ask bar and the
 * bottom tab bar. The ask bar adds about 68px on top of the tab inset.
 */
export const OWNER_SCROLL_CLEARANCE = 300;

export interface ChargeInput {
  method: PayMethod;
  pan?: string;
  exp?: string;
  cvc?: string;
  linkEmail?: string;
}

export interface QuoteLine {
  item: CatalogItem;
  qty: number;
  lineCents: number;
}

export interface Quote {
  item: CatalogItem | null;
  lines: QuoteLine[];
  priceCents: number;
  promoCents: number;
  rewardCents: number;
  pointsSpent: number;
  taxRateBps: number;
  taxCents: number;
  totalCents: number;
}

export type ChargePlan =
  | {
    ok: true;
    status: 'paid' | 'link-sent' | 'later';
    receipt: string;
    last4: string | null;
    totalCents: number;
    method: PayMethod;
  }
  | { ok: false; error: string };

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function isAmexNumber(raw: string): boolean {
  const digits = digitsOnly(raw);
  return digits.startsWith('34') || digits.startsWith('37');
}

export function cardDigitLimit(raw: string): number {
  return isAmexNumber(raw) ? 15 : 16;
}

export function cardNumberMaxLength(raw: string): number {
  return isAmexNumber(raw) ? 17 : 19;
}

export function formatCardNumber(raw: string): string {
  const digits = digitsOnly(raw).slice(0, cardDigitLimit(raw));
  if (isAmexNumber(digits)) {
    const first = digits.slice(0, 4);
    const second = digits.slice(4, 10);
    const third = digits.slice(10, 15);
    return [first, second, third].filter(Boolean).join(' ');
  }
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function formatCardExp(raw: string): string {
  const digits = digitsOnly(raw).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)} / ${digits.slice(2)}`;
}

export function formatCvc(raw: string): string {
  return digitsOnly(raw).slice(0, 4);
}

export const CARD_EXP_MAX_LENGTH = 7;
export const CARD_CVC_MAX_LENGTH = 4;

export function customerChosen(memberId: string | 'walk-in' | '' | null | undefined): boolean {
  return memberId === 'walk-in' || (typeof memberId === 'string' && memberId.length > 0);
}

export function classifyTestCard(pan: string): 'paid' | 'declined' | 'insufficient' | 'expired' | 'cvc' | 'refused' {
  return STRIPE_TEST_CARDS[digitsOnly(pan)] ?? 'refused';
}

export function last4Of(pan: string): string {
  const digits = digitsOnly(pan);
  return digits.slice(-4);
}

export function cardExpiryOk(exp: string, now: Date): boolean {
  const digits = digitsOnly(exp);
  if (digits.length < 4) return false;
  const month = Number(digits.slice(0, 2));
  const year = 2000 + Number(digits.slice(-2));
  if (month < 1 || month > 12) return false;
  return new Date(year, month, 1).getTime() > now.getTime();
}

export function moneyExact(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export function attendancePercent(here: number, booked: number): number | null {
  if (booked <= 0) return null;
  return Math.round((here / booked) * 100);
}

export function promoOffCents(priceCents: number, promo: PromoOffer | null): number {
  if (!promo || priceCents <= 0) return 0;
  if (promo.discountType === 'percent') {
    const pct = Math.max(0, Math.min(100, promo.discountValue));
    return Math.min(priceCents, Math.round((priceCents * pct) / 100));
  }
  return Math.min(priceCents, Math.max(0, promo.discountValue));
}

export function findPromo(promos: PromoOffer[], code: string): PromoOffer | null {
  const key = code.trim().toLowerCase();
  if (!key) return null;
  return promos.find((promo) => promo.code.toLowerCase() === key) ?? null;
}

export function checkoutCart(desk: MoneyDesk): { id: string; qty: number }[] {
  if (desk.checkout.cart.length > 0) return desk.checkout.cart;
  if (desk.checkout.itemId) return [{ id: desk.checkout.itemId, qty: 1 }];
  return [];
}

export function quoteCheckout(desk: MoneyDesk, points: number): Quote {
  const lines: QuoteLine[] = [];
  for (const line of checkoutCart(desk)) {
    const item = desk.catalog.find((row) => row.id === line.id);
    if (!item || line.qty <= 0) continue;
    lines.push({ item, qty: line.qty, lineCents: item.priceCents * line.qty });
  }
  const item = lines[0]?.item ?? desk.catalog.find((row) => row.id === desk.checkout.itemId) ?? null;
  const priceCents = lines.reduce((sum, line) => sum + line.lineCents, 0);
  const promo = desk.checkout.promoCode ? findPromo(desk.promos, desk.checkout.promoCode) : null;
  const promoCents = promoOffCents(priceCents, promo);
  const afterPromo = Math.max(0, priceCents - promoCents);
  const pointCents = Math.floor((Math.max(0, points) * 100) / Math.max(1, desk.pointsPerDollar));
  const rewardCents = desk.checkout.redeemRewards ? Math.min(pointCents, afterPromo) : 0;
  const taxableCents = Math.max(0, afterPromo - rewardCents);
  const taxRateBps = Math.max(0, Math.min(2500, Math.round(desk.taxRateBps || 0)));
  const taxCents = taxRateBps > 0 ? Math.round((taxableCents * taxRateBps) / 10000) : 0;
  return {
    item,
    lines,
    priceCents,
    promoCents,
    rewardCents,
    pointsSpent: rewardCents,
    taxRateBps,
    taxCents,
    totalCents: taxableCents + taxCents,
  };
}

export function taxPercentLabel(taxRateBps: number): string {
  return `${(Math.max(0, taxRateBps) / 100).toFixed(2)}%`;
}

export function posIntentItems(desk: MoneyDesk): Array<
  | { item_type: 'catalog'; product_id: string; quantity: number }
  | { item_type: 'custom'; name: string; unit_price_cents: number; quantity: number; category: string }
> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return quoteCheckout(desk, 0).lines.map((line) => {
    if (line.item.productId && uuid.test(line.item.productId)) {
      return { item_type: 'catalog' as const, product_id: line.item.productId, quantity: line.qty };
    }
    return {
      item_type: 'custom' as const,
      name: line.item.name,
      unit_price_cents: line.item.priceCents,
      quantity: line.qty,
      category: line.item.category === 'retail' ? 'gear' : 'sessions',
    };
  });
}

export function cartChargeSummary(desk: MoneyDesk): string {
  const lines = quoteCheckout(desk, 0).lines;
  if (lines.length === 0) return 'Desk sale';
  return lines.map((line) => (line.qty > 1 ? `${line.item.name} ×${line.qty}` : line.item.name)).join(', ');
}

export function locationBook(books: LocationBooks[], locationId: string): LocationBooks | null {
  return books.find((book) => book.locationId === locationId) ?? null;
}

export function weekBooks(books: LocationBooks[], scope: string | 'all'): LocationBooks[] {
  if (scope === 'all') return books;
  return books.filter((book) => book.locationId === scope);
}

export function sumWeekCents(books: LocationBooks[]): number {
  return books.reduce((sum, book) => sum + book.weekCents, 0);
}

/**
 * What to say when refunds and disputes cannot be shown completely.
 * Paid payment_events are the parent of billing_adjustments. The billing
 * webhook on main does not write that paid row, so the ledger stays empty
 * even when Stripe has a refund or dispute.
 */
export function ledgerGapNote(input: {
  paidCount: number;
  adjustmentCount: number;
  adjustmentsReadable: boolean;
}): string | null {
  if (!input.adjustmentsReadable) {
    return 'Refunds and disputes are not readable from this phone yet.';
  }
  if (input.paidCount === 0) {
    return 'No paid charges are on file. Refunds and disputes attach to a paid charge, and the billing webhook is not writing that paid row yet.';
  }
  if (input.adjustmentCount === 0) return null;
  return null;
}

const STAGE_BUCKET: Record<string, MoneyDesk['pipeline'][number]['id']> = {
  new: 'new',
  contacted: 'contacted',
  qualified: 'trial',
  trial: 'trial',
  closed: 'won',
  won: 'won',
  enrolled: 'won',
};

/** Counts from `crm_sales_snapshot`: stages plus opportunities on those stages. */
export function pipelineFromSnapshot(snapshot: {
  stages?: { id?: string; name?: string }[];
  opportunities?: { stage_id?: string }[];
} | null): MoneyDesk['pipeline'] {
  const counts = emptyPipeline();
  const stages = snapshot?.stages ?? [];
  const bucketById = new Map<string, MoneyDesk['pipeline'][number]['id']>();
  for (const stage of stages) {
    if (!stage.id) continue;
    const bucket = STAGE_BUCKET[(stage.name ?? '').trim().toLowerCase()];
    if (bucket) bucketById.set(stage.id, bucket);
  }
  const opportunities = snapshot?.opportunities ?? [];
  if (opportunities.length === 0 && stages.length > 0) {
    return counts;
  }
  for (const opportunity of opportunities) {
    const bucket = opportunity.stage_id ? bucketById.get(opportunity.stage_id) : undefined;
    const row = counts.find((item) => item.id === (bucket ?? 'new'));
    if (row) row.count += 1;
  }
  return counts;
}

export function emptyPipeline(): MoneyDesk['pipeline'] {
  return [
    { id: 'new', label: 'New', count: 0 },
    { id: 'contacted', label: 'Contacted', count: 0 },
    { id: 'trial', label: 'Trial', count: 0 },
    { id: 'won', label: 'Won', count: 0 },
  ];
}

export function pipelineTotal(stages: MoneyDesk['pipeline']): number {
  return stages.reduce((sum, stage) => sum + stage.count, 0);
}

export function isE2eLabel(value: string): boolean {
  return value.trim().toLowerCase().startsWith('e2e-');
}

export function signupFullName(form: Pick<SignupForm, 'firstName' | 'lastName' | 'name'>): string {
  const joined = `${form.firstName ?? ''} ${form.lastName ?? ''}`.trim();
  return joined || form.name.trim();
}

export function splitPersonName(value: string): { firstName: string; lastName: string } {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}

export function validateSignup(form: SignupForm): { ok: true } | { ok: false; error: string } {
  const firstName = (form.firstName ?? '').trim();
  const lastName = (form.lastName ?? '').trim();
  if (!firstName || !lastName) {
    return { ok: false, error: 'Add a first name and a last name.' };
  }
  if (!form.phone.trim() || !form.email.trim()) {
    return { ok: false, error: 'Add a phone and email.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    return { ok: false, error: 'That email does not look right.' };
  }
  if (!(form.athleteFirstName ?? '').trim()) {
    return { ok: false, error: 'Add the athlete’s first name.' };
  }
  if (!form.planId) return { ok: false, error: 'Choose a membership.' };
  if (!form.waiver) return { ok: false, error: 'Choose how the waiver gets signed.' };
  if (form.waiver === 'phone' && !form.signed) {
    return { ok: false, error: 'Have them sign on this phone, or text the waiver link.' };
  }
  return { ok: true };
}

export function formatSplitMethodLabel(method: PayMethod | null, cardLabel?: string | null): string {
  if (method === 'cash') return 'Cash';
  if (method === 'saved-card') return cardLabel ? `Saved ${cardLabel}` : 'Saved card';
  if (method === 'link') return 'Card link';
  if (method === 'card') return 'Card';
  return 'Pick one';
}

function methodLabel(method: PayMethod, cardLabel: string | null, last4: string | null): string {
  if (method === 'saved-card') return cardLabel ? `saved ${cardLabel}` : 'saved card';
  if (method === 'cash') return 'cash';
  if (method === 'link') return 'card link';
  return last4 ? `card •• ${last4}` : 'card';
}

export function planCharge(
  desk: MoneyDesk,
  points: number,
  cardLabel: string | null,
  input: ChargeInput,
  now: Date,
): ChargePlan {
  const quote = quoteCheckout(desk, points);
  if (!quote.item || quote.lines.length === 0) return { ok: false, error: 'Choose what they are buying.' };
  const checkout: CheckoutDraft = desk.checkout;
  if (!customerChosen(checkout.memberId)) {
    return { ok: false, error: 'Select a customer before selling. Nothing was charged.' };
  }
  const total = quote.totalCents;

  if (checkout.splitOn) {
    if (!checkout.splitFirst || !checkout.splitSecond) return { ok: false, error: 'Pick two ways to pay.' };
    if (checkout.splitFirst === checkout.splitSecond) return { ok: false, error: 'Use two different ways to pay.' };
    if (checkout.splitFirst === 'card' || checkout.splitSecond === 'card') {
      return { ok: false, error: 'Enter the card on its own, or send a card link for that half.' };
    }
    if (
      (checkout.splitFirst === 'saved-card' || checkout.splitSecond === 'saved-card')
      && (checkout.memberId === 'walk-in' || !cardLabel)
    ) {
      return { ok: false, error: 'This customer has no saved card on file. Use Cash or Card link for that part of the split.' };
    }
    const first = checkout.splitFirstCents ?? 0;
    if (first <= 0 || first >= total) {
      return { ok: false, error: 'Enter a first amount that is less than the total.' };
    }
    const second = total - first;
    const receipt = `Split ${moneyExact(first)} ${methodLabel(checkout.splitFirst, cardLabel, null)} and ${moneyExact(second)} ${methodLabel(checkout.splitSecond, cardLabel, null)}.${checkout.receiptOn ? ' Receipt on.' : ''}`;
    return { ok: true, status: 'paid', receipt, last4: null, totalCents: total, method: checkout.splitFirst };
  }

  if (input.method === 'saved-card') {
    if (checkout.memberId === 'walk-in' || !cardLabel) {
      return { ok: false, error: 'No saved card. Enter the card instead. Nothing was charged.' };
    }
    return {
      ok: true,
      status: 'paid',
      receipt: `Charged ${cardLabel} ${moneyExact(total)}.${checkout.receiptOn ? ' Receipt on.' : ''}`,
      last4: cardLabel.slice(-4),
      totalCents: total,
      method: 'saved-card',
    };
  }

  if (input.method === 'cash') {
    return {
      ok: true,
      status: 'paid',
      receipt: `Cash ${moneyExact(total)} taken at the desk.${checkout.receiptOn ? ' Receipt on.' : ''} This cash sale is not posted to Stripe.`,
      last4: null,
      totalCents: total,
      method: 'cash',
    };
  }

  if (input.method === 'link') {
    return {
      ok: true,
      status: 'link-sent',
      receipt: `Card link ready for ${moneyExact(total)}. Nothing was charged yet.`,
      last4: null,
      totalCents: total,
      method: 'link',
    };
  }

  const outcome = classifyTestCard(input.pan ?? '');
  if (outcome === 'refused') {
    return { ok: false, error: 'Only a Stripe test card can be used here. Nothing was charged.' };
  }
  if (!cardExpiryOk(input.exp ?? '', now)) {
    return { ok: false, error: 'That expiration date is not valid. Nothing was charged.' };
  }
  const cvc = digitsOnly(input.cvc ?? '');
  if (cvc.length < 3 || cvc.length > 4) {
    return { ok: false, error: 'Enter the card security code. Nothing was charged.' };
  }
  if (outcome === 'declined') return { ok: false, error: 'The card was declined. Nothing was charged.' };
  if (outcome === 'insufficient') return { ok: false, error: 'Insufficient funds. Nothing was charged.' };
  if (outcome === 'expired') return { ok: false, error: 'The card is expired. Nothing was charged.' };
  if (outcome === 'cvc') return { ok: false, error: 'The security code was declined. Nothing was charged.' };
  const last4 = last4Of(input.pan ?? '');
  return {
    ok: true,
    status: 'paid',
    receipt: `Charged card •• ${last4} ${moneyExact(total)}.${checkout.receiptOn ? ' Receipt on.' : ''}`,
    last4,
    totalCents: total,
    method: 'card',
  };
}

export function primaryPayLabel(method: PayMethod | null, cardLabel: string | null, totalCents: number, splitOn: boolean): string {
  const amount = moneyExact(totalCents);
  if (splitOn) return `Charge split · ${amount}`;
  if (method === 'cash') return `Take cash · ${amount}`;
  if (method === 'link' || method == null) return `Send card link · ${amount}`;
  if (method === 'card') return `Enter card · ${amount}`;
  return `Charge ${cardLabel ?? 'saved card'} · ${amount}`;
}

export function blankSignup(planId: string): SignupForm {
  return {
    name: '',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    athlete: '',
    athleteFirstName: '',
    athleteLastName: '',
    birthday: '',
    ageGroup: '',
    sportType: '',
    customerMode: 'new',
    crmContactId: null,
    existingFamilyId: null,
    existingKidId: null,
    selectedContactName: '',
    planId,
    waiver: null,
    signed: false,
    signaturePaths: [],
    signatureImageData: null,
    status: 'editing',
    error: null,
    memberId: null,
    bookOpen: false,
    enrollmentRequestId: null,
    enrollmentMembershipId: null,
    enrollmentFamilyId: null,
    enrollmentKidId: null,
  };
}

export function blankCheckout(memberId: string | 'walk-in', itemId: string): CheckoutDraft {
  return {
    memberId,
    category: 'membership',
    itemId,
    cart: [],
    promoCode: null,
    promoError: null,
    redeemRewards: false,
    receiptOn: true,
    splitOn: false,
    splitFirst: null,
    splitSecond: null,
    splitFirstCents: null,
    method: 'link',
    status: 'editing',
    error: null,
    receipt: null,
    last4: null,
  };
}
