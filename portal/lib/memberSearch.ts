/** Text match for the member directory. Last name and email are included on purpose. */

export function memberSearchMatches(input: {
  name: string;
  parent: string;
  parentLastName?: string | null;
  parentEmail?: string | null;
  parentPhone?: string | null;
}, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const parentLast = (input.parentLastName ?? input.parent.split(/\s+/).slice(1).join(' ')).toLowerCase();
  const kidLast = input.name.split(/\s+/).slice(1).join(' ').toLowerCase();
  const email = (input.parentEmail ?? '').trim().toLowerCase();
  const hay = `${input.name} ${input.parent} ${parentLast} ${kidLast} ${email} ${input.parentPhone ?? ''}`.toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const phoneDigits = (input.parentPhone ?? '').replace(/\D/g, '');
  const matchesText = hay.includes(q) || (email.length > 0 && email.includes(q));
  const matchesDigits = qDigits.length >= 3 && phoneDigits.includes(qDigits);
  return matchesText || matchesDigits;
}
