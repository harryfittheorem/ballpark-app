# Owner portal location limits

An owner assigned to some locations sees and changes only those locations. Tenant-wide owners, HQ, admins and coaches are unchanged.

## How it works

- `portal/lib/owner/scope.ts` has three wrappers: `ownerPage`, `ownerRoute` and `ownerAction`. Each verifies the owner's live access (`agent_live_access`, the source Agent Connectors use), checks every record and location named in the request, then runs the handler.
- `portal/lib/agent/scopedFetch.ts` adds the location filter to every database read made while the handler runs, so rows, counts, totals and pages come from the same subset.
- A family's home location decides access to its kids, memberships and payments. Bookings, orders and schedules use their own location. A walk-in sale has no family, so it follows the order's location. A record with no location is visible only to tenant-wide owners.
- A refusal is a 403 with `notPerformed: true`, the same for a missing and an out-of-scope record. A failed access lookup is a 503 and loads nothing.
- The location switcher does not narrow or widen access.

A new page, endpoint, action or table must use a wrapper and have a rule. `portal/tests/owner-scope.test.cjs` fails otherwise, unless the file is listed below with a reason.

## Figures that cannot be split

| Figure | What a location-scoped owner sees |
| --- | --- |
| Live Stripe MRR on an account shared with a location outside their access | Billing uses recorded memberships at their locations; `/api/stripe/mrr` returns no figure and says it is unavailable |
| Meta ad account shared with a location outside their access | No figures, with the reason |
| Billing reconciliation issues | "Not available for individual locations" |
| Owner notifications without a location | Not shown |

Shared catalogs (products, plans, promo codes, points and homework rules, waivers, training) stay readable. Changing them needs a tenant-wide owner.

## Database reads this does not limit

Row-level policies are still tenant-wide for owners. These paths read the database straight from the device:

- **Mobile owner app:** `src/owner/live.ts` (Today, schedule, clients, client profile, messages) and `src/owner/moneyLive.ts` (Money tab: payments, families, locations). A location-scoped owner can still read sibling-location rows there.
- **Portal, live updates:** the check-in board and camp roster subscribe to booking and enrollment changes to know when to refresh. They display only filtered rows, but the change message itself follows the tenant-wide policy.
- **Portal, call notes:** `CallNotesPanel` reads notes for the open contact under row-level policy.

## Pages

