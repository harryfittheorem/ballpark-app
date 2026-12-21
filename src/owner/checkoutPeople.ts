/**
 * The athlete box is "Name · age". The age after the separator is the only
 * age we send. A missing age is not replaced with a guess.
 */
export function athleteNameAndAge(value: string): { name: string; age: number | null } {
  const parts = value.split(/\s*[·|]\s*|\s+-\s+/);
  const name = (parts[0] ?? '').trim();
  const match = parts.slice(1).join(' ').match(/\b(\d{1,3})\b/);
  const age = match ? Number(match[1]) : null;
  return {
    name,
    age: age != null && age >= 1 && age <= 120 ? age : null,
  };
}

export function parentNames(value: string): { first: string; last: string } {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? '', last: parts.slice(1).join(' ') };
}

export const CHECKOUT_AGE_MISSING =
  'Add the athlete’s birthday before texting the checkout link. Nothing was texted and the waiver was not signed.';

export function textCheckoutOutcome(sent: {
  status: number;
  message: string;
  json: { sent?: unknown; message?: unknown } | null;
}): { ok: true; linkSent: true; message: string } | { ok: false; error: string } {
  if (sent.json?.sent === true) {
    const message = typeof sent.json.message === 'string' && sent.json.message.trim()
      ? sent.json.message
      : 'Checkout and waiver link texted. They sign and pay on that page. The waiver is not signed yet and the membership is not active.';
    return { ok: true, linkSent: true, message };
  }
  return { ok: false, error: sent.status === 0 ? 'The checkout link was not texted. Nothing was enrolled.' : sent.message };
}
