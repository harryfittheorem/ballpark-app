/**
 * Endpoints a confirmed assistant proposal may call from the browser. Shared
 * by the server (proposal building) and the confirmation card; anything else
 * is refused. Each endpoint runs its own sign-in and permission checks.
 */
const ROUTES: { method: 'POST' | 'PATCH'; pattern: RegExp }[] = [
  { method: 'POST', pattern: /^\/api\/crm\/calls\/confirm$/ },
  { method: 'POST', pattern: /^\/api\/bookings\/cancel$/ },
  { method: 'POST', pattern: /^\/api\/bookings\/attendance$/ },
  { method: 'POST', pattern: /^\/api\/owner\/bookings\/(create|series)$/ },
  { method: 'POST', pattern: /^\/api\/owner\/members\/message$/ },
  { method: 'POST', pattern: /^\/api\/owner\/memberships\/pause$/ },
  { method: 'POST', pattern: /^\/api\/memberships\/resume$/ },
  { method: 'PATCH', pattern: /^\/api\/owner\/memberships\/[0-9a-f-]{36}\/update$/ },
  { method: 'POST', pattern: /^\/api\/owner\/members\/(competition-level|exit-interview)$/ },
  { method: 'POST', pattern: /^\/api\/owner\/cancellation-reason$/ },
  { method: 'POST', pattern: /^\/api\/owner\/engagement-tracking$/ },
  { method: 'POST', pattern: /^\/api\/owner\/send-(reengagement|renewal-reminder)$/ },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/(invite-staff|staff-access|notifications|location)$/ },
  { method: 'POST', pattern: /^\/api\/owner\/scheduling$/ },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/rules$/ },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/regenerate$/ },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/items$/ },
];

export function isConfirmable(method: string, endpoint: string): boolean {
  return ROUTES.some(route => route.method === method && route.pattern.test(endpoint));
}
