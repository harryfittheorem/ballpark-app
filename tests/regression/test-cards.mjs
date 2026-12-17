/**
 * Official Stripe test card numbers.
 * Source: https://docs.stripe.com/testing
 *
 * Regression tests may type or submit only these numbers. A card that is not
 * on this list fails the run before it is entered. Do not add real PANs.
 */
export const STRIPE_TESTING_DOCS = 'https://docs.stripe.com/testing';

export const STRIPE_TEST_CARDS = Object.freeze({
  success: '4242424242424242',
  generic_decline: '4000000000000002',
  insufficient_funds: '4000000000009995',
  decline_after_attach: '4000000000000341',
  authentication_required: '4000002500003155',
  dispute_fraudulent: '4000000000000259',
  refund_asynchronous_success: '4000000000007726',
  refund_asynchronous_failure: '4000000000005126',
});

const ALLOWED = new Set(Object.values(STRIPE_TEST_CARDS));

export function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function formatTestCard(pan) {
  const digits = digitsOnly(pan);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function isAllowlistedTestCard(pan) {
  return ALLOWED.has(digitsOnly(pan));
}

export function assertAllowlistedTestCard(pan) {
  const digits = digitsOnly(pan);
  if (!ALLOWED.has(digits)) {
    const error = new Error(
      `REFUSING card: it is not on the Stripe test-card allowlist (${STRIPE_TESTING_DOCS}). The number was not typed or submitted.`,
    );
    error.code = 'UNALLOWLISTED_TEST_CARD';
    throw error;
  }
  return digits;
}

export function testCard(name) {
  const pan = STRIPE_TEST_CARDS[name];
  if (!pan) {
    throw new Error(`Unknown Stripe test card "${name}". Use one of: ${Object.keys(STRIPE_TEST_CARDS).join(', ')}.`);
  }
  assertAllowlistedTestCard(pan);
  return formatTestCard(pan);
}

/**
 * Fills a Stripe card field only after the allowlist check.
 * Call this instead of locator.fill with a raw card number.
 */
export async function fillTestCard(locator, nameOrPan) {
  const pan = STRIPE_TEST_CARDS[nameOrPan] ?? nameOrPan;
  assertAllowlistedTestCard(pan);
  const formatted = formatTestCard(pan);
  await locator.fill(formatted);
  return formatted;
}

const CARD_PATTERN = /(?:\d[ -]?){15}\d/g;

export function findCardNumbers(text) {
  const found = [];
  const withoutIds = String(text ?? '').replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    ' ',
  );
  for (const match of withoutIds.matchAll(CARD_PATTERN)) {
    const digits = digitsOnly(match[0]);
    if (digits.length === 16) found.push(digits);
  }
  return found;
}

export function unallowlistedCardNumbers(text) {
  return [...new Set(findCardNumbers(text).filter((pan) => !ALLOWED.has(pan)))];
}

export function namedCards(scenario) {
  const raw = [scenario?.test_card, scenario?.test_cards].filter(Boolean).join(' ');
  return findCardNumbers(raw.replace(/[^\d ]/g, ' '));
}
