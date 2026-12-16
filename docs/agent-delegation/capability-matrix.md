# Capability-parity matrix

This matrix lists every owner, admin, HQ and coach operation in the web portal, both API routes and server actions. Each row names the MCP tool that performs it, or gives the reason no tool can.

Status key:
- **Exposed**: an MCP tool runs the existing handler or server action as the delegating person.
- **Exposed (verified)**: also exercised end to end against the development project (2026-12-04).
- **Browser-only**: the step needs the person's own browser, such as a provider's OAuth consent, a file upload or card entry. Where possible, the tool returns a link the agent gives to the person.
- **Not a staff operation**: a parent-app, public, webhook, worker or platform-operator endpoint. It is not something the owner does in the portal.
- **Product gap**: Clubhouse has no such feature today.

No row is excluded because of risk. Every exposed row is authorized the same way: the existing handler, RLS or RPC checks the delegating person's current role, tenant and location on every call, plus any narrowing the owner chose. Writes record a durable operation in `agent_operations` with status, idempotency key, redacted request, result, authorization basis and agent-reported approval.

Server actions are reached through a fixed allow-list (`portal/lib/agent/actionBridge.ts`). The agent cannot choose which code runs. Action results (`{ok}`, `{error}`, void, or a redirect carrying `?error=`/`?ok=`) are mapped to domain outcomes. A redirect to sign-in or logout is a permission refusal.

**Money rules.** Every money-moving tool:
- is in the `payments` group;
- is marked unsafe to replay, so the agent never retries it automatically;
- uses the operation id as its idempotency key;
- passes the owner's optional per-payment limit to the billing handler. The handler checks the limit against the real amount and fails closed.

## Payments and POS

| Operation | Handler | MCP tool | Group | Outcome rules |
| --- | --- | --- | --- | --- |
| POS setup: products, packs, families with a saved card, tax, Stripe readiness | `GET /api/owner/pos/context` | `pos_context` | read | |
| Validate POS promo code | `POST /api/owner/pos/validate-promo` | `pos_validate_promo` | read | Nothing is charged |
| Validate membership promo code | `POST /api/admin/promo-codes/validate` | `promo_code_validate` | read | Nothing is charged |
| Ring up a sale on the family's saved card | `POST /api/owner/pos/create-intent` (`payment_method: saved_card`, `idempotency_key` = operation id) | `pos_checkout_saved_card` | payments | Succeeds only when Stripe reports `succeeded`. Otherwise `needs_reconciliation`. The handler checks the limit against the server-computed cart total. Client secrets are never returned. "No saved card" means use `enrollment_send_link` |
| Confirm or record a POS sale | `POST /api/owner/pos/confirm` | `pos_confirm_sale` | payments | Safe to repeat. Fails unless the charge is confirmed |
| POS sale on a new card | `create-intent` with `new_card` | none | | Browser-only: card numbers are never handled by the agent. Use the hosted link (`enrollment_send_link`) |
| Full refund | `POST /api/owner/transactions/refund` | `transaction_refund` | payments | Pending refunds are `queued`. Unknown results are `needs_reconciliation` |
| Partial refund | `POST /api/owner/payments/safety` (refund, `requestId` = operation id) | `payment_refund_partial` | payments | Owner only, as in the portal. The limit applies to the refund amount |
| Resend receipt | `POST /api/owner/transactions/resend-receipt` | `transaction_resend_receipt` | payments | |
| Payment-safety status | `GET /api/owner/payments/safety` | `payment_safety_status` | read | |
| Change membership price | `POST /api/owner/memberships/[id]/price` | `membership_change_price` | payments | The limit applies to the new recurring amount |
| Change billing date | `POST /api/owner/memberships/[id]/billing-date` | `payment_change_billing_date` | payments | |
| Reschedule or cancel a scheduled balance charge | `PATCH /api/owner/scheduled-charges/[id]` | `scheduled_charge_update` | payments | The limit applies when rescheduling |
| Retry failed payment | `POST /api/owner/memberships/[id]/retry-payment` | `payment_retry` | payments | Succeeds only when the invoice is `paid`. The limit is checked against the invoice amount |
| Waive failed payment | `POST /api/owner/payments/waive` | `payment_waive` | payments | |
| Reset failure count | `POST /api/owner/memberships/[id]/reset-failure-count` | `payment_reset_failures` | payments | |
| Cancel subscription (period end, date or immediate) | `POST /api/stripe/subscription/cancel` | `membership_cancel` | payments | The location's notice policy applies |
| Pause / resume membership | `POST /api/owner/memberships/pause`, `/api/memberships/resume` | `pause_membership`, `resume_membership` | memberships | `/api/memberships/pause` is the same operation and is not exposed twice |
| Activate pending membership (start the subscription) | `POST /api/memberships/activate` | `membership_activate` | payments | Succeeds only when billing is active or trialing. Refused when a limit is set, because the first charge is not known in advance |
| Create subscription directly | `POST /api/stripe/subscription/create` | none | | Same effect as `membership_activate`, which adds the limit and outcome checks. Not exposed twice |
| Pack: log session, extend, add sessions, refund | `POST /api/owner/packs/[id]` | `pack_update` | payments | Pack refunds use the limit and are unsafe to replay |
| Sell or assign a pack (record only) | `POST /api/owner/packs/assign` | `pack_assign` | memberships | |
| MRR | `GET /api/stripe/mrr` | `report_mrr` | read | |
| Card-present terminal, cash drawer, accounting sync, discretionary one-off charge without a product line | none | none | | Product gap. A custom POS line on a saved card covers one-off charges |

