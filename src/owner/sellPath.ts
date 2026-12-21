/** Sell on a profile opens the existing Take Payment flow for that person. */
export function sellNavigation(memberId: string): { screen: 'TakePayment'; params: { memberId: string } } {
  return { screen: 'TakePayment', params: { memberId } };
}

export const SELL_PLACEHOLDER = 'Charging a card on this phone arrives with Take Payment. Nothing was charged.';