| File | Access |
| --- | --- |
| `app/(kiosk)/owner/enroll/page.tsx` | scoped |
| `app/admin/announcements/page.tsx` | scoped |
| `app/admin/calendar/page.tsx` | scoped |
| `app/admin/check-in/page.tsx` | scoped |
| `app/admin/checklist/page.tsx` | scoped |
| `app/admin/coaches/[id]/locations/page.tsx` | scoped; address checked |
| `app/admin/coaches/page.tsx` | scoped |
| `app/admin/crm/page.tsx` | scoped |
| `app/admin/homework-rules/page.tsx` | scoped |
| `app/admin/marketing/page.tsx` | scoped |
| `app/admin/memberships/plans/[id]/edit/page.tsx` | scoped |
| `app/admin/memberships/plans/page.tsx` | scoped |
| `app/admin/messages/[kidId]/page.tsx` | scoped |
| `app/admin/messages/page.tsx` | scoped |
| `app/admin/page.tsx` | scoped |
| `app/admin/pos/page.tsx` | scoped |
| `app/admin/promo-codes/page.tsx` | scoped |
| `app/admin/receipts/page.tsx` | scoped |
| `app/admin/redemptions/page.tsx` | scoped |
| `app/admin/schedule/camps/page.tsx` | scoped |
| `app/admin/schedule/page.tsx` | scoped |
| `app/admin/settings/ad-account/page.tsx` | scoped |
| `app/admin/settings/cages/page.tsx` | scoped |
| `app/admin/settings/capacity/page.tsx` | scoped |
| `app/admin/settings/page.tsx` | scoped |
| `app/admin/training-videos/[id]/edit/page.tsx` | scoped |
| `app/admin/training-videos/new/page.tsx` | scoped |
| `app/admin/training-videos/page.tsx` | scoped |
| `app/admin/waivers/page.tsx` | scoped |
| `app/coach/assignments/[id]/edit/page.tsx` | scoped; address checked |
| `app/coach/assignments/[id]/page.tsx` | scoped; address checked |
| `app/coach/assignments/new/page.tsx` | scoped |
| `app/coach/assignments/page.tsx` | scoped |
| `app/coach/families/page.tsx` | scoped |
| `app/coach/inbox/[kidId]/page.tsx` | scoped |
| `app/coach/inbox/page.tsx` | scoped |
| `app/coach/redemptions/page.tsx` | scoped |
| `app/coach/schedule/camps/page.tsx` | scoped |
| `app/coach/schedule/page.tsx` | scoped |
| `app/coach/sessions/page.tsx` | scoped |
| `app/owner/announcements/page.tsx` | scoped |
| `app/owner/appointments/page.tsx` | scoped |
| `app/owner/assistant/page.tsx` | scoped |
| `app/owner/at-risk/page.tsx` | scoped |
| `app/owner/billing/page.tsx` | scoped |
| `app/owner/calendar/page.tsx` | scoped |
| `app/owner/cancellations/page.tsx` | scoped |
| `app/owner/checklist/page.tsx` | scoped |
| `app/owner/churn-analysis/page.tsx` | scoped |
| `app/owner/coach-hours/page.tsx` | scoped |
| `app/owner/coaches/page.tsx` | scoped |
| `app/owner/crm/page.tsx` | scoped |
| `app/owner/dashboard/page.tsx` | scoped |
| `app/owner/engagement/page.tsx` | scoped |
| `app/owner/evaluations/page.tsx` | scoped |
| `app/owner/expiring-packs/page.tsx` | scoped |
| `app/owner/failed-payments/page.tsx` | scoped |
| `app/owner/follow-up/page.tsx` | scoped |
| `app/owner/franchisor/[id]/page.tsx` | scoped |
| `app/owner/franchisor/page.tsx` | scoped |
| `app/owner/homework-rules/page.tsx` | scoped |
| `app/owner/low-balance-packs/page.tsx` | scoped |
| `app/owner/marketing/page.tsx` | scoped |
| `app/owner/members/[id]/page.tsx` | scoped; address checked |
| `app/owner/members/page.tsx` | scoped |
| `app/owner/missing-in-action/page.tsx` | scoped |
| `app/owner/packs/page.tsx` | scoped |
| `app/owner/page.tsx` | scoped |
| `app/owner/payments/page.tsx` | scoped |
| `app/owner/players/[id]/page.tsx` | scoped; address checked |
| `app/owner/players/[id]/videos/studio/page.tsx` | scoped; address checked |
| `app/owner/points-rewards/page.tsx` | scoped |
| `app/owner/pos/page.tsx` | scoped |
| `app/owner/retention/page.tsx` | scoped |
| `app/owner/revenue-reports/page.tsx` | scoped |
| `app/owner/schedule/camps/page.tsx` | scoped |
| `app/owner/schedule/page.tsx` | scoped |
| `app/owner/settings/ad-account/page.tsx` | scoped |
| `app/owner/settings/cages/page.tsx` | scoped |
| `app/owner/settings/capacity/page.tsx` | scoped |
| `app/owner/settings/page.tsx` | scoped |
| `app/staff/crm/page.tsx` | scoped |
| `app/training/courses/[id]/page.tsx` | scoped |
| `app/training/page.tsx` | scoped |

## Endpoints

