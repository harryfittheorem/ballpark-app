/**
 * People search rule. Keep the function below identical in
 * src/owner/peopleMatch.ts and portal/lib/owner/peopleMatch.ts
 * (tests/owner-people-search.test.cjs runs the same cases against both).
 *
 * - Names (athlete or parent, each on its own): case-insensitive substring.
 * - Phone: only when the whole query looks like a phone number with 3+ digits.
 * - Email: only when the query contains "@".
 */
export function matchesPerson(
  person: { names: string[]; phone?: string | null; email?: string | null },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (person.names.some((name) => name.toLowerCase().includes(needle))) return true;
  if (needle.includes('@')) return (person.email ?? '').toLowerCase().includes(needle);
  const digits = needle.replace(/\D/g, '');
  if (digits.length < 3 || !/^[\d\s()+.-]+$/.test(needle)) return false;
  return (person.phone ?? '').replace(/\D/g, '').includes(digits);
}
