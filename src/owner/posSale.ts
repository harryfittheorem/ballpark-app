import { customerChosen, moneyExact, quoteCheckout } from './money';
import type { CartLine, CatalogItem, MemberProfile, MoneyDesk, PayMethod } from './types';

/** The rules both point-of-sale screens follow for cart, customer and payment. */

export const POS_NO_CUSTOMER = 'Select a customer before selling. Nothing was charged.';
export const POS_EMPTY_CART = 'Add a product before selling. Nothing was charged.';
export const POS_PACK_NEEDS_ATHLETE = 'Session packs need a family and athlete. Choose who the sessions are for. Nothing was charged.';
export const CARD_MINIMUM_CENTS = 50;

export function unsellableReason(item: CatalogItem): string | null {
  if (item.isPack && !item.packSessions) {
    return `"${item.name}" cannot be sold yet. Set its session type and number of sessions in the web portal, or change it to Drop-In there if it adds no credits.`;
  }
  if (item.stock != null && item.stock <= 0) return `"${item.name}" is out of stock.`;
  return null;
}

function stockMessage(item: CatalogItem): string {
  return item.stock! <= 0 ? `"${item.name}" is out of stock.` : `Only ${item.stock} of "${item.name}" in stock.`;
}

/** Sets one line's quantity. Refused changes leave the cart as it was. */
export function setCartQty(
  catalog: CatalogItem[],
  cart: CartLine[],
  id: string,
  qty: number,
): { cart: CartLine[]; error: string | null } {
  if (qty <= 0) return { cart: cart.filter((line) => line.id !== id), error: null };
  const item = catalog.find((row) => row.id === id);
  if (!item || item.category === 'membership') return { cart, error: null };
  const current = cart.find((line) => line.id === id)?.qty ?? 0;
  if (qty > current) {
    const reason = unsellableReason(item);
    if (reason) return { cart, error: reason };
    if (item.stock != null && qty > item.stock) return { cart, error: stockMessage(item) };
    if (qty > 100) return { cart, error: 'A sale line is limited to 100.' };
  }
  return {
    cart: current ? cart.map((line) => (line.id === id ? { id, qty } : line)) : [...cart, { id, qty }],
    error: null,
  };
}

export function addToCart(catalog: CatalogItem[], cart: CartLine[], id: string) {
  return setCartQty(catalog, cart, id, (cart.find((line) => line.id === id)?.qty ?? 0) + 1);
}

/** What changed under the cart since it was built, if anything. */
export function cartProblem(catalog: CatalogItem[], cart: CartLine[]): string | null {
  for (const line of cart) {
    const item = catalog.find((row) => row.id === line.id);
    if (!item) return 'An item in this sale is no longer sold. Remove it and try again.';
    if (item.category === 'membership') return 'Memberships are enrolled, not sold here. Nothing was charged.';
    const reason = unsellableReason(item);
    if (reason) return reason;
    if (item.stock != null && line.qty > item.stock) return stockMessage(item);
  }
  return null;
}

export function packInCart(catalog: CatalogItem[], cart: CartLine[]): boolean {
  return cart.some((line) => catalog.find((row) => row.id === line.id)?.isPack);
}

/** Every athlete in the chosen athlete's family, so staff can switch who gets the sessions. */
export function familyAthletes(members: MemberProfile[], member: MemberProfile | null): MemberProfile[] {
  if (!member?.familyId) return [];
  return members.filter((row) => row.familyId === member.familyId);
}

export function saleMember(members: MemberProfile[], memberId: string): MemberProfile | null {
  return memberId === 'walk-in' ? null : members.find((row) => row.id === memberId) ?? null;
}

/** Why this payment cannot start, or null. A missing customer is always reported first. */
export function checkSale(desk: MoneyDesk, member: MemberProfile | null, method: PayMethod): string | null {
  const { checkout } = desk;
  if (!customerChosen(checkout.memberId) || (checkout.memberId !== 'walk-in' && !member)) return POS_NO_CUSTOMER;
  if (!checkout.cart.length) return POS_EMPTY_CART;
  const changed = cartProblem(desk.catalog, checkout.cart);
  if (changed) return changed;
  if (packInCart(desk.catalog, checkout.cart) && !member?.familyId) return POS_PACK_NEEDS_ATHLETE;

  const total = quoteCheckout(desk, 0).totalCents;
  const methods = checkout.splitOn ? [checkout.splitFirst, checkout.splitSecond] : [method];
  if (methods.includes('saved-card') && !member?.cardLabel) {
    return 'No saved card. Enter the card, send a link, or take cash. Nothing was charged.';
  }
  if (checkout.splitOn) {
    const [first, second] = methods;
    if (!first || !second) return 'Pick two ways to pay.';
    if (first === second) return 'Use two different ways to pay.';
    if (first === 'card' || second === 'card') return 'Enter the card on its own, or send a card link for that half.';
    const amount = checkout.splitFirstCents ?? 0;
    if (!Number.isInteger(amount) || amount <= 0 || amount >= total) return 'Enter a first amount that is less than the total.';
    if ((first !== 'cash' && amount < CARD_MINIMUM_CENTS) || (second !== 'cash' && total - amount < CARD_MINIMUM_CENTS)) {
      return `A card part must be at least ${moneyExact(CARD_MINIMUM_CENTS)}. Nothing was charged.`;
    }
    return null;
  }
  if (method !== 'cash' && total < CARD_MINIMUM_CENTS) {
    return total === 0
      ? 'The total is $0.00. Use Take cash to record it without a charge.'
      : `A card sale must be at least ${moneyExact(CARD_MINIMUM_CENTS)}. Nothing was charged.`;
  }
  return null;
}