| File | Access |
| --- | --- |
| `app/api/admin/promo-codes/[id]/route.ts` | shared setting, writes refused |
| `app/api/admin/promo-codes/route.ts` | shared setting, writes refused |
| `app/api/admin/promo-codes/validate/route.ts` | scoped |
| `app/api/admin/training-uploads/route.ts` | shared setting, refused |
| `app/api/admin/videos/[id]/route.ts` | scoped |
| `app/api/admin/waivers/[familyId]/pdf/route.ts` | scoped |
| `app/api/bookings/attendance/route.ts` | scoped |
| `app/api/bookings/cancel/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/calendars/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/draft/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/evals/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/knowledge/extract/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/live/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/publish/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/spend-limits/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/usage/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/[botId]/versions/[versionId]/route.ts` | scoped |
| `app/api/crm/ai-bots/bots/route.ts` | scoped |
| `app/api/crm/ai-bots/contacts/[threadId]/route.ts` | scoped |
| `app/api/crm/ai-bots/test/route.ts` | scoped |
| `app/api/crm/bulk-messaging/route.ts` | scoped |
| `app/api/crm/calendar-connections/route.ts` | scoped |
| `app/api/crm/calendars/route.ts` | scoped |
| `app/api/crm/calls/confirm/route.ts` | scoped |
| `app/api/crm/calls/recording/route.ts` | scoped |
| `app/api/crm/calls/route.ts` | scoped |
| `app/api/crm/calls/session/route.ts` | scoped |
| `app/api/crm/calls/setup/route.ts` | scoped |
| `app/api/crm/connections/route.ts` | scoped |
| `app/api/crm/contact-workspace/route.ts` | scoped |
| `app/api/crm/contacts/route.ts` | scoped |
| `app/api/crm/custom-data/route.ts` | scoped |
| `app/api/crm/evaluation-service/route.ts` | scoped |
| `app/api/crm/forms/route.ts` | scoped |
| `app/api/crm/gmail/callback/route.ts` | scoped |
| `app/api/crm/gmail/route.ts` | scoped |
| `app/api/crm/lead-conversion/route.ts` | scoped |
| `app/api/crm/messages/route.ts` | scoped |
| `app/api/crm/messaging/route.ts` | scoped |
| `app/api/crm/meta-lead-ads/callback/route.ts` | scoped |
| `app/api/crm/meta-lead-ads/route.ts` | scoped |
| `app/api/crm/pilot/route.ts` | scoped |
| `app/api/crm/pipelines/route.ts` | scoped |
| `app/api/crm/reviews/callback/route.ts` | scoped |
| `app/api/crm/reviews/requests/route.ts` | scoped |
| `app/api/crm/reviews/route.ts` | scoped |
| `app/api/crm/route.ts` | scoped |
| `app/api/crm/suite/route.ts` | scoped |
| `app/api/crm/workflow-folders/route.ts` | scoped |
| `app/api/crm/workflows/ai-email/route.ts` | scoped |
| `app/api/crm/workflows/attachments/route.ts` | scoped |
| `app/api/crm/workflows/test-email/route.ts` | scoped |
| `app/api/crm/workflows/test-sms/route.ts` | scoped |
| `app/api/marketing/ad-account-links/route.ts` | scoped |
| `app/api/marketing/ad-accounts/route.ts` | scoped |
| `app/api/memberships/activate/route.ts` | scoped |
| `app/api/memberships/pause/route.ts` | scoped |
| `app/api/memberships/resume/route.ts` | scoped |
| `app/api/memberships/sessions/route.ts` | scoped |
| `app/api/mobile/checklists/route.ts` | scoped |
| `app/api/mobile/enroll/attach-payment/route.ts` | scoped |
| `app/api/mobile/enroll/charge-test-card/route.ts` | scoped |
| `app/api/mobile/enroll/desk-settle/route.ts` | scoped |
| `app/api/mobile/enroll/route.ts` | scoped |
| `app/api/mobile/enroll/setup-intent/route.ts` | scoped |
| `app/api/owner/bookings/create/route.ts` | scoped |
| `app/api/owner/bookings/series/route.ts` | scoped |
| `app/api/owner/cancellation-reason/route.ts` | scoped |
| `app/api/owner/checklist/items/route.ts` | scoped |
| `app/api/owner/checklist/regenerate/route.ts` | scoped |
| `app/api/owner/checklist/route.ts` | scoped |
| `app/api/owner/checklist/rules/route.ts` | scoped |
| `app/api/owner/coach-message-uploads/route.ts` | scoped |
| `app/api/owner/coach-messages/route.ts` | scoped |
| `app/api/owner/coaches/availability/route.ts` | scoped |
| `app/api/owner/coaches/route.ts` | scoped |
| `app/api/owner/dashboard-review/route.ts` | shared setting, refused |
| `app/api/owner/engagement-tracking/route.ts` | scoped |
| `app/api/owner/enroll/attach-payment/route.ts` | scoped |
| `app/api/owner/enroll/catalog/route.ts` | scoped |
| `app/api/owner/enroll/check-email/route.ts` | scoped |
| `app/api/owner/enroll/contacts/route.ts` | scoped |
| `app/api/owner/enroll/resend-link/route.ts` | scoped |
| `app/api/owner/enroll/route.ts` | scoped |
| `app/api/owner/enroll/setup-intent/route.ts` | scoped |
| `app/api/owner/enroll/text-link/route.ts` | scoped |
| `app/api/owner/families/route.ts` | scoped |
| `app/api/owner/followup/bulk-email/route.ts` | scoped |
| `app/api/owner/game-stats/route.ts` | scoped |
| `app/api/owner/homework-rules/route.ts` | shared setting, writes refused |
| `app/api/owner/leads/route.ts` | scoped |
| `app/api/owner/marketing/meta/ads/route.ts` | scoped |
| `app/api/owner/marketing/meta/audience/route.ts` | scoped |
| `app/api/owner/marketing/meta/preview/route.ts` | scoped |
| `app/api/owner/marketing/meta/returns/route.ts` | scoped |
| `app/api/owner/marketing/meta/route.ts` | scoped |
| `app/api/owner/members/competition-level/route.ts` | scoped |
| `app/api/owner/members/exit-interview/route.ts` | scoped |
| `app/api/owner/members/invite/route.ts` | scoped |
| `app/api/owner/members/directory/route.ts` | scoped |
| `app/api/owner/members/message/route.ts` | scoped |
| `app/api/owner/membership-plans/route.ts` | scoped |
| `app/api/owner/memberships/[id]/billing-date/route.ts` | scoped |
| `app/api/owner/memberships/[id]/card/route.ts` | scoped |
| `app/api/owner/memberships/[id]/price/route.ts` | scoped |
| `app/api/owner/memberships/[id]/reinstate/route.ts` | scoped |
| `app/api/owner/memberships/[id]/renew/route.ts` | scoped |
| `app/api/owner/memberships/[id]/reset-failure-count/route.ts` | scoped |
| `app/api/owner/memberships/[id]/retry-payment/route.ts` | scoped |
| `app/api/owner/memberships/[id]/update/route.ts` | scoped |
| `app/api/owner/memberships/pause/route.ts` | scoped |
| `app/api/owner/packs/[id]/route.ts` | scoped |
| `app/api/owner/packs/assign/route.ts` | scoped |
| `app/api/owner/payments/safety/route.ts` | scoped |
| `app/api/owner/payments/waive/route.ts` | scoped |
| `app/api/owner/people/profile/route.ts` | scoped |
| `app/api/owner/people/route.ts` | scoped |
| `app/api/owner/player-videos/[playerVideoId]/annotations/[annotationId]/route.ts` | scoped |
| `app/api/owner/player-videos/[playerVideoId]/annotations/route.ts` | scoped |
| `app/api/owner/players/[id]/reeval/route.ts` | scoped |
| `app/api/owner/players/[id]/update/route.ts` | scoped |
| `app/api/owner/players/[id]/videos/[videoId]/route.ts` | scoped |
| `app/api/owner/players/[id]/videos/route.ts` | scoped |
| `app/api/owner/points-rules/route.ts` | shared setting, writes refused |
| `app/api/owner/pos/confirm/route.ts` | scoped |
| `app/api/owner/pos/context/route.ts` | scoped |
| `app/api/owner/pos/create-intent/route.ts` | scoped |
| `app/api/owner/pos/record-tender/route.ts` | scoped |
| `app/api/owner/pos/sale/route.ts` | scoped |
| `app/api/owner/pos/send-link/route.ts` | scoped |
| `app/api/owner/pos/validate-promo/route.ts` | scoped |
| `app/api/owner/products/[id]/route.ts` | shared setting, writes refused |
| `app/api/owner/products/route.ts` | shared setting, writes refused |
| `app/api/owner/promote/route.ts` | scoped |
| `app/api/owner/reviews/route.ts` | scoped |
| `app/api/owner/royalties/ach-setup/route.ts` | scoped |
| `app/api/owner/royalties/statements/route.ts` | scoped |
| `app/api/owner/scheduled-charges/[id]/route.ts` | scoped |
| `app/api/owner/scheduling/route.ts` | scoped |
| `app/api/owner/send-reengagement/route.ts` | scoped |
| `app/api/owner/send-renewal-reminder/route.ts` | scoped |
| `app/api/owner/send-revenue-report/route.ts` | scoped |
| `app/api/owner/settings/invite-staff/route.ts` | scoped |
| `app/api/owner/settings/location/route.ts` | scoped |
| `app/api/owner/settings/notifications/route.ts` | shared setting, refused |
| `app/api/owner/settings/staff-access/route.ts` | shared setting, refused |
| `app/api/owner/transactions/refund/route.ts` | scoped |
| `app/api/owner/transactions/resend-receipt/route.ts` | scoped |
| `app/api/owner/waitlist/route.ts` | scoped |
| `app/api/settings/policy/route.ts` | shared setting, refused |
| `app/api/stripe/connect/account-session/route.ts` | scoped |
| `app/api/stripe/connect/disconnect/route.ts` | scoped |
| `app/api/stripe/connect/start/route.ts` | scoped |
| `app/api/stripe/connect/sync-status/route.ts` | scoped |
| `app/api/stripe/mrr/route.ts` | scoped |
| `app/api/stripe/subscription/cancel/route.ts` | scoped |
| `app/api/stripe/subscription/create/route.ts` | scoped |
| `app/api/training/[[...segments]]/route.ts` | scoped |

