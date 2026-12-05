# Capability-parity matrix

Status key:
- **Exposed**: an MCP tool exists and runs the existing service.
- **Exposed (verified)**: also exercised end to end against the development project on 2026-12-04.
- **Wrapper missing**: the service exists, but no MCP tool exists yet.
- **Service adaptation**: the existing service is parent-only or browser-only and needs a staff-safe variant.
- **Provider gap**: depends on provider setup or permission that is not available.
- **Product gap**: Clubhouse has no such feature today.

No row is excluded because of risk. Authorization for every exposed row is the same: the delegating person's current role, tenant and location, checked by the existing handler/RLS/RPC on every call, plus any owner-chosen narrowing. Writes record a durable operation in `agent_operations`, which holds the status, idempotency key, redacted request, result, authorization basis and agent-reported approval.

## Scheduling

| Owner operation | Underlying service | MCP tool | Group | Async outcome | Status / tests |
| --- | --- | --- | --- | --- | --- |
| Booking options, locations, cages | assistant read | `get_booking_options` | read | sync | Exposed (verified) |
| Schedule / today | assistant reads | `get_schedule`, `get_today`, `get_my_sessions` | read | sync | Exposed (verified: today) |
| Book lesson / rental / weekly series / walk-in | `/api/owner/bookings/create`, `/series` (booking RPC, `request_id` = operation id) | `create_booking` | scheduling | succeeded / failed with business reason | Exposed (verified: create; replay → same booking; simulated crash after commit → `needs_reconciliation` → retry returns the same booking, with 1 live booking; cancel) |
| Cancel booking (staff override) | `/api/bookings/cancel` | `cancel_booking` | scheduling | sync | Exposed (verified) |
| Attendance | `/api/bookings/attendance` | `attendance` | scheduling | sync | Exposed |
| Capacity, cages, overrides | `/api/owner/scheduling` | `location_capacity`, `cage`, `capacity_override`, `remove_capacity_override` | scheduling | sync | Exposed |
| Last-slot concurrency | booking RPC row locks | n/a | n/a | n/a | Enforced by the existing RPC; no new agent-specific test |

## Memberships and members

| Owner operation | Underlying service | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Find member / member detail | assistant reads | `find_members`, `get_member_detail` | read | Exposed (verified) |
| Edit membership / member details | `/api/owner/memberships/[id]/update` | `update_member_details` | memberships | Exposed |
| Pause (with existing fee/proration) | `/api/owner/memberships/pause` | `pause_membership` | memberships | Exposed; not run against real billing |
| Resume | `/api/memberships/resume` | `resume_membership` | memberships | Exposed; not run against real billing |
| Activate pending membership | `/api/memberships/activate` | `membership_activate` | payments | Exposed. Succeeded only when billing is active or trialing; otherwise `needs_reconciliation`. Refused for connections with a payment limit (the first charge amount is not knowable in advance) |
| Competition level, cancellation reason, exit interview, engagement follow-up | existing owner routes | `competition_level`, `cancellation_reason`, `exit_interview`, `review_referral_tracking` | memberships | Exposed |
| Cancel subscription | `/api/stripe/subscription/cancel` | none | n/a | Wrapper missing |
| Membership plans / pricing | `/api/owner/membership-plans` | none | n/a | Wrapper missing |
| Family records | `/api/owner/families` | none | n/a | Wrapper missing |

## Enrollment and payments

| Owner operation | Underlying service | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Failed payments / balances | assistant read, `getBillingData` | `get_failed_payments`, `report_billing` | read | Exposed |
| Retry failed payment on saved card | `/api/owner/memberships/[id]/retry-payment` (Connect account) | `payment_retry` | payments | Exposed. An owner limit is checked against Stripe's invoice amount before finalizing or charging, and fails closed. Succeeded only when the invoice is paid. Not run (no real money) |
| Waive failed payment | `/api/owner/payments/waive` | `payment_waive` | payments | Exposed |
| Change billing date | `/api/owner/memberships/[id]/billing-date` | `payment_change_billing_date` | payments | Exposed |
| Reset failure count | `.../reset-failure-count` | `payment_reset_failures` | payments | Exposed |
| Sell / assign session pack | `/api/owner/packs/assign` (records the sale; does not charge a card) | `pack_assign` | memberships | Exposed |
| Staff enrollment of a new family | `/api/owner/enroll` + `setup-intent` + `attach-payment` (identity reservation, recovery) | none | n/a | Service adaptation: card entry needs the customer. A hosted, customer-bound payment invitation is not built |
| Hosted payment request / saved-card collection link | none | none | n/a | Product gap |
| Refund | none in portal | none | n/a | Product gap (no owner refund service exists) |
| Discretionary one-off charge | none | none | n/a | Product gap |
| Promo codes | `/api/admin/promo-codes` | none | n/a | Wrapper missing |
| Card-present POS (Terminal, cash drawer, printer, stock, cash reconciliation, accounting sync) | none | none | n/a | Product gap |
| Renewals | Stripe subscriptions plus webhook | n/a | n/a | Remains deterministic billing, not an agent decision |

