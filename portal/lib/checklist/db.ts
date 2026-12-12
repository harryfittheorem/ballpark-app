/** Structural view of the Supabase client used by the checklist generator. */
export interface ChecklistResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface ChecklistQuery extends PromiseLike<ChecklistResult<Record<string, unknown>[]>> {
  select(columns: string): ChecklistQuery;
  insert(values: unknown): ChecklistQuery;
  update(values: unknown): ChecklistQuery;
  upsert(values: unknown, options?: { onConflict?: string }): ChecklistQuery;
  delete(): ChecklistQuery;
  eq(column: string, value: unknown): ChecklistQuery;
  or(filters: string): ChecklistQuery;
  not(column: string, operator: string, value: unknown): ChecklistQuery;
  in(column: string, values: readonly unknown[]): ChecklistQuery;
  gte(column: string, value: unknown): ChecklistQuery;
  gt(column: string, value: unknown): ChecklistQuery;
  lt(column: string, value: unknown): ChecklistQuery;
  is(column: string, value: null): ChecklistQuery;
  order(column: string, options?: { ascending?: boolean }): ChecklistQuery;
  limit(count: number): ChecklistQuery;
  maybeSingle(): Promise<ChecklistResult<Record<string, unknown>>>;
}

export interface ChecklistDb {
  from(table: string): ChecklistQuery;
}

export class ChecklistDataError extends Error {}

export function rowsOf(result: ChecklistResult<Record<string, unknown>[]>, label: string): Record<string, unknown>[] {
  if (result.error) throw new ChecklistDataError(`${label}: ${result.error.message}`);
  return result.data ?? [];
}

export function oneRow(result: ChecklistResult<Record<string, unknown>>, label: string): Record<string, unknown> | null {
  if (result.error) throw new ChecklistDataError(`${label}: ${result.error.message}`);
  return result.data;
}

export function relation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

export function playerName(first: unknown, last: unknown): string {
  return [text(first), text(last)].filter(Boolean).join(' ').trim() || 'Member';
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}