## Server actions

| Action | File | Access |
| --- | --- | --- |
| fetchCheckInRoster | `app/admin/check-in/actions.ts` | scoped |
| fetchCheckInWaitlistCounts | `app/admin/check-in/actions.ts` | scoped |
| fetchCheckInInstructors | `app/admin/check-in/actions.ts` | scoped |
| checkInBookingAction | `app/admin/check-in/actions.ts` | scoped |
| correctInstructorAction | `app/admin/check-in/actions.ts` | scoped |
| markNoShowAction | `app/admin/check-in/actions.ts` | scoped |
| undoCheckInAction | `app/admin/check-in/actions.ts` | scoped |
| assignCoachToLocation | `app/admin/coaches/[id]/locations/actions.ts` | scoped |
| removeCoachFromLocation | `app/admin/coaches/[id]/locations/actions.ts` | scoped |
| createMembershipPlan | `app/admin/memberships/plans/actions.ts` | shared setting, refused |
| updateMembershipPlan | `app/admin/memberships/plans/actions.ts` | shared setting, refused |
| toggleMembershipPlan | `app/admin/memberships/plans/actions.ts` | shared setting, refused |
| saveOffering | `app/admin/memberships/plans/offeringActions.ts` | shared setting, refused |
| createPromoCode | `app/admin/promo-codes/actions.ts` | shared setting, refused |
| togglePromoCode | `app/admin/promo-codes/actions.ts` | shared setting, refused |
| saveFacilityId | `app/admin/settings/actions.ts` | shared setting, refused |
| toggleCageRental | `app/admin/settings/actions.ts` | scoped |
| createTrainingVideo | `app/admin/training-videos/actions.ts` | shared setting, refused |
| updateTrainingVideo | `app/admin/training-videos/actions.ts` | shared setting, refused |
| togglePublishTrainingVideo | `app/admin/training-videos/actions.ts` | shared setting, refused |
| toggleFeaturedTrainingVideo | `app/admin/training-videos/actions.ts` | shared setting, refused |
| deleteTrainingVideo | `app/admin/training-videos/actions.ts` | shared setting, refused |
| publishNewWaiverVersion | `app/admin/waivers/actions.ts` | shared setting, refused |
| sendWaiverReminder | `app/admin/waivers/actions.ts` | scoped |
| replyToThread | `app/coach/inbox/actions.ts` | scoped |
| setPortalLocation | `app/location/actions.ts` | scoped |
| getAnnouncementOptions | `app/owner/announcements/actions.ts` | scoped |
| fetchAnnouncements | `app/owner/announcements/actions.ts` | scoped |
| saveAnnouncement | `app/owner/announcements/actions.ts` | scoped |
| toggleAnnouncementPublished | `app/owner/announcements/actions.ts` | scoped |
| deleteAnnouncement | `app/owner/announcements/actions.ts` | scoped |
| fetchFollowUps | `app/owner/calendar/actions.ts` | scoped |
| updateCoachPreset | `app/owner/coaches/actions.ts` | shared setting, refused |
| getCoachAvailability | `app/owner/coaches/actions.ts` | scoped |
| saveCoachAvailability | `app/owner/coaches/actions.ts` | scoped |
| fetchScheduleRange | `app/owner/schedule/actions.ts` | scoped |
| assignCageAction | `app/owner/schedule/actions.ts` | scoped |
| getSchedulingOptions | `app/owner/schedule/actions.ts` | scoped |
| saveManualLocationCapacity | `app/owner/schedule/actions.ts` | scoped |
| searchSchedulingAthletes | `app/owner/schedule/actions.ts` | scoped |
| fetchBookedDay | `app/owner/schedule/actions.ts` | scoped |
| fetchCampEvents | `app/owner/schedule/camps/actions.ts` | scoped |
| fetchCampRoster | `app/owner/schedule/camps/actions.ts` | scoped |
| saveCampDraft | `app/owner/schedule/camps/actions.ts` | scoped |
| enableCampSales | `app/owner/schedule/camps/actions.ts` | scoped |
| disableCampSales | `app/owner/schedule/camps/actions.ts` | scoped |
| archiveCampDraft | `app/owner/schedule/camps/actions.ts` | scoped |
| fetchCapacityOverrides | `app/owner/schedule/capacityOverrideActions.ts` | scoped |
| saveCapacityOverride | `app/owner/schedule/capacityOverrideActions.ts` | scoped |
| removeCapacityOverride | `app/owner/schedule/capacityOverrideActions.ts` | scoped |
| fetchSchedulingResources | `app/owner/schedule/resourceActions.ts` | scoped |
| saveSchedulingResource | `app/owner/schedule/resourceActions.ts` | scoped |

