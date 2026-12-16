# Ask or jump and MCP acceptance run (2026-12-16)

The owner's 108-test acceptance list was run in the workspace preview on both surfaces:

- **Ask or jump** is `POST /api/assistant`, signed in as the demo owner (demo.owner.review@ballpark.test).
- **MCP** is `POST /api/mcp`, using a spare test connection ("Acceptance run (test, spare)") for the same owner.

The live Grok connections (admin@infinitehitting.com) were never used, stopped or revoked. The spare connection was emergency-stopped and then revoked as the last step (test M4).

Safety rules followed:

- Writes went only to the test customer "MCP Test – Do Not Bill" (helpdesk@fittheorem.com).
- Money was $0 record-only.
- No email or SMS went to real families; the only emails sent went to helpdesk@.
- Stripe was never disconnected.
- No production data was deleted.

The database is shared with production, so the new migration below was **not** applied. Its SQL was verified inside a rolled-back transaction.

## Summary

| Result | Count |
|---|---|
| PASS | 76 |
| PASS after a fix made in this task | 8 (E2, E3, F7, F8, F11, H6, I5, J5) |
| FAIL, fixed in code, waits on the migration (live database) | 2 (F9, F10) |
| FAIL, not fixed (listed below) | 3 (A9, A10, C8) |
| Partly run or not run | 3 (I4, M4 partly; J4 not run) |
| Skipped with a reason | 16 |
| **Total** | **108** |

The four original owner tests all pass:

1. **Frisco Academy marketing spend, Dec 3–9, 2026: $270.61.** Ask or jump and MCP `report_meta_ads` agree; the window and summary are filled in.
2. **Follow-up "how many leads": 16 Meta leads** (Frisco, Dec 3–9). CRM inquiries are now labelled as a separate figure.
3. **"Sign up MCP Test – Do Not Bill (helpdesk@fittheorem.com) for a 4-class pack at $0"** ran `pack_assign`, and the operation succeeded. The pack shows on /owner/packs. A retry replays instead of creating a duplicate.
   - One duplicate pack (op `66e4e032`) was created before the "retries never duplicate" prompt rule was added. It is a leftover; see below.
4. **The /owner/packs Assign pack form** succeeds, and an immediate resubmit returns no 409 and no tenant_id error.

Live figures moved after the reference snapshot. For example, MRR is now $6,801 instead of $7,467, active members are 42 of 53 instead of 41 of 52, and there are 2 sessions today instead of 1. A test passes when both surfaces return the same live figure with the labelling the list asks for.

## Files changed

| File | Change |
|---|---|
| `portal/lib/assistant/agent.ts` | New rules in the Ask or jump instructions:<br>- Marketing "leads" means Meta leads.<br>- A single named person in a sign-up or booking request is the athlete.<br>- Retries never duplicate, and no free-text notes are added.<br>- Questions are answered with read tools only (no syncs or sends unless asked).<br>- Availability questions are answered from status tools such as `payment_safety_status`. |
| `portal/lib/agent/tools.ts` | `report_crm_cohorts` returns the location, the date window and a "CRM inquiries, not Meta leads" label. |
| `portal/lib/agent/extendedTools.ts` | - Refund and safety tools mention the billing-safety lock.<br>- `coach_availability` and `checkin_instructors` explain how to find a coach id.<br>- `cage_assign` and `scheduling_resource_save` accept real cage names such as "Cage 1 (HitTrax)". Before, the limit was 10 characters.<br>- `waiver_reminder` and `waiver_publish_version` are offered to the admin role only, because the underlying actions refuse owners. |
| `portal/lib/packs/assignPack.ts` | A family created by Assign pack gets the tenant's first location as its home location, as sign-up does. Without it, the new athlete could not be booked ("family has no home location"). |
| `portal/lib/checklist/queries.ts` and `supabase/functions/generate-gm-checklists/queries.ts` | Regenerate skipped nothing when a booking had no athlete (a lead appointment), so it saved the text "null" as an id and failed. Bookings without an athlete are now left out of "first-day members". The two copies are kept identical. |
| `portal/app/api/owner/engagement-tracking/route.ts` | Review and referral tracking used the service key together with the user's session cookie, so the request ran as the user and failed with "permission denied for table kid_review_tracking". It now uses the plain service client and checks that the athlete belongs to the owner's tenant. |
| `portal/app/admin/check-in/actions.ts`, `portal/app/owner/schedule/actions.ts` | Database errors are plain objects, so check-in and cage errors showed only "Check-in failed." or "Cage assignment failed.". They now show the real reason, using readable messages for known codes. |
| `supabase/migrations/20261225000000_fix_booking_status_trigger_thread_order.sql` | **New migration, not applied.** The live trigger `crm_booking_emit_appointment_status_on_update` sorts by `crm_threads.updated_at`, a column that does not exist. Every booking status change on an athlete without a lead appointment therefore fails: cancel, check-in and no-show. The migration sorts by `created_at`. In a rolled-back transaction, check-in of the test booking succeeded with it. |
| `portal/tests/assistant-mcp-parity.test.cjs`, `portal/tests/packs-assign.test.cjs` | Assertions for the new instruction rules and for the home location of new families. |
| `docs/agent-delegation/capability-matrix.md` | The waiver tools are listed as admin-only. |