## Enrollment

| Operation | Handler | MCP tool | Group | Outcome rules |
| --- | --- | --- | --- | --- |
| Create family, athlete, pending membership and signed waiver, then email the secure link | `POST /api/owner/enroll`, then `POST /api/owner/enroll/resend-link` | `enrollment_create` | memberships | Always `queued` ("awaiting family card"). It is never reported as active or paid. The parent's own signature must be a PNG data URL |
| Send or resend the enrollment / payment link | `POST /api/owner/enroll/resend-link` | `enrollment_send_link` | messaging | `queued` until the family completes the link. An unsent email is `needs_reconciliation` |
| Confirm the family completed the link | reads | `get_member_detail`, `report_billing` | read | The agent reports success only when the membership is active and the first payment is confirmed |
| Staff card entry (setup intent, attach payment) | `/api/owner/enroll/setup-intent`, `/attach-payment` | none | | Browser-only: the card belongs to the family. Use the hosted link |
| Families, plans | `GET /api/owner/families`, `GET /api/owner/membership-plans` | `list_families`, `list_membership_plans` | read | |
| Correct remaining sessions | `PATCH /api/memberships/sessions` | `membership_set_sessions` | memberships | |

## Memberships and members

| Operation | Handler | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Find member / member detail | assistant reads | `find_members`, `get_member_detail` | read | Exposed (verified) |
| Edit membership / member details | `PATCH /api/owner/memberships/[id]/update` | `update_member_details` | memberships | Exposed |
| Competition level, cancellation reason, exit interview, engagement follow-up | existing owner routes | `competition_level`, `cancellation_reason`, `exit_interview`, `review_referral_tracking` | memberships | Exposed |
| Game stats | `GET`/`POST /api/owner/game-stats` | `game_stats`, `game_stats_record` | read / memberships | Exposed |
| Rewards fulfilment (admin and coach screens) | `fulfillByCode` (admin action; coach action for coaches) | `reward_fulfill` | memberships | Exposed. `fulfillById` is the same operation from a list click |
| Coaching notes | author-only policy | none | | Deliberately not exposed to other roles. Delegation never widens record privacy |

## Catalogue