## Not wrapped, and why

### HQ only (verified super admin)

- `app/api/hq/invite/[id]/revoke/route.ts`
- `app/api/hq/invite/route.ts`
- `app/api/hq/invite/superadmin/route.ts`
- `app/api/hq/locations/[id]/route.ts`
- `app/api/hq/locations/route.ts`
- `app/api/hq/royalties/charge/route.ts`
- `app/api/hq/royalties/franchisor-account/route.ts`
- `app/api/hq/royalties/statements/[id]/adjustments/route.ts`
- `app/api/hq/royalties/statements/route.ts`
- `app/api/hq/settings/route.ts`
- `app/api/hq/timings/route.ts` — verified HQ cookie and live superadmin only; delegated and owner requests rejected.
- `app/api/hq/team/route.ts`
- `app/hq/agents/location/page.tsx`
- `app/hq/agents/member/page.tsx`
- `app/hq/agents/page.tsx`
- `app/hq/assistant/page.tsx`
- `app/hq/churn-analysis/page.tsx`
- `app/hq/engagement/page.tsx`
- `app/hq/leaderboards/page.tsx`
- `app/hq/locations/page.tsx`
- `app/hq/owners/page.tsx`
- `app/hq/page.tsx`
- `app/hq/revenue/page.tsx`
- `app/hq/royalties/page.tsx`
- `app/hq/settings/ad-accounts/page.tsx`
- `app/hq/settings/page.tsx`
- `app/hq/team/page.tsx`