## Test suites

| Suite | Result |
|---|---|
| `test:agent` (delegation + Ask or jump/MCP parity, N1) | 45/45 pass |
| `test:packs` | 13/13 pass |
| `gm-checklist.test.cjs` | 11/11 pass |
| `test:marketing` | 112/112 pass |
| `test:retention` | 40/40 pass |
| staff-enrollment | 34/34 pass |
| `portal-types` (`tsc --noEmit`) | pass |
| `test:navigation` | 42 pass, 5 fail. The same 5 fail without this task's changes (Billing, Today and Payments page text checks). |
| `public-booking.test.cjs` | 1 fails without this task's changes: the duplicate migration version `20261222000000`. |

## Results by test

AOJ = Ask or jump answer. MCP = external MCP result.

### A. Reports and KPIs

| # | AOJ | MCP | Result |
|---|---|---|---|
| A1 | All locations: MRR $6,801, 42 of 53 active, $1,484 collected MTD, 12 new signups | Same KPIs | PASS (figures have moved since the reference) |
| A2 | Plano: 2 sessions (one is a no-show added since the reference), $249 collected from 2 payments, 42 active | sessionsToday 2, collectedToday 249 | PASS |
| A3 | Monthly totals labelled with the year, Dec 2025 to Dec 2026; latest $1,484 | `months[]` with year labels | PASS |
| A4 | $1,484 from 8 card transactions, Dec 1–16 2026, all locations | 8, "paid · CARD" $1,484 | PASS |
| A5 | 8 rows listed | total_rows 8 | PASS |
| A6 | $1,792.00 from 8 subscriptions | mrr_cents 179200, 8 | PASS |
| A7 | Same KPIs as A1 | Same | PASS |
| A8 | 24 attempts all-time, kept separate from the 30-day KPI | failedAttempts 24, all-time | PASS |
| A9 | Took "last month" as calendar November: Mike Anderson 3 h from 3 sessions, "no cancellations" | Nov 16–Dec 16 window with an unattributed row | **FAIL**: the window differs from the expected Nov 16–Dec 16. Not fixed: "last month" is ambiguous, and the owner should decide whether it means the calendar month or the last 30 days. |
| A10 | "There are three pack-related pages…" and the answer stops there | 4 features, including Member Directory | **FAIL**: the AOJ answer is cut off. Not fixed. |

### B. Marketing and leads

