export const SIGNUP_PRIMARY_PAY_LABEL = 'Enter card on this phone';
export const SIGNUP_TEXT_LINK_LABEL = 'Text payment + waiver link';
export const SIGNUP_CASH_LABEL = 'Cash';
export const SIGNUP_LATER_LABEL = 'Charge Later';
export const SIGNUP_SPLIT_LABEL = 'Split Pay';

/** Visible payment actions on New Member, in the order they appear. */
export const SIGNUP_PAY_ORDER = [
  SIGNUP_PRIMARY_PAY_LABEL,
  SIGNUP_TEXT_LINK_LABEL,
  SIGNUP_SPLIT_LABEL,
  SIGNUP_LATER_LABEL,
  SIGNUP_CASH_LABEL,
] as const;

export const PAYMENT_SHEET_WEB_UNAVAILABLE =
  'Card entry needs the iPhone or Android app. Nothing was charged.';

export const PAYMENT_SHEET_PREVIEW_RECEIPT =
  'Preview card saved on this phone. Nothing was charged.';
