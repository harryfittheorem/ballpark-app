# Pre-demo checks: shared MCP and Ask or jump

These are **local fixture results**, not evidence of a deployed change. Both callers continue to use the role-based registry, delegated handlers and operation ledger. No shared migration, deployment, provider activation, real outreach, customer change or real payment was performed. Billing Safety and refunds remain locked.

## Reproduce from the project root

- `npm --prefix portal run test:agent` — 83 passed. Includes both entry points with a scripted model, real route code with isolated dependencies, simulated CRM email, and cancellation function code with fixture responses.
- `cd portal && node --test tests/{pos,owner-figures,booking-entitlement-gate,crm-meta-lead-ads}.test.cjs` — 37 passed.
- `bash docs/agent-delegation/rehearsal/test-booking.sh` — passed. Uses a new disposable PostgreSQL cluster on a private socket and minimal fixture tables. Requires PostgreSQL binaries and a non-root user. Does not use the project database.
- `npm --prefix portal run typecheck` and `npm --prefix portal run build` (isolated `.next-build`) — both passed. The first build uncovered a browser import of server-only hashing via the Facebook form status helper. The helper now lives in a client-safe module.

## What the tests establish

| Area | Local result and limits |
|---|---|
| Booking | The staff override previously dropped the policy response and the restoration lookup could choose the newest pack. With the **rehearsal SQL** a new staff booking debited 4 → 3 and a timely cancellation returned 4 on the original pack even after another pack appeared. A repeat, still-booked, late, completed, no-show and expired scenarios did not restore. An undo was simulated by reverting attendance to confirmed; only subsequent timely cancellation released the credit. The route returns `credit_restored` and `sessionsRemaining`. |
| Attendance | Exactly 24 hours ahead reached the attendance RPC. One millisecond more returned 422 before the RPC. |
| POS | The $1 fixture used the scoped family address, linked a paid event, exposed its ID and card details, recorded the receipt timestamp and did not repeat the charge or email on replay. A rejected email left payment successful with an error. Resend worked on a linked order with missing receipt address. Revenue reads email and card from the linked order rather than nonexistent event columns. Custom `other` stays on the line; the constrained ledger bucket remains `misc` and the report surfaces `OTHER`. |
| Memberships | No-card and active activation, deferred OTC cancellation and cancelled/paid-up retries refused before payment. Draft, zero-balance and mismatched invoices did not reach payment. A verified outstanding invoice reached only the existing invoice pay action. Deferred EFT tests checked the Stripe request and persisted dates for both date and period-end using a provider double. |
| CRM | All nine nested inputs publish types. Tag add/remove produced scoped `tag_update` payloads; email accepted array/HTML and single address/text through the preview handler. Missing opportunity age refused. The STOP fixture returned in **1.04 ms** with no POST; identical replay did not retry. An accepted outbox write reported queued, not delivered. This measures the local ledger and policy branch, not a remote worker or model. The original 139-second delay was not reproduced. |
| Waivers | Full owner discovery returned 152 tools. Owner/admin handler fixtures allowed publishing and reminders, coach fixtures refused, and read-only grants did not list those actions. The current tenant waiver uses the heading or a version label when untitled. |
| Reporting | Same snapshot: 1,002 active rows gave 1,001 distinct athletes in both reports. Paused and other-tenant data excluded. Historical cohort logic unchanged. Overview returned only the authorized tenant’s locations with scope `all locations`. Catalog route filters by tenant and active status, not recurring type. |
| Assistant and refunds | Scripted direct writes used the same ledger and dispatch in both paths, including tag and deferred cancellation. Copy and both mode-neutral lock sites checked in source. No signed-in visual check. |

## Pending checks before relying on this in a demo

1. No authorized signed-in deployed session or verified shared-schema comparison was available. Compare current RPCs and columns read-only before considering promotion. `rehearsal/booking-credit.sql` is **outside automatic migrations** and requires separate approval after the entitlement gate. Only newly recorded debits have proven pack identity. No historical repair is included. Do not infer the original pack from the latest active membership.
2. The subscription cancellation Edge Function needs separate rollout. Local portal builds do not deploy it. Recheck both scheduling modes, the saved-card subscription guard, and the refusal paths on verified test infrastructure.
3. The designated family, connected merchant test mode and controlled recipient were not independently verified. No Stripe or email provider was called. Confirm the order, linked transaction, receipt inbox and explicit resend only in an approved test environment. A paid order missing its ledger link needs reconciliation, not a fresh charge.
4. With authorized test accounts, verify deployed discovery, waiver and enrollment IDs, counts and locations, test-contact tag state and messaging latency, then inspect the signed-in launcher and thread. Do not use live outreach to validate policy holds.