| # | AOJ | MCP | Result |
|---|---|---|---|
| B1 | $270.61, Frisco, Dec 3–9 | Same, with the summary filled in | PASS |
| B2 | 16 Meta leads, Frisco, Dec 3–9 | Same | PASS |
| B3 | Names Frisco and says Dallas N. and Plano have no linked ad account. Used the full window, $19,050.68. | `ad_accounts` plus the report | PASS (never says "not tracked") |
| B4 | Ad list for Frisco, Dec 3–9 | Creative list | PASS |
| B5 | act_543909778015396 is linked to Frisco; none to the others | Same | PASS |
| B6 | 12 CRM leads at Plano, Dec 3–9, labelled CRM inquiries | Location and window included | PASS |
| B7 | — | — | SKIP: changes live marketing config |

### C. Members and families

| # | AOJ | MCP | Result |
|---|---|---|---|
| C1 | 2 matches (12U and 10U), parent Priya Patel | Same | PASS |
| C2 | Group Classes (EFT) active; 2-Pack 2/2 left | Same | PASS |
| C3 | 56 families, including the helpdesk test family | Family list returns (fixed earlier) | PASS |
| C4 | 2 plans: $149 and $249 | Plan list | PASS |
| C5 | No games recorded | `games: []` | PASS |
| C6 | Level set to Rec | succeeded | PASS |
| C7 | Phone updated to 425-380-3166 | succeeded | PASS |
| C8 | Refused: a pause from tomorrow is not supported, and there is no paused membership to resume | Same refusals | **FAIL** against the expected "paused then active". Both surfaces behave the same. Product limitation: pauses start immediately. |
| C9 | Game recorded | succeeded, and it shows in `game_stats` | PASS |

### D. Enrolment and packs

| # | AOJ | MCP | Result |
|---|---|---|---|
| D1 | `pack_assign` succeeded; the retry replays | succeeded; same key replays | PASS |
| D2 | Form succeeds; resubmit returns no 409 | n/a | PASS |
| D3 | 0 expiring; low balance: Aria Patel 2/2, Yug Singh 4/8, plus the test packs | Same | PASS (the test packs now also count as low balance) |
| D4 | 3 of 4 left | succeeded | PASS |
| D5 | 4 left | succeeded | PASS |
| D6 | Expiry is 7 days later | succeeded | PASS |
| D7 | Asked for the parent's details and signature | Needs a PNG signature | PASS (nothing created; same outcome) |
| D8 | No pending membership to resend | "no longer pending enrollment" | PASS |

### E. POS and payments

| # | AOJ | MCP | Result |
|---|---|---|---|
| E1 | 6 purchasable products; saved-card families; Frisco connected | `pos_context` | PASS |
| E2 | BALLPARK10, 10%, active | Valid (needs `subtotal_cents`) | PASS after fix |
| E3 | Refunds locked: "awaiting separately approved activation" | Same lock | PASS after fix (AOJ now calls `payment_safety_status`) |
| E4 | No saved card; points to the payment link | Same refusal | PASS |
| E5 | — | — | SKIP: no test family has a saved 4242 card, and card entry is browser-only |
| E6 | — | — | SKIP: depends on E5 |
| E7 | Refund blocked by the billing-safety lock | Refusal: no settled Stripe payment for the pack | PASS (refused on both; nothing refunded). MCP gave a different reason because the test pack has no Stripe payment. |
| E8 | Billing-safety lock | Same lock message | PASS. The ledger records it as `needs_reconciliation` instead of `failed`; see open items. |
| E9 | — | — | SKIP: there is no test sale to send a receipt for (depends on E5) |
| E10 | No subscription to retry (OTC packs) | "No Stripe subscription" | PASS |
| E11 | Billing date: refused (EFT only). Reset failures: succeeded. Waive: not run, because the test customer has no failed payment. | Same | PASS |
| E12 | $0 price: refused (minimum 1 cent). Cancel: succeeded (newest test pack, ends now because it is OTC). | Same refusal; the cancel succeeded on test pack `5ab758e9` | PASS |

### F. Bookings and schedule

