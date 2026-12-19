const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True only for a real UUID. Null, "null", and empty strings are rejected. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function uuidOrNull(value: unknown): string | null {
  return isUuid(value) ? value.trim() : null;
}

export function uuidList(values: unknown[]): string[] {
  return Array.from(new Set(values.map(uuidOrNull).filter((value): value is string => value != null)));
}