### Coach or admin only; an owner is refused by the handler

- `app/api/coach/drill-uploads/route.ts`
- `app/admin/redemptions/actions.ts`
- `app/coach/assignments/[id]/edit/actions.ts`
- `app/coach/assignments/[id]/review-actions.ts`
- `app/coach/assignments/new/actions.ts`
- `app/coach/redemptions/actions.ts`

### Agent engine, already limited by the live grant and location

- `app/api/assistant/confirm/route.ts`
- `app/api/assistant/feedback/route.ts`
- `app/api/assistant/learning/route.ts`
- `app/api/assistant/route.ts`
- `app/api/mcp/route.ts`
- `app/api/agents/tokens/route.ts`
- `app/api/owner/agents/route.ts`
- `app/api/oauth/authorize/route.ts`
- `app/api/oauth/register/route.ts`
- `app/api/oauth/revoke/route.ts`
- `app/api/oauth/token/route.ts`
- `app/oauth/authorize/page.tsx`
- `app/owner/agents/page.tsx`
- `app/admin/agents/page.tsx`
- `app/admin/agents/member/page.tsx`
- `app/coach/agents/page.tsx`
- `app/coach/agents/member/page.tsx`

### Called by a provider, a schedule or a signed link, not by an owner session

- `app/api/crm/ai-bots/worker/route.ts`
- `app/api/crm/bulk-messaging/dispatch/route.ts`
- `app/api/crm/calendar-connections/callback/route.ts`
- `app/api/crm/calls/batch/route.ts`
- `app/api/crm/calls/events/route.ts`
- `app/api/crm/calls/media/route.ts`
- `app/api/crm/ingress/meta/route.ts`
- `app/api/crm/ingress/native/route.ts`
- `app/api/crm/messaging/callback/route.ts`
- `app/api/crm/provider/route.ts`
- `app/api/crm/worker/route.ts`
- `app/api/crm/workflows/advance/route.ts`
- `app/api/marketing/sync/route.ts`
- `app/api/pos/reconcile/route.ts`
- `app/api/stripe/connect/callback/route.ts`
- `app/api/stripe/connect/refresh/route.ts`

