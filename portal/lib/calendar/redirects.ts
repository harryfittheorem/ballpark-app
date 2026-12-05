export type CalendarRole = 'owner' | 'admin';

function searchFrom(input: string | URLSearchParams | Record<string, string | string[] | undefined>): URLSearchParams {
  if (typeof input === 'string') return new URLSearchParams(input.replace(/^\?/, ''));
  if (input instanceof URLSearchParams) return new URLSearchParams(input);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'string') params.set(key, value);
    else if (Array.isArray(value) && typeof value[0] === 'string') params.set(key, value[0]);
  }
  return params;
}

function destination(base: string, params: URLSearchParams, defaults: Record<string, string>): string {
  for (const [key, value] of Object.entries(defaults)) {
    if (!params.has(key)) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

/**
 * Permanent redirect target while the calendar hub is on.
 * Returns null when the path should keep rendering (camps, coach pages, unrelated CRM views).
 * Existing query keys are kept. Defaults fill only keys the request did not already set.
 */
export function legacyCalendarTarget(
  pathname: string,
  search: string | URLSearchParams | Record<string, string | string[] | undefined>,
  role: CalendarRole,
): string | null {
  const base = role === 'admin' ? '/admin/calendar' : '/owner/calendar';
  const params = searchFrom(search);
  if (pathname === '/owner/schedule' && role === 'owner') return destination('/owner/calendar', params, { view: 'calendar' });
  if (pathname === '/admin/schedule' && role === 'admin') return destination('/admin/calendar', params, { view: 'calendar' });
  if (pathname === '/owner/appointments' && role === 'owner') return destination('/owner/calendar', params, { view: 'upcoming', type: 'lead' });
  if (pathname === '/owner/evaluations' && role === 'owner') return destination('/owner/calendar', params, { view: 'upcoming', list: 'evals-due' });
  if (pathname === '/admin/check-in') return destination(base, params, { view: 'upcoming', list: 'today' });
  if ((pathname === '/owner/crm' && role === 'owner') || (pathname === '/admin/crm' && role === 'admin')) {
    if (params.get('view') !== 'calendars') return null;
    params.delete('view');
    return destination(base, params, { view: 'calendars' });
  }
  return null;
}