| Operation | Handler | MCP tool | Group |
| --- | --- | --- | --- |
| Products and packs | `GET`/`POST /api/owner/products`, `PATCH /api/owner/products/[id]` | `products_list`, `product_create`, `product_update` | read / catalog |
| Promo codes | `GET`/`POST /api/admin/promo-codes`, `PATCH /api/admin/promo-codes/[id]` | `promo_codes_list`, `promo_code_create`, `promo_code_update` | read / catalog |
| Promo code form actions | `createPromoCode`, `togglePromoCode` | `promo_code_create`, `promo_code_update` (`is_active`) | catalog. Same operations through the API |
| Membership plans | `createMembershipPlan`, `updateMembershipPlan`, `toggleMembershipPlan` | `membership_plan_change` | catalog |
| Homework rules | `GET`/`POST /api/owner/homework-rules` | `homework_rules`, `homework_rules_change` | read / catalog |
| Camps: list, roster, draft, enable/disable sales, archive | `fetchCampEvents`, `fetchCampRoster`, `saveCampDraft`, `enableCampSales`, `disableCampSales`, `archiveCampDraft` | `camps_list`, `camp_roster`, `camp_change` | read / catalog. The camp-sales policy still applies |
| Training videos: add (existing Mux playback id), edit, publish, feature, delete | `createTrainingVideo`, `updateTrainingVideo`, `togglePublishTrainingVideo`, `toggleFeaturedTrainingVideo`, `deleteTrainingVideo` | `training_video_change` | catalog |
| Upload a new video file / poll upload status | `/api/admin/training-uploads`, `GET /api/admin/videos/[id]` | none | Browser-only: file upload |

## Scheduling and front desk

| Operation | Handler | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Booking options, schedule, today | assistant reads (`fetchScheduleRange`, `getSchedulingOptions`, `searchSchedulingAthletes` equivalents) | `get_booking_options`, `get_schedule`, `get_today`, `get_my_sessions`, `find_members` | read | Exposed (verified) |
| Book lesson / rental / series / walk-in | `/api/owner/bookings/create`, `/series` (`request_id` = operation id) | `create_booking` | scheduling | Exposed (verified, including replay and crash recovery) |
| Cancel booking | `/api/bookings/cancel` | `cancel_booking` | scheduling | Exposed (verified) |
| Attendance | `/api/bookings/attendance` | `attendance` | scheduling | Exposed |
| Capacity, cages, overrides | `/api/owner/scheduling`, `saveManualLocationCapacity`, `fetchCapacityOverrides`, `saveCapacityOverride`, `removeCapacityOverride` | `location_capacity`, `cage`, `capacity_override`, `remove_capacity_override`, `get_scheduling_setup` | scheduling | Exposed |
| Check-in roster and waitlist counts | `fetchCheckInRoster`, `fetchCheckInWaitlistCounts` | `checkin_roster` | read | Exposed |
| Instructors | `fetchCheckInInstructors` | `checkin_instructors` | read | Exposed |
| Check in, no-show, undo, correct instructor | `checkInBookingAction`, `markNoShowAction`, `undoCheckInAction`, `correctInstructorAction` | `checkin_update` | scheduling | Exposed |
| Assign cage to booking | `assignCageAction` | `cage_assign` | scheduling | Exposed |
| Cage resources | `fetchSchedulingResources`, `saveSchedulingResource` | `scheduling_resources`, `scheduling_resource_save` | read / scheduling | Exposed |
| Follow-ups due | `fetchFollowUps` | `followups_due` | read | Exposed |
| Coach availability | `getCoachAvailability`, `saveCoachAvailability` | `coach_availability`, `coach_availability_save` | read / scheduling | Exposed |
| Switch the portal's current location | `setPortalLocation` | none | | Not needed: every tool takes an explicit `location_id` |

## Staff, coaches and operations