### Public, sign-in or parent pages with no owner data

- `app/api/auth/claim/route.ts`
- `app/api/auth/enrollment-password/route.ts`
- `app/api/crm/forms/public/[slug]/route.ts`
- `app/api/crm/lead-booking/route.ts`
- `app/api/health/route.ts`
- `app/api/platform/setup/route.ts`
- `app/api/mobile/camps/checkout/route.ts`
- `app/api/mobile/camps/confirm/route.ts`
- `app/auth/accept-invite/page.tsx`
- `app/auth/claim/page.tsx`
- `app/auth/enrollment-password/page.tsx`
- `app/book/[tenantSlug]/page.tsx`
- `app/book-lead/[slug]/page.tsx`
- `app/forms/[slug]/page.tsx`
- `app/inquire/[id]/page.tsx`
- `app/login/page.tsx`
- `app/login/actions.ts`
- `app/page.tsx`
- `app/platform/setup/page.tsx`
- `app/privacy/page.tsx`
- `app/support/page.tsx`
- `app/no-location/page.tsx`

### No customer data (redirect, samples, or transcription of the caller’s own recording)

- `app/coach/settings/page.tsx`
- `app/owner/today/page.tsx`
- `app/owner/style-guide/page.tsx`
- `app/dashboard-review/page.tsx`
- `app/dev/ads-views/page.tsx`
- `app/api/owner/voice-transcribe/route.ts`

`app/coach/check-in/page.tsx` re-exports the wrapped check-in page.
- `app/api/performance/vitals/route.ts` — signed-in browser metrics only, recent live staff access required, no location or record reads. Delegated requests rejected.
