export const MEMBER_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DUPLICATE_EMAIL_EDIT_ERROR =
  'This email is already linked to another member. Please use a different email.';

export const INVALID_EMAIL_ERROR = 'Please enter a valid email address.';

export function normalizeMemberEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateMemberEmailFormat(
  raw: unknown,
): { ok: true; email: string; normalized: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > 254 || !MEMBER_EMAIL_RE.test(trimmed)) {
    return { ok: false, error: INVALID_EMAIL_ERROR };
  }
  return { ok: true, email: trimmed, normalized: trimmed.toLowerCase() };
}