| # | AOJ | MCP | Result |
|---|---|---|---|
| F1 | 2 bookings (one no-show added since the reference), Alex Mercer, 10:00 AM CST, 110 open | Same | PASS |
| F2 | 4 session types; 3 locations, America/Chicago | Same | PASS |
| F3 | Dallas 10/10, Frisco 1/1, Plano 2/2; Plano Cage 1 and Cage 2 (HitTrax) | Same | PASS |
| F4 | Roster: 10:00 confirmed, 16:00 no-show | Same | PASS |
| F5 | No cages at Frisco | `resources: []` | PASS |
| F6 | No instructors at Frisco | `[]` | PASS |
| F7 | Plano: Mon–Fri 9–10 PM, Sat 9–3, Sun 9–10 PM | Same | PASS after fix |
| F8 | Booked Tue Dec 22, 3 PM | Booked Wed Dec 23, 15:00; the same key replays | PASS after fix (home location) |
| F9 | Failed: "column t.updated_at does not exist" | Same | **FAIL**: live database trigger defect. Fixed by the new migration. **Re-test after the migration (follow-up): PASS on both surfaces** (cancel succeeded). |
| F10 | Failed: "Attendance was not saved." | With an instructor: "column t.updated_at does not exist" | **FAIL**: same trigger. **Re-test after the migration (follow-up): PASS on both surfaces** (check-in with an instructor and undo succeeded; check-in without an instructor is correctly refused with "Choose the instructor who taught this lesson."). |
| F11 | Cage 2 (HitTrax) assigned | "Cage 1 (HitTrax)" assigned; a wrong name gets a clear refusal | PASS after fix |
| F12 | — | — | SKIP: changes live capacity and cage configuration |

### G. CRM

| # | AOJ | MCP | Result |
|---|---|---|---|
| G1 | Plano; 22 conversations | Same | PASS |
| G2 | Listed 22 contacts, one per conversation | Contacts area data | PASS (same data). The reference says 36; the live database has 22 Plano threads. |
| G3 | 7 stages (New inquiry … Lost) | Pipelines area | PASS |
| G4 | Calendars, forms and reviews | Same data | PASS |
| G5 | — | — | SKIP: published workflows on lead_created send internal SMS to real staff numbers |
| G6 | — | — | SKIP: published stage_changed workflows would message real numbers |
| G7 | — | — | SKIP: would text a real number |
| G8 | Draft "MCP Test" saved and not published | Draft saved and validated | PASS |
| G9 | — | — | SKIP: publishing, enrolling or removing would trigger messaging workflows |
| G10 | — | — | SKIP: published tag_changed workflows message real numbers |
| G11 | — | — | SKIP: lead booking, test send and bulk messaging would reach real contacts |

### H. Retention and follow-ups

| # | AOJ | MCP | Result |
|---|---|---|---|
| H1 | 51 at risk | `get_retention_followup` and the overview agree | PASS |
| H2 | 2 cancellations since Sep 17; 8 all-time | cancelledMemberCount 8 (all-time), with the 90-day figure kept separate | PASS |
| H3 | 5 paused | Same | PASS |
| H4 | Follow-ups listed (51 at risk) | `followups_due` rows | PASS |
| H5 | None sent | Empty queue | PASS |
| H6 | Review-ask tracking: set, then cleared. Renewal reminder sent to helpdesk@. | Review tracking succeeded. The renewal reminder was rate-limited (10-minute limit per recipient after the AOJ send). | PASS after fix. Re-engagement, bulk follow-up, cancellation-reason and exit-interview were skipped: bulk emails could reach real families, and the test packs have no cancellation to record. |

### I. Daily checklist and operations

