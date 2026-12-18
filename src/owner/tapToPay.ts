/**
 * Tap to Pay on iPhone needs a native Terminal SDK, an EAS iOS or Android
 * binary, Apple's Tap to Pay entitlement, and a connected reader. None of
 * that is in this build, so a tap must never be reported as paid.
 * Those limits stay in this comment. The desk only sees TAP_TO_PAY_SHEET_BODY.
 */
export interface TapToPayStatus {
  available: boolean;
}

/** Plain copy for the person at the desk. Do not put build or package notes here. */
export const TAP_TO_PAY_SHEET_BODY =
  "Tap to Pay isn't available on this device. Nothing was charged. You can charge the saved card, take cash, or use Enter Card / Link.";

export function tapToPayStatus(): TapToPayStatus {
  return { available: false };
}
