# Acceptance record: messages and confirmations (2026-12-22)

**How it was tested.** The table below: automated tests with invented records, the real server code, and simulated Stripe, email, SMS and AI replies. No customer was charged, texted or emailed. Ids in that table are from a simulated run, not real operations. The later [signed-in run](#signed-in-run-with-real-test-accounts-2026-12-22) used real test accounts.
C = `portal/tests/ask-confirmations.test.cjs`, U = `ask-ui.test.cjs`, H = `assistant-history.test.cjs`, S = `agent-confirmations-sql.test.cjs` (all under `portal/tests`).

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Plano instructor, Frisco | Pass (simulated) | C "acceptance 1 and 3" |
| 2 | New question from a stale tab | Pass | U "acceptance 2, 4, 9"; H (409 and repeated-request checks) |
| 3 | Staff/instructor asks for revenue | Pass (simulated) | C "acceptance 1 and 3" |
| 4 | Expired session | Pass | U; also a live unauthenticated call to the dev portal returned the catalog message and `/login` link |
| 5 | Unknown player, several matches | Pass (simulated) | C "acceptance 5" |
| 6 | Full slot, no credits | Pass (simulated) | C "acceptance 6" |
| 7 | Payment and messaging refusals | Pass (simulated) | C "acceptance 7", "a declined card…", catalog mapping test |
| 8 | Timeout after a write starts | Pass (simulated) | C "acceptance 8"; H stalled-turn check |
| 9 | Rate limit, model failure | Pass (simulated) | C "acceptance 9"; U |
| 10 | Critical actions, one card | Pass (simulated) | C "every confirm-list action…", "acceptance 10"; confirmation `5e262368…` ran once |
| 11 | Double tap, two tabs | Pass (simulated) | C "acceptance 11", confirmation `7f99d29a…`: one write; S: only the first claim wins on real PostgreSQL |
| 12 | Past 10 minutes | Pass (clock moved) | C "acceptance 12", confirmation `bcd783ba…` expired |
| 13 | Amount or access changed | Pass (simulated) | C "acceptance 13" |
| 14 | Routine work immediate, late cancel asks | Pass (simulated) | C "acceptance 14" |
| 15 | External agents | Pass (simulated) | C "acceptance 15" |
| 16 | Mobile Ask | Pass (simulated and preview) | C "acceptance 16"; `tests/owner-v2/phase3.spec.ts` in Chromium |
| 17 | Tool counts | Pass: HQ 163, owner 154, admin 117, staff 28, instructor 11 | C "tool counts per role are unchanged"; `agent-delegation` 47/47 |
| 18 | Keyboard and screen reader | Keyboard pass; screen reader partly | Real component in Chromium with simulated replies: tab order, visible focus, labels, one confirm on double Enter, focus stays in the dialog. Roles and names were read from the accessibility tree; no actual screen reader was used |

## Storage on the shared database
With the owner's approval, only `isolated/agent-confirmations.sql` was applied on 2026-12-22 (tables 195 to 196; policies, functions and migration history unchanged). Verified: row security on, no access for signed-in or anonymous users, service role can read, a claim works once inside a rolled-back transaction, and no rows remain. `billing-safety.pending` is untouched.

## Signed-in run with real test accounts (2026-12-22)
Run in the workspace portal against the shared database, with real AI replies and Stripe test mode (`livemode: false`). It used the `mcp.*@ballpark.test` accounts and temporary "MCP Test Do Not Bill" families. Receipts went to Resend's test address (`delivered+…@resend.dev`); no real customer was charged or contacted. Ids are the first part of the confirmation id.

| Check | Result | Evidence |
| --- | --- | --- |
| Owner: charge, decline | Pass | $1.00 at Frisco showed one card and no order. "Don't do it" (`c09b17ea`): no order, no charge |
| Owner: reopen | Pass | A new browser session restored the open card with working buttons; later, the declined and "Done" cards with no buttons |
| Owner: double tap | Pass, with one finding | The same card (`e83d9862`) double-tapped in two tabs at once: one order, one payment row, one PaymentIntent (`pi_3UpQUjJT809jN8jV1ImhFVGH`) |
| Owner: card declined by Stripe | Pass | Test card 0341 (`aeee9462`): "Payment declined", "Nothing was charged", no payment row |
| Admin (Plano) | Pass | Cancelled a test pack, one card (`0d385874`), ran once. A Frisco charge was refused with no card |
| Staff (Plano) | Pass | A booking ran at once. Its late cancel showed the credit warning (`84bcfde6`), ran once, and the credit stayed used. A charge was refused by role |
| Instructor (Plano) | Pass | Has no critical tools. A cancellation was refused by role and no confirmation was stored |
| External agent | Pass | Real OAuth consent and token. Changed amount refused; decline changed nothing; two simultaneous confirmations (`7567ecea`) made one $1.20 charge; a later repeat returned the saved result. Connection revoked |
| Phone app | Pass in a phone-sized browser, not on a phone | Web export of the app, signed in: one decline, then one $1.30 charge from a double tap (`7cc6220c`). The browser's cross-origin check was switched off, because native apps have none. The owner chose this instead of a physical phone |
| Refund on the shared database | Locked, refused cleanly | The assistant said refunds are locked. No card, no adjustment, nothing refunded in Stripe |
| Refund card, outside the shared database | Pass, not signed in | The real confirmation and refund code, a throwaway PostgreSQL with `supabase/operations/billing-safety.sql`, a scripted AI reply and a stand-in owner session. A real $1.00 Stripe test payment: decline refunded nothing; a double tap made one refund (`re_3UpQctJ6oe1KFrG91uRiIaFY`); a later tap returned the saved result |

**Refunds are still not proven for a signed-in person.** The owner kept the Billing Safety lock on this date. After activation, repeat the refund as the signed-in owner.

**Finding.** When two tabs, or two agent calls, confirm at the same moment, the one that loses says "Result not confirmed… It may already be done" while the first is still running. Nothing runs twice and reopening the conversation shows "Done", but the message stays on screen until then.

**Cleanup.** Test orders, payment rows, three test families and the Stripe test customers were removed. One family, its cancelled booking and its closed pack remain because booking-credit audit rows cannot be deleted. The nine confirmation rows and their operations were kept as evidence; their stored arguments are cleared.

## Not tested
- A signed-in refund on the shared database (locked, see above).
- Real SMS, or email to a real inbox.
- An installed iOS or Android build, and a real screen reader such as VoiceOver or NVDA.
- The live cause of double submissions. The logged 409 reason will show it.

## Card lookups against the real database
Review found that the booking-cancel card read `booking_credit_debits`, which the server key may not read, so every cancellation would have failed live. It now decides from the booking and the player's plans. All 63 table and column lookups recorded from the tests were then run against the shared database (zero rows read) and succeeded. The test stub now refuses private tables, and S checks the same privileges on real PostgreSQL.

## Known limits
- The exact credit record is private to the database, so a booking-cancel card says "If it used a session credit…". It can appear when a session-counted plan could have paid for the booking even if it did not.
- The server cannot prove a person approved an external agent's second call.
- These failures existed before this work and are unchanged: `navigation` 5, `membership-pause` 4, `theme-tokens` 2, `members-billing` 1, `public-booking` 1, `crm-ai-knowledge-contacts` 6, `crm` 3, `crm-voice-ledger` 1, `crm-calling-ledger` 1.
