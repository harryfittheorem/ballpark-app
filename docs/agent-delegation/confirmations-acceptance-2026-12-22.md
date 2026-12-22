# Acceptance record: messages and confirmations (2026-12-22)

**How it was tested.** Automated tests with invented records, the real server code, and simulated Stripe, email, SMS and AI replies. No customer was charged, texted or emailed. Ids below are from a simulated run, not real operations.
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

## Not tested
- Signed-in pages, and a full card-to-result run, against the shared database with real test accounts.
- Live AI wording, real Stripe test mode, real SMS or email.
- A real phone build, and a real screen reader such as VoiceOver or NVDA.
- The live cause of double submissions. The logged 409 reason will show it.

## Card lookups against the real database
Review found that the booking-cancel card read `booking_credit_debits`, which the server key may not read, so every cancellation would have failed live. It now decides from the booking and the player's plans. All 63 table and column lookups recorded from the tests were then run against the shared database (zero rows read) and succeeded. The test stub now refuses private tables, and S checks the same privileges on real PostgreSQL.

## Known limits
- The exact credit record is private to the database, so a booking-cancel card says "If it used a session credit…". It can appear when a session-counted plan could have paid for the booking even if it did not.
- The server cannot prove a person approved an external agent's second call.
- A camp with registrations shows a card, but the current database function still refuses to archive it.
- These failures existed before this work and are unchanged: `navigation` 5, `membership-pause` 4, `theme-tokens` 2, `members-billing` 1, `public-booking` 1, `crm-ai-knowledge-contacts` 6, `crm` 3, `crm-voice-ledger` 1, `crm-calling-ledger` 1.