| Operation | Handler | MCP tool | Group |
| --- | --- | --- | --- |
| Invite staff / change access | `/api/owner/settings/invite-staff`, `/staff-access` | `invite_staff`, `staff_access` | admin |
| Email alerts, location details | `/api/owner/settings/notifications`, `/location` | `email_alerts`, `update_location` | admin |
| Booking and cancellation policy | `POST /api/settings/policy` | `policy_settings_update` | admin |
| Add a coach | `POST /api/owner/coaches` | `coach_add` | admin |
| Coach permission preset | `updateCoachPreset` | `coach_set_preset` | admin |
| Coach locations | `assignCoachToLocation`, `removeCoachFromLocation` | `coach_location` | admin |
| HitTrax facility id, cage rental | `saveFacilityId`, `toggleCageRental` | `facility_setting` | admin |
| Waivers: publish version, send reminder | `publishNewWaiverVersion`, `sendWaiverReminder` | `waiver_publish_version`, `waiver_reminder` | admin / messaging. Offered to the admin role only: both actions refuse owners ("Forbidden"), matching the admin-only Waivers page |
| Waiver PDF | `GET /api/admin/waivers/[familyId]/pdf` | none | Browser-only: binary file download. Signature status is in `get_member_detail` |
| Checklists: today, rules, complete item, regenerate | `/api/owner/checklist`, `/items`, `/regenerate`, `/rules` | `checklist`, `checklist_item_set`, `checklist_regenerate`, `checklist_rule_save` | read / admin |
| Announcements | `getAnnouncementOptions`, `fetchAnnouncements`, `saveAnnouncement`, `toggleAnnouncementPublished`, `deleteAnnouncement` | `announcements_list`, `announcement_save`, `announcement_publish`, `announcement_delete` | read / messaging |
| Training Playbook | `/api/training/[[...segments]]` | `training_playbook`, `training_playbook_change` | read / admin |
| Coach messages to a family thread | `POST /api/owner/coach-messages` | `coach_message_send` | messaging |
| Coach message / drill video upload | `/api/owner/coach-message-uploads`, `/api/coach/drill-uploads` | none | Browser-only: file upload. Messages can reference an existing video id |
| Coach reply to parent | `replyToThread` | `coach_reply_parent` | messaging |
| Coach homework assignments | `createAssignment`, `updateAssignment`, `cancelAssignment`, `reviewAssignment` | `homework_assignment` | memberships |
| Connected agents management | `/api/owner/agents` | `connection_info`, `connection_revoke`, `emergency_stop` | control. Creating new agent tokens is deliberately person-only: an agent cannot mint more agents |

## Communications and CRM

The CRM is DND-only: the only send block is STOP/DND. The CRM's own consent, window, policy, rate and sender checks still apply at dispatch.