## Communications and CRM

| Owner operation | Underlying service | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Email a parent / re-engagement / renewal reminder | existing owner routes (branded sender) | `member_email`, `reengagement_email`, `renewal_reminder` | messaging | Exposed; not sent to live families |
| CRM conversations, pipeline, workflows, runs | `/api/crm`, `/api/crm/suite` | `crm_overview` | read | Exposed (verified) |
| Text a CRM contact | `/api/crm` `send` / `send_later` (consent, STOP, window, policy, rate and sender checks at dispatch) | `crm_send_text` | messaging | Exposed; not sent (no approved test recipient) |
| Create opportunity (duplicate detection) | suite `intake` | `crm_create_opportunity` | crm | Exposed |
| Move pipeline stage | suite `move_stage` (revision checked) | `crm_move_stage` | crm | Exposed |
| Create/edit workflow draft | suite `workflow_save` | `crm_workflow_save` | crm | Exposed (verified, replay deduplicated) |
| Validate / simulate | suite `workflow_simulate` | `crm_workflow_validate` | crm | Exposed |
| Publish / pause / retire | suite `workflow_publish`, `workflow_pause` | `crm_workflow_publish`, `crm_workflow_pause` | crm | Exposed (verified) |
| Enroll / remove contact | suite `workflow_enroll`, `run_cancel` | `crm_workflow_enroll`, `crm_workflow_remove` | crm | Exposed |
| Bulk enrollment | none (suite enrolls one thread at a time) | none | n/a | Product gap; the agent loops, with one operation per contact |
| Contacts search/create/update, tags, custom fields, Smart Lists, notes, tasks, ownership | `/api/crm/contacts` | none | n/a | Wrapper missing |
| Conversation history / replies | `/api/crm/messages` | `crm_overview` (statuses only; bodies withheld) | read | Partially exposed |
| Lead forms / mapping inspection, connections health | `/api/crm/connections`, `/api/crm/provider` | none | n/a | Wrapper missing |
| Assessment calendars, availability, booking links, rescheduling | `/api/crm/calendars`, `/api/crm/lead-booking` | none | n/a | Wrapper missing |
| Merge / archive / delete contacts | none | none | n/a | Product gap |

## Reporting and marketing

| Report | Underlying service | MCP tool | Notes |
| --- | --- | --- | --- |
| Revenue (period, range) | assistant reads | `get_revenue`, `get_revenue_between` | Exposed (verified) |
| Revenue transactions | `getRevenueTransactions` | `report_revenue_transactions` | Paginated by date range |
| Billing / balances | `getBillingData` | `report_billing` | |
| Retention, churn, pauses, LTV | `getCancelledMemberships`, `getPauseAnalytics`, `getLTVData` | `report_retention`, `get_retention_followup` | |
| Packs (expiring / low balance) | owner queries | `report_packs`, `get_pack_followup` | |
| Coach hours | `getCoachHours` | `report_coach_hours` | Exposed (verified) |
| Lead conversion / CRM cohorts | suite reports | `report_crm_cohorts` | |
| Meta ads: spend, impressions, clicks, leads, CPL/CTR/CPC, campaigns | `/api/owner/marketing/meta` | `report_meta_ads` | Exposed (verified live). Returns currency, time zone, attribution, freshness and incomplete days. ROAS/CAC are never inferred |
| Network / locations | assistant reads | `get_network_overview`, `get_network_locations` | HQ role only |
| Emailed revenue report | `/api/owner/send-revenue-report` | none | Not exposed: the handler trusts totals sent by the client. It needs a server-computed variant first |
| Scheduled delivery, new report definitions, CSV export | none | none | Product gap |
| MRR | `/api/stripe/mrr` | none | Wrapper missing |

## Administration

| Owner operation | Underlying service | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Settings, scheduling setup | assistant reads | `get_settings`, `get_scheduling_setup` | read | Exposed |
| Invite staff / change access | existing settings routes | `invite_staff`, `staff_access` | admin | Exposed |
| Email alerts, location details | existing settings routes | `email_alerts`, `update_location` | admin | Exposed |
| Waiver / signature status | `/api/admin/waivers/[familyId]/pdf` | none | n/a | Wrapper missing |
| Rewards / redemptions | client-side Supabase only | none | n/a | Service adaptation (no server route) |
| Training Playbook | `/api/training/*` | none | n/a | Wrapper missing |
| Coaching notes | author-only policy | none | n/a | Deliberately not exposed to other roles; delegation never widens record privacy |
| Stripe Connect reconnect / provider consent | `/api/stripe/connect/*`, `/api/crm/gmail` | none | n/a | Provider gap: needs the provider's own browser consent |

## Agent control (new)

`connection_info`, `connection_revoke`, `emergency_stop`, `operation_status`, `operation_list` (cursor pagination), `operation_cancel` and `operation_reconcile` are all verified, except reconcile, which has unit coverage of its status rules only.