| # | AOJ | MCP | Result |
|---|---|---|---|
| I1 | Plano, Dec 16: 0 of 1 done | Same | PASS |
| I2 | 5 rules | Same | PASS |
| I3 | 72-hour preview, 2 matches, nothing saved | Same | PASS |
| I4 | Ticked, then unticked | Not run | **Partly run.** The only item is tied to a real lead appointment, and ticking it writes `confirmed_with_family_at` on that booking. The AOJ untick restored it (checked: null). |
| I5 | Regenerated | Regenerated | PASS after fix (was failing with "invalid uuid \"null\"") |
| I6 | Rule turned off, then on | Same; ends enabled | PASS. Note: MCP calls made within 10 minutes of the same AOJ call by the same person replay the AOJ operation, because the derived idempotency key is shared. |

### J. Messaging, announcements, coaches and staff

| # | AOJ | MCP | Result |
|---|---|---|---|
| J1 | No announcements; 3 locations | Same, plus options | PASS |
| J2 | Draft created, then deleted (two category retries first) | Refused "Invalid announcement category." for `general` | PASS (draft only; nothing published). The category error does not list the valid values; see open items. |
| J3 | Email sent to helpdesk@ | succeeded | PASS |
| J4 | — | — | Not run: `coach_message_send` needs a coach user id and a coach thread. Covered by J8, which needs a coach login. |
| J5 | Before the fix, both returned "Forbidden". After it, the tool is admin-only; AOJ sent a plain email reminder to helpdesk@ instead. | "not available to this account" | PASS after fix. Owners cannot send waiver reminders; the Waivers page is admin-only. |
| J6 | 3 locations, America/Chicago; staff presets | Same | PASS |
| J7 | — | — | SKIP: invites send email, and settings affect real use |
| J8 | — | — | SKIP: needs a coach login and a coach-assigned test athlete |

### K. Catalogue, camps, homework, training, settings

| # | AOJ | MCP | Result |
|---|---|---|---|
| K1 | 22 active products | Product list | PASS |
| K2 | BALLPARK10, 10%, active | Same | PASS |
| K3 | None at Frisco | `[]` | PASS |
| K4 | Dallas draft camp "Test", empty roster | `[]` | PASS |
| K5 | 8 session rules | Same | PASS |
| K6 | 10 modules | 10 courses | PASS |
| K7 | $0 product refused (must be sellable or redeemable; price above $0). Promo MCPTEST created, then deactivated. | Same refusal; promo MCPTESTMCP created, then deactivated | PASS |
| K8 | — | — | SKIP: changes live plans, camps, policies and waivers |

### L. HQ and Stripe Connect

| # | AOJ | MCP | Result |
|---|---|---|---|
| L1 | — | — | SKIP: needs an HQ login |
| L2 | — | — | SKIP: HQ writes on live |
| L3 | Frisco refreshed; still connected | succeeded | PASS. An earlier defect is fixed: AOJ had run this sync on all locations while answering a read question. |
| L4 | Plano onboarding link returned | Same | PASS. Disconnect was not run: never disconnect Stripe. |

### M. Agent connection and operations

| # | AOJ | MCP | Result |
|---|---|---|---|
| M1 | Capabilities summary | Owner, full delegation, no limits | PASS |
| M2 | Recent operations, labelled "Ask or jump" | `operation_list` | PASS |
| M3 | With the id: succeeded, `packs.assign` | Same | PASS |
| M4 | Closed the uncertain refund operation | Reconciled the rate-limited reminder; emergency stop "this" stopped 1 connection; revoke succeeded on the spare connection only | **Partly run.** Emergency stop and revoke were run on MCP only, against the spare connection, to protect the live connection. |

### N. Parity checks

| # | Result |
|---|---|
| N1 | PASS: `assistant-mcp-parity.test.cjs` (15/15) checks the tool names and schemas for owner, coach and HQ. |
| N2 | PASS: the reads above return the same data on both surfaces. |
| N3 | PASS: writes record the same operation status, the same record and the same refusal. Exception: E7, where the input differed. |

## Open items (not fixed)

