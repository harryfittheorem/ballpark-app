import { execution } from './requestScope';
import { NextRequest } from 'next/server';
import type { CapabilityGroup } from './scopes';
import { AGENT_CEILING_HEADER } from './ceiling';

export { AGENT_CEILING_HEADER, ceilingDenial } from './ceiling';

/**
 * In-process dispatch to the portal's EXISTING route handlers. The agent
 * never chooses an endpoint: only the fixed routes below can be reached, and
 * each handler runs its own sign-in, role, tenant, location, consent and
 * business checks against the delegating person's session.
 */

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

type Handler = (request: NextRequest, context: { params: Promise<Record<string, unknown>> }) => Promise<Response>;
type Module = Record<string, unknown>;

export interface RouteSpec {
  method: HttpMethod;
  pattern: RegExp;
  /** Capability group for optional owner-chosen narrowing. */
  group: CapabilityGroup;
  /** Repeating the same request cannot double its effect (set-style write or server dedupe). */
  replaySafe: boolean;
  load: () => Promise<Module>;
  /** Catch-all routes take their params as a segment list. */
  segments?: boolean;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export const ROUTES: RouteSpec[] = [
  // Scheduling
  { method: 'POST', pattern: /^\/api\/bookings\/cancel$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/bookings/cancel/route') },
  { method: 'POST', pattern: /^\/api\/bookings\/attendance$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/bookings/attendance/route') },
  // request_id = operation id, so the booking RPC itself deduplicates retries.
  { method: 'POST', pattern: /^\/api\/owner\/bookings\/create$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/owner/bookings/create/route') },
  { method: 'POST', pattern: /^\/api\/owner\/bookings\/series$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/owner/bookings/series/route') },
  { method: 'POST', pattern: /^\/api\/owner\/scheduling$/, group: 'scheduling', replaySafe: false, load: () => import('@/app/api/owner/scheduling/route') },
  // Memberships and member records
  { method: 'POST', pattern: /^\/api\/owner\/memberships\/pause$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/memberships/pause/route') },
  { method: 'POST', pattern: /^\/api\/memberships\/resume$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/memberships/resume/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/update$`), group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/memberships/[id]/update/route') },
  { method: 'POST', pattern: /^\/api\/owner\/members\/competition-level$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/members/competition-level/route') },
  { method: 'POST', pattern: /^\/api\/owner\/members\/exit-interview$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/members/exit-interview/route') },
  { method: 'POST', pattern: /^\/api\/owner\/cancellation-reason$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/cancellation-reason/route') },
  { method: 'POST', pattern: /^\/api\/owner\/engagement-tracking$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/engagement-tracking/route') },
  { method: 'POST', pattern: /^\/api\/owner\/packs\/assign$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/packs/assign/route') },
  // Payments
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/retry-payment$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/memberships/[id]/retry-payment/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/billing-date$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/memberships/[id]/billing-date/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/reset-failure-count$`), group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/memberships/[id]/reset-failure-count/route') },
  { method: 'POST', pattern: /^\/api\/memberships\/activate$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/memberships/activate/route') },
  { method: 'POST', pattern: /^\/api\/owner\/payments\/waive$/, group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/payments/waive/route') },
  // Messaging
  { method: 'POST', pattern: /^\/api\/owner\/members\/message$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/members/message/route') },
  { method: 'POST', pattern: /^\/api\/owner\/send-reengagement$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/send-reengagement/route') },
  { method: 'POST', pattern: /^\/api\/owner\/send-renewal-reminder$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/send-renewal-reminder/route') },
  // Administration
  { method: 'POST', pattern: /^\/api\/owner\/settings\/invite-staff$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/owner/settings/invite-staff/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/staff-access$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/staff-access/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/notifications$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/notifications/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/location$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/location/route') },
  // CRM (command keys = operation id, so the CRM RPCs deduplicate retries)
  { method: 'POST', pattern: /^\/api\/crm$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/route') },
  { method: 'GET', pattern: /^\/api\/crm$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/route') },
  { method: 'POST', pattern: /^\/api\/crm\/suite$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/suite/route') },
  { method: 'GET', pattern: /^\/api\/crm\/suite$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/suite/route') },
  // Reporting
  { method: 'GET', pattern: /^\/api\/owner\/marketing\/meta$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/marketing/meta/route') },
  // ── Payments and POS (money-moving routes: never replayed automatically; operation id = idempotency key; owner limit checked in the handler)
  { method: 'GET', pattern: /^\/api\/owner\/pos\/context$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/pos/context/route') },
  { method: 'POST', pattern: /^\/api\/owner\/pos\/validate-promo$/, group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/pos/validate-promo/route') },
  { method: 'POST', pattern: /^\/api\/owner\/pos\/create-intent$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/pos/create-intent/route') },
  // Finalizes an order only after Stripe reports it paid; recording is idempotent.
  { method: 'POST', pattern: /^\/api\/owner\/pos\/confirm$/, group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/pos/confirm/route') },
  { method: 'POST', pattern: /^\/api\/owner\/transactions\/refund$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/transactions/refund/route') },
  { method: 'POST', pattern: /^\/api\/owner\/transactions\/resend-receipt$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/transactions/resend-receipt/route') },
  { method: 'GET', pattern: /^\/api\/owner\/payments\/safety$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/payments/safety/route') },
  { method: 'POST', pattern: /^\/api\/owner\/payments\/safety$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/payments/safety/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/price$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/memberships/[id]/price/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/owner/scheduled-charges/(?<id>${UUID})$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/scheduled-charges/[id]/route') },
  { method: 'POST', pattern: /^\/api\/stripe\/subscription\/cancel$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/stripe/subscription/cancel/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/packs/(?<id>${UUID})$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/packs/[id]/route') },
  { method: 'POST', pattern: /^\/api\/admin\/promo-codes\/validate$/, group: 'payments', replaySafe: true, load: () => import('@/app/api/admin/promo-codes/validate/route') },
  { method: 'GET', pattern: /^\/api\/stripe\/mrr$/, group: 'read', replaySafe: true, load: () => import('@/app/api/stripe/mrr/route') },
  // ── Enrollment (card entry always happens on the family's own hosted link)
  { method: 'POST', pattern: /^\/api\/owner\/enroll$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/enroll/route') },
  { method: 'POST', pattern: /^\/api\/owner\/enroll\/resend-link$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/enroll/resend-link/route') },
  { method: 'PATCH', pattern: /^\/api\/memberships\/sessions$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/memberships/sessions/route') },
  { method: 'GET', pattern: /^\/api\/owner\/families$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/families/route') },
  { method: 'GET', pattern: /^\/api\/owner\/membership-plans$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/membership-plans/route') },
  // ── Catalogue
  { method: 'GET', pattern: /^\/api\/owner\/products$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/products/route') },
  { method: 'POST', pattern: /^\/api\/owner\/products$/, group: 'catalog', replaySafe: false, load: () => import('@/app/api/owner/products/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/owner/products/(?<id>${UUID})$`), group: 'catalog', replaySafe: true, load: () => import('@/app/api/owner/products/[id]/route') },
  { method: 'GET', pattern: /^\/api\/admin\/promo-codes$/, group: 'read', replaySafe: true, load: () => import('@/app/api/admin/promo-codes/route') },
  { method: 'POST', pattern: /^\/api\/admin\/promo-codes$/, group: 'catalog', replaySafe: false, load: () => import('@/app/api/admin/promo-codes/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/admin/promo-codes/(?<id>${UUID})$`), group: 'catalog', replaySafe: true, load: () => import('@/app/api/admin/promo-codes/[id]/route') },
  { method: 'GET', pattern: /^\/api\/owner\/homework-rules$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/homework-rules/route') },
  { method: 'POST', pattern: /^\/api\/owner\/homework-rules$/, group: 'catalog', replaySafe: false, load: () => import('@/app/api/owner/homework-rules/route') },
  // ── Operations
  { method: 'GET', pattern: /^\/api\/owner\/checklist$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/checklist/route') },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/items$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/owner/checklist/items/route') },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/regenerate$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/checklist/regenerate/route') },
  { method: 'GET', pattern: /^\/api\/owner\/checklist\/rules$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/checklist/rules/route') },
  { method: 'POST', pattern: /^\/api\/owner\/checklist\/rules$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/checklist/rules/route') },
  { method: 'GET', pattern: /^\/api\/owner\/game-stats$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/game-stats/route') },
  { method: 'POST', pattern: /^\/api\/owner\/game-stats$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/game-stats/route') },
  { method: 'POST', pattern: /^\/api\/owner\/coach-messages$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/coach-messages/route') },
  { method: 'POST', pattern: /^\/api\/owner\/coaches$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/owner/coaches/route') },
  { method: 'POST', pattern: /^\/api\/settings\/policy$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/settings/policy/route') },
  { method: 'GET', pattern: /^\/api\/owner\/followup\/bulk-email$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/followup/bulk-email/route') },
  { method: 'POST', pattern: /^\/api\/owner\/followup\/bulk-email$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/followup/bulk-email/route') },
  { method: 'GET', pattern: /^\/api\/training$/, group: 'read', replaySafe: true, segments: true, load: () => import('@/app/api/training/[[...segments]]/route') },
  { method: 'GET', pattern: new RegExp(`^/api/training/(?<resource>[a-z-]+)(?:/(?<id>${UUID}))?$`), group: 'read', replaySafe: true, segments: true, load: () => import('@/app/api/training/[[...segments]]/route') },
  { method: 'POST', pattern: new RegExp(`^/api/training/(?<resource>[a-z-]+)(?:/(?<id>${UUID}))?$`), group: 'admin', replaySafe: false, segments: true, load: () => import('@/app/api/training/[[...segments]]/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/training/(?<resource>[a-z-]+)(?:/(?<id>${UUID}))?$`), group: 'admin', replaySafe: true, segments: true, load: () => import('@/app/api/training/[[...segments]]/route') },
  { method: 'DELETE', pattern: new RegExp(`^/api/training/(?<resource>[a-z-]+)(?:/(?<id>${UUID}))?$`), group: 'admin', replaySafe: false, segments: true, load: () => import('@/app/api/training/[[...segments]]/route') },
  // ── CRM areas (keys = operation id, so CRM RPCs deduplicate retries; STOP/DND and sender rules stay in the handlers)
  { method: 'GET', pattern: /^\/api\/crm\/contacts$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/contacts/route') },
  { method: 'POST', pattern: /^\/api\/crm\/contacts$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/contacts/route') },
  { method: 'GET', pattern: /^\/api\/crm\/custom-data$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/custom-data/route') },
  { method: 'POST', pattern: /^\/api\/crm\/custom-data$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/custom-data/route') },
  { method: 'GET', pattern: /^\/api\/crm\/pipelines$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/pipelines/route') },
  { method: 'POST', pattern: /^\/api\/crm\/pipelines$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/pipelines/route') },
  { method: 'GET', pattern: /^\/api\/crm\/contact-workspace$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/contact-workspace/route') },
  { method: 'POST', pattern: /^\/api\/crm\/contact-workspace$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/contact-workspace/route') },
  { method: 'GET', pattern: /^\/api\/crm\/calendars$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/calendars/route') },
  { method: 'POST', pattern: /^\/api\/crm\/calendars$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/calendars/route') },
  { method: 'GET', pattern: /^\/api\/crm\/forms$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/forms/route') },
  { method: 'POST', pattern: /^\/api\/crm\/forms$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/forms/route') },
  { method: 'GET', pattern: /^\/api\/crm\/messaging$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/messaging/route') },
  { method: 'POST', pattern: /^\/api\/crm\/messaging$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/crm/messaging/route') },
  { method: 'GET', pattern: /^\/api\/crm\/bulk-messaging$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/bulk-messaging/route') },
  { method: 'POST', pattern: /^\/api\/crm\/bulk-messaging$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/crm/bulk-messaging/route') },
  { method: 'GET', pattern: /^\/api\/crm\/reviews$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/reviews/route') },
  { method: 'POST', pattern: /^\/api\/crm\/reviews$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/reviews/route') },
  { method: 'GET', pattern: /^\/api\/crm\/reviews\/requests$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/reviews/requests/route') },
  { method: 'POST', pattern: /^\/api\/crm\/reviews\/requests$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/crm/reviews/requests/route') },
  { method: 'GET', pattern: /^\/api\/crm\/workflow-folders$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/workflow-folders/route') },
  { method: 'POST', pattern: /^\/api\/crm\/workflow-folders$/, group: 'crm', replaySafe: false, load: () => import('@/app/api/crm/workflow-folders/route') },
  { method: 'GET', pattern: /^\/api\/crm\/calendar-connections$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/calendar-connections/route') },
  { method: 'POST', pattern: /^\/api\/crm\/calendar-connections$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/calendar-connections/route') },
  { method: 'GET', pattern: /^\/api\/crm\/connections$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/connections/route') },
  { method: 'POST', pattern: /^\/api\/crm\/connections$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/connections/route') },
  { method: 'GET', pattern: /^\/api\/crm\/lead-booking$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/lead-booking/route') },
  { method: 'POST', pattern: /^\/api\/crm\/lead-booking$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/lead-booking/route') },
  { method: 'GET', pattern: /^\/api\/crm\/messages$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/messages/route') },
  { method: 'GET', pattern: /^\/api\/crm\/gmail$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/gmail/route') },
  { method: 'POST', pattern: /^\/api\/crm\/gmail$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/gmail/route') },
  { method: 'GET', pattern: /^\/api\/crm\/evaluation-service$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/evaluation-service/route') },
  { method: 'POST', pattern: /^\/api\/crm\/evaluation-service$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/evaluation-service/route') },
  { method: 'GET', pattern: /^\/api\/crm\/meta-lead-ads$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/meta-lead-ads/route') },
  { method: 'POST', pattern: /^\/api\/crm\/meta-lead-ads$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/meta-lead-ads/route') },
  { method: 'GET', pattern: /^\/api\/owner\/marketing\/meta\/ads$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/marketing/meta/ads/route') },
  { method: 'GET', pattern: /^\/api\/owner\/marketing\/meta\/audience$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/marketing/meta/audience/route') },
  { method: 'GET', pattern: /^\/api\/owner\/marketing\/meta\/preview$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/marketing/meta/preview/route') },
  { method: 'POST', pattern: /^\/api\/crm\/workflows\/test-email$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/crm/workflows/test-email/route') },
  { method: 'POST', pattern: /^\/api\/crm\/workflows\/test-sms$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/crm/workflows/test-sms/route') },
  // ── Reporting, marketing, HQ and Stripe Connect
  { method: 'POST', pattern: /^\/api\/owner\/send-revenue-report$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/send-revenue-report/route') },
  { method: 'GET', pattern: /^\/api\/marketing\/ad-accounts$/, group: 'read', replaySafe: true, load: () => import('@/app/api/marketing/ad-accounts/route') },
  { method: 'GET', pattern: /^\/api\/marketing\/ad-account-links$/, group: 'read', replaySafe: true, load: () => import('@/app/api/marketing/ad-account-links/route') },
  { method: 'PUT', pattern: /^\/api\/marketing\/ad-account-links$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/marketing/ad-account-links/route') },
  { method: 'DELETE', pattern: /^\/api\/marketing\/ad-account-links$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/marketing/ad-account-links/route') },
  { method: 'POST', pattern: /^\/api\/hq\/invite$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/hq/invite/route') },
  { method: 'POST', pattern: new RegExp(`^/api/hq/invite/(?<id>${UUID})/revoke$`), group: 'admin', replaySafe: true, load: () => import('@/app/api/hq/invite/[id]/revoke/route') },
  { method: 'POST', pattern: /^\/api\/hq\/locations$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/hq/locations/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/hq/locations/(?<id>${UUID})$`), group: 'admin', replaySafe: true, load: () => import('@/app/api/hq/locations/[id]/route') },
  { method: 'GET', pattern: /^\/api\/hq\/settings$/, group: 'read', replaySafe: true, load: () => import('@/app/api/hq/settings/route') },
  { method: 'PATCH', pattern: /^\/api\/hq\/settings$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/hq/settings/route') },
  { method: 'PATCH', pattern: /^\/api\/hq\/team$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/hq/team/route') },
  { method: 'POST', pattern: /^\/api\/stripe\/connect\/start$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/stripe/connect/start/route') },
  { method: 'POST', pattern: /^\/api\/stripe\/connect\/sync-status$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/stripe/connect/sync-status/route') },
  { method: 'POST', pattern: /^\/api\/stripe\/connect\/disconnect$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/stripe/connect/disconnect/route') },
];

export function routeFor(method: string, path: string): { spec: RouteSpec; params: Record<string, string> } | null {
  for (const spec of ROUTES) {
    if (spec.method !== method) continue;
    const match = spec.pattern.exec(path);
    if (match) return { spec, params: { ...(match.groups ?? {}) } };
  }
  return null;
}

export interface DispatchResult { status: number; body: unknown }

function isRedirect(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
}

/** Call an allow-listed route handler. Must run inside runDelegated(). */
export async function dispatch(origin: string, method: HttpMethod, pathWithQuery: string, body: unknown, operationId: string, maxAmountCents?: number | null): Promise<DispatchResult> {
  const path = pathWithQuery.split('?')[0];
  const scope=execution.getStore();
  if(scope){
    // Never let a route-specific query string or a generated payload switch sites.
    const url=new URL(pathWithQuery,'https://portal.invalid');
    const bodyFields=body as Record<string,unknown>|null;
    const sites=[...url.searchParams.getAll('location_id'),...url.searchParams.getAll('location'),bodyFields?.location_id,bodyFields?.locationId];
    if(sites.some(id=>id!=null&&(typeof id!=='string'||!scope.ctx.effectiveLocationIds.includes(id))))return {status:403,body:{error:'location_scope_denied',notPerformed:true}};
  }
  const found = routeFor(method, path);
  if (!found) return { status: 403, body: { error: 'That operation is not available to agents.' } };
  const mod = await found.spec.load();
  const handler = mod[method] as Handler | undefined;
  if (typeof handler !== 'function') return { status: 405, body: { error: 'Method not supported' } };
  const url = new URL(`${origin}${pathWithQuery}`);
  // Same-origin handlers compare Origin with the app's public origin. This is
  // an in-process call the server itself makes, never a browser request.
  const { applicationOrigin } = await import('@/lib/crm/connections');
  const appOrigin = applicationOrigin(new Request(url));
  const request = new NextRequest(url, {
    method,
    headers: {
      'content-type': 'application/json', accept: 'application/json', origin: appOrigin, host: new URL(appOrigin).host,
      'idempotency-key': operationId, 'x-clubhouse-agent-operation': operationId,
      ...(typeof maxAmountCents === 'number' ? { [AGENT_CEILING_HEADER]: String(maxAmountCents) } : {}),
    },
    body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body ?? {}),
  });
  try {
    const params: Record<string, unknown> = found.spec.segments
      ? { segments: [found.params.resource, found.params.id].filter((s): s is string => typeof s === 'string' && s.length > 0) }
      : found.params;
    const response = await handler(request, { params: Promise.resolve(params) });
    const text = await response.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { text: text.slice(0, 500) }; }
    return { status: response.status, body: parsed };
  } catch (error) {
    // Owner-only pages redirect non-owners; for an agent that is a permission refusal.
    if (isRedirect(error)) return { status: 403, body: { error: 'Your account’s current role does not allow this operation.' } };
    throw error;
  }
}
