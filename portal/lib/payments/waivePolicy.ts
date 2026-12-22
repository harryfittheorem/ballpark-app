/**
 * No waiver policy is approved yet, so the waive handler refuses every request.
 * Shared so nobody is asked to confirm something that cannot run.
 */
export const WAIVE_REFUSAL: string | null = 'Waiving a failed attempt does not stop Stripe collection. Invoice void, write-off, credit and refund have different financial effects. No waiver policy is approved; finance review is required. Nothing was changed or cancelled.';