| Operation | Handler | MCP tool | Group | Status |
| --- | --- | --- | --- | --- |
| Email a parent / re-engagement / renewal reminder | `/api/owner/members/message`, `/send-reengagement`, `/send-renewal-reminder` | `member_email`, `reengagement_email`, `renewal_reminder` | messaging | Exposed; not sent to live families |
| Follow-up emails (queue, bulk send) | `GET`/`POST /api/owner/followup/bulk-email` | `followup_email_queue`, `followup_bulk_email` | read / messaging | Exposed |
| CRM overview, conversations, pipeline, workflows, runs | `/api/crm`, `/api/crm/suite` | `crm_overview` | read | Exposed (verified) |
| Text a contact | `/api/crm` `send` / `send_later` | `crm_send_text` | messaging | Exposed |
| Opportunities, stages, workflows (save, validate, publish, pause, enroll, remove) | `/api/crm/suite` | `crm_create_opportunity`, `crm_move_stage`, `crm_workflow_*` | crm | Exposed (verified in part) |
| Contacts, tags, notes, tasks, Smart Lists | `GET`/`POST /api/crm/contacts`, `/api/crm/contact-workspace` | `crm_area`, `crm_command` | read / crm | Exposed |
| Custom fields and values | `/api/crm/custom-data` | `crm_area`, `crm_command` | read / crm | Exposed |
| Pipelines | `/api/crm/pipelines` | `crm_area`, `crm_command` | read / crm | Exposed |
| Forms | `/api/crm/forms` | `crm_area`, `crm_command` | read / crm | Exposed |
| Calendars and availability | `/api/crm/calendars` | `crm_area`, `crm_command` | read / crm | Exposed |
| Assessment session type | `/api/crm/evaluation-service` | `crm_area`, `crm_evaluation_service` | read / crm | Exposed |
| Lead booking (prospect slot) | `/api/crm/lead-booking` | `crm_area`, `crm_lead_booking` | read / crm | Exposed |
| Conversation history | `GET /api/crm/messages` | `crm_area` (`messages`) | read | Exposed |
| Messaging channel setup | `/api/crm/messaging` | `crm_area`, `crm_messaging_setup` | read / messaging | Exposed. Provider activation stays gated |
| Bulk messaging (preview, send, schedule, cancel) | `/api/crm/bulk-messaging` (`action_key` = operation id) | `crm_area`, `crm_bulk_message` | read / messaging | Exposed. DND contacts are skipped |
| Google reviews and review requests | `/api/crm/reviews`, `/api/crm/reviews/requests` | `crm_area`, `crm_action` | read / crm / messaging | Exposed. Replies remain human-authorized per review policy |
| Workflow folders | `/api/crm/workflow-folders` | `crm_area`, `crm_action` | read / crm | Exposed |
| Calendar connections (Calendly token, Meet, settings, sync, disconnect) | `/api/crm/calendar-connections` | `crm_area`, `crm_action` | read / crm | Exposed. Google consent is browser-only |
| Connection health | `/api/crm/connections` | `crm_area`, `crm_action` | read / crm | Exposed |
| Facebook Lead Ads (status, connect, form mapping) | `/api/crm/meta-lead-ads` | `crm_area`, `crm_action` | read / crm | Exposed. `connect_oauth` returns a link the owner opens |
| Staff Gmail mailbox (status, disconnect, revoke) | `/api/crm/gmail` | `crm_area`, `crm_action` | read / crm | Exposed. Google consent is browser-only |
| Workflow test email / SMS | `/api/crm/workflows/test-email`, `/test-sms` | `crm_test_send` | messaging | Exposed |
| AI-drafted workflow email | `/api/crm/workflows/ai-email` | none | | Not exposed: drafting aid for the editor. The agent writes the content itself and saves it with `crm_workflow_save` |
| Workflow attachments | `/api/crm/workflows/attachments` | none | | Browser-only: file upload |
| Supervised calling (start, hang up, batch, recordings, setup) | `/api/crm/calls/*` | none | | Not exposed: live calls with real audio need separate approval and provider activation (supervised calling policy) |
| OAuth callbacks | `/api/crm/calendar-connections/callback`, `/gmail/callback`, `/messaging/callback`, `/meta-lead-ads/callback`, `/reviews/callback` | none | | Browser-only: provider redirects |
| Inbound provider events and workers | `/api/crm/ingress/meta`, `/ingress/native`, `/provider`, `/worker`, `/workflows/advance`, `/bulk-messaging/dispatch` | none | | Not a staff operation: webhooks and signed service-to-service calls |
| Rehearsal pilot controls | `/api/crm/pilot` | none | | Not a staff operation: internal operator access only |
| Public form submission | `/api/crm/forms/public/[slug]` | none | | Not a staff operation: prospects submit forms |
| Merge, archive or delete contacts; bulk workflow enrollment | none | none | | Product gap. The agent loops `crm_workflow_enroll`, with one operation per contact |

## Reporting and marketing