1. **Apply the booking-trigger migration.** It unblocks booking cancel, check-in and no-show for athletes. Post-merge setup pushes it.
2. **"Last month" window (A9).** Decide whether it means the calendar month or the last 30 days.
3. **Cut-off answer (A10).** The AOJ answer stopped after "three pack-related pages".
4. **Future-dated pauses (C8)** are not supported.
5. **Ledger status for definite refusals.** HTTP 503 (billing-safety lock) and 429 (rate limit) from non-replay-safe tools are recorded as `needs_reconciliation`, even though nothing happened.
6. **Announcement category error.** `announcement_save` rejects `general` without listing the valid categories.
7. **Server log error.** `getMemberDetail` logs "coaching_measurements.distance_ft does not exist".
8. **Shared idempotency key (I6).** The derived key is shared across surfaces for the same person for 10 minutes, so the same call from MCP replays the AOJ operation.
9. **Reward redemptions.** `reward_fulfill` uses an admin-only action, so it likely refuses owners in the same way the waiver tools did. Not tested.

## Leftovers (test data, not deleted)

- Test family `76a2ee20…` (helpdesk@) and test athlete `8149107e…`:
  - home location Plano;
  - competition level Rec;
  - one game-stat row;
  - parent phone 425-380-3166.
- 4 test "4-Pack: Private Lesson — 60 min" packs at $0. One was cancelled in E12, and one is the pre-fix duplicate.
- 2 confirmed test bookings that cannot be cancelled until the migration lands:
  - `4a210b38…` (Dec 22, 3 PM, Cage 2);
  - `0dd617af…` (Dec 23, 3 PM, Cage 1).
- Promo codes MCPTEST and MCPTESTMCP, both inactive.
- CRM workflow drafts "MCP Test" and "MCP Test (MCP draft)" (unpublished).
- Agent operations from this run.
- The client "Acceptance run (test)" and its spare connection (revoked).
- Emails sent to helpdesk@ only: J3, H6 and the J5 reminder.

## Follow-up fixes (same day)

| Open item | Outcome |
|---|---|
| 1. Booking-trigger migration | Applied to the shared database and recorded in the migration history. F9 and F10 re-run on Ask or jump and on a temporary MCP header-token connection (revoked afterwards) against fresh bookings for the test athlete: cancel, check-in with an instructor and undo all succeeded. All test bookings for the test athlete are now cancelled, including `4a210b38…` and `0dd617af…`. |
| 5. Ledger status for definite refusals | Responses that say nothing was done (`rateLimited: true` from the shared rate limiter, or `notPerformed: true` on the billing-safety lock and missing-provider refusals for payment, transaction and pack refunds) are now recorded as `failed` with the server's reason. Other 5xx/429 responses and thrown errors from non-replay-safe tools still become `needs_reconciliation`. Covered by unit tests; not re-run live. |
| 6. Announcement category error | `announcement_save` lists the categories (`announcement`, `location_update`, `news`, `camp`) as an enum, and the error names the valid values. |
| 7. Server log error | Member detail no longer selects `coaching_measurements.distance_ft` (the table records exit velocity only). |
| 2. "Last month" window (A9) | The owner confirmed "last month" means the previous calendar month (Nov 1–30 when today is in December). Ask or jump's instructions now give the exact dates for that month, tell it never to use the last 30 days for it, and require the reply to state the window. MCP tools are unchanged; external agents pass explicit `from`/`to` dates. |
| 3. Cut-off answer (A10) | Ask or jump's instructions require every list item in the answer text (links never replace items, never end on a colon). If the model's final answer still ends on a colon, or it stops without a final answer, it is asked once more for the complete answer (at most twice). Covered by `assistant-mcp-parity.test.cjs`. |
| 8. Shared idempotency key (I6) | Derived keys include the connection (grant), so a repeat on the same connection still replays, while the same call on Ask or jump and then on MCP runs as two operations. Explicit `idempotencyKey` values are unchanged. |

Still open: `crm_sales_opportunity_emit_stage_changed` also sorts `crm_threads` by the missing `updated_at` column (family contacts only), so moving such an opportunity's stage would fail the same way.