| Report | Handler | MCP tool | Notes |
| --- | --- | --- | --- |
| Revenue (period, range), transactions | assistant reads, `getRevenueTransactions` | `get_revenue`, `get_revenue_between`, `report_revenue_transactions` | Exposed (verified) |
| Email the revenue report | `POST /api/owner/send-revenue-report` | `revenue_report_send` | Totals are computed server-side the same way as the Revenue Reports page. The agent never supplies figures |
| Billing, retention, packs, coach hours, CRM cohorts | owner queries | `report_billing`, `report_retention`, `get_retention_followup`, `report_packs`, `get_pack_followup`, `report_coach_hours`, `report_crm_cohorts` | |
| MRR | `GET /api/stripe/mrr` | `report_mrr` | |
| Meta ads summary | `GET /api/owner/marketing/meta` | `report_meta_ads` | Exposed (verified live) |
| Meta ads drill-down (ads, audience, creative preview) | `GET /api/owner/marketing/meta/ads`, `/audience`, `/preview` | `report_meta_ads_detail` | |
| Ad accounts and links | `GET /api/marketing/ad-accounts`, `GET`/`PUT`/`DELETE /api/marketing/ad-account-links` | `ad_accounts`, `ad_account_link` | read / admin |
| Marketing data sync | `POST /api/marketing/sync` | none | Not a staff operation: scheduled service-to-service sync. Page reads reuse the saved reports |
| Network / locations | assistant reads | `get_network_overview`, `get_network_locations` | HQ only |
| Scheduled report delivery, new report definitions, CSV export | none | none | Product gap |

## HQ and Stripe Connect

| Operation | Handler | MCP tool | Group | Notes |
| --- | --- | --- | --- | --- |
| Invite staff to a location | `POST /api/hq/invite` | `hq_invite` | admin | HQ only |
| Revoke invitation | `POST /api/hq/invite/[id]/revoke` | `hq_invite_revoke` | admin | |
| Locations | `POST /api/hq/locations`, `PATCH /api/hq/locations/[id]` | `hq_location_create`, `hq_location_update` | admin | |
| Branding and royalty settings | `GET`/`PATCH /api/hq/settings` | `hq_settings`, `hq_settings_update` | read / admin | |
| Team (ban, unban, change role) | `PATCH /api/hq/team` | `hq_team_update` | admin | |
| Super-admin invite, platform setup | `/api/hq/invite/superadmin`, `/api/platform/setup` | none | | Not a staff operation: platform operator role |
| Stripe Connect onboarding link | `POST /api/stripe/connect/start` | `stripe_connect_link` | admin | Returns the url for the owner to open. Onboarding happens in Stripe's browser flow |
| Stripe Connect refresh / callback | `GET /api/stripe/connect/refresh`, `/callback` | none | | Browser-only redirects. Use `stripe_connect_link` for a fresh link |
| Sync account status | `POST /api/stripe/connect/sync-status` | `stripe_connect_sync` | admin | |
| Disconnect | `POST /api/stripe/connect/disconnect` | `stripe_connect_disconnect` | admin | Card payments stop until reconnected |

## Endpoints outside staff operations

| Endpoint | Reason |
| --- | --- |
| `/api/mobile/*` (camps checkout/confirm, checklists, enroll, setup intent, attach payment) | Parent app. Families pay and enroll themselves |
| `/api/auth/claim`, `/api/auth/enrollment-password` | Parent account set-up |
| `/api/assistant`, `/feedback`, `/learning` | In-portal assistant (Ask or jump). Uses the same MCP registry, dispatch, ledger and limits as external agents. |
| `/api/oauth/*`, `/api/mcp` | The agent connection itself |
| `/api/health` | Monitoring |
| `login` / `signOut` server actions | Sign-in is the person's own; agents use their grant |

## Agent control

`connection_info`, `connection_revoke`, `emergency_stop`, `operation_status`, `operation_list` (cursor pagination), `operation_cancel` and `operation_reconcile` are all verified, except reconcile. Reconcile has unit coverage of its status rules only. It accepts uncertain and queued operations, so the agent can record the final result of a hosted-link payment once the family completes it.

## Test coverage

`npm --prefix portal run test:agent` covers the following:
- Authorization: wrong role, wrong tenant (handler refusal is recorded as failed), revoked grant (nothing dispatched) and narrowed grant.
- Payment limit: refused up front, and passed through to the billing handler.
- Outcome mapping: a 2xx sale or refund without Stripe confirmation is never success, and enrollment is always awaiting the family's card.
- Dedupe: a retried charge runs once, and an uncertain refund is never re-run.
- Server-action result and redirect mapping.
- The allow-list: every money route is unsafe to replay, and browser-only or service routes are unreachable.

Live checks against Stripe test mode with the demo owner have not been run for the new tools yet.
