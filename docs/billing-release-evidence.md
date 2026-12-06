# Billing safety: gated release evidence

Date: 2026-12-06. **Cutover status: NO GO.**

This is source implementation and isolated-fixture evidence, not activation
approval or a claim that the shared environment is safe to replace Mindbody.
No shared SQL, function deploy, scheduler change, provider authorization,
production setting, payment credential migration, live charge, live refund,
Mindbody cancellation or cutover was performed.

## Release contract and supported topology

Keep the existing Connect architecture. Membership enrollment, subscriptions
and scheduled balances use **direct charges on location-owned Express Connect
accounts**, created by Account Links onboarding, not OAuth attachment of an
arbitrary standalone merchant. Each billing agreement freezes tenant, family,
membership, original location, connected account and connected customer.
One family's merchant customer is reused across siblings; different merchants
are never treated as sharing customers or credentials.

The existing product-store path is different: platform-owned PaymentIntents,
`on_behalf_of`, application fee and `transfer_data.destination` (destination
charges). This deliverable does not convert that architecture to direct
membership charges or certify store accounting/refunds as membership billing.
Do not use a platform store customer as a connected membership customer.
Store operations must remain outside the Mindbody billing pilot.

Legacy rows are **not** backfilled from a family's mutable primary location.
Existing subscriptions, invoices, customers, payment history and balances need
provider-verified merchant provenance before adoption. Unbound scheduled rows
are detected and blocked. A family's location change with an agreement is
explicitly blocked pending merchant review, rather than silently moving
billing. Account swaps with local billing dependencies are blocked by database
guards even when attempted outside the Connect screen.

## Implementation and evidence matrix

| Area | Implemented | Fresh evidence | Not yet proven |
|---|---|---|---|
| Scheduled collection | Atomic `SKIP LOCKED` claim, five-minute fenced lease, stable obligation, single unconfirmed intent persisted before confirmation | Six concurrent PostgreSQL clients receive one claim; lost create/confirm responses, database failures and key expiry exercised | Hosted Stripe + actual shared schema under approved activation |
| Unknown outcomes | Existing PaymentIntent retrieval, no replacement intent; 20-hour create replay ceiling, eight worker claims maximum; requires-action/declines stop automatic collection | Provider simulations verify one collection and no new POST after replay window | Production recovery queue and approved operational ownership |
| Ledger repair | Provider-confirmed cash repair, merchant identity uniqueness, immutable gross payment, resolution record, repeated reconciliation | Actual SQL repair repeated; provider simulations replay missing ledger without new charge | Historic duplicate audit and exact shared triggers |
| Merchant ownership | Agreement/customer binding before new enrollment intents; immutable origin; fail-closed card setup; original account cancellation; location/account guards | SQL tenant/account/location checks; real handler fixture cancellation/card setup | Verified legacy adoption and location-specific mapping |
| Disconnect | Verified owner/admin session, provider subscription/invoice/history checks, atomic local dependency check, conservative block | SQL dependency and account-change checks | Account dashboard/manual deauthorization remains outside app guarantees |
| Refunds | Owner-authorized payment action, explicit cents/reason/confirmation, durable retry UUID, serialized local amount reservation, provider remaining-amount check, original connected routing | Partial/full, lost response, cross-tenant, amount overflow and replay in fixtures | Stripe-hosted refund settlement, asynchronous refund failure delivery |
| Adjustments | Separate refund/dispute rows, current-provider-state webhook reads, original payment retained, fee/net inputs distinct | Duplicate/out-of-order refunds/disputes and signed renewal replay | Hosted dispute delivery, actual fee/royalty reimbursement policy |
| Invoice resolution | Unsafe local waiver removed; void/write-off/credit requests blocked with explanation | Actual handler returns 409 without ledger/provider changes | Financial policies and separately approved provider operations |
| Existing lifecycle | Existing first-invoice confirmation and recovery retained; signed renewal replay uses current invoice/subscription; cancellation checks verified JWT claims | Existing staff-enrollment suite, renewal/cancellation/card-setup fixture tests | Native PaymentSheet, hosted 3DS, real renewal cycle, email/push delivery |
| Staff UI | Billing adjustment audit, refund confirmation, same-request retry, bounded reconciliation evidence | One synthetic browser pass recorded separately below | Signed-in portal against the approved billing schema |

Reproducible local checks:

```sh
npm run test:billing-safety
npm run test:staff-enrollment
npm --prefix portal run typecheck
git diff --check
```

The PostgreSQL test loads `tests/fixtures/billing-schema.sql` into an ephemeral
Unix-socket-only cluster, then executes the **actual** proposed SQL. It does
not prove compatibility with all historical shared migrations or triggers.
Provider I/O is synthetic; no test in these commands accesses Stripe or shared
Supabase. Existing enrollment tests run with the safety feature off and prove
the staged rollout preserves the existing flow; additional handler fixtures
exercise the safety-enabled renewal, card setup and cancellation path.

### Browser acceptance

`scripts/billing-browser-rehearsal.cjs` bundles the actual BillingSafetyPanel,
owner payment handlers and shared protocol with synthetic database/provider
fixtures. It uses the existing mockup sandbox's esbuild dependency; it does
not import secrets or any shared database client. It is a standalone test
server, not a public authentication bypass or a portal route.

The browser checks cover explicit partial refund confirmation, uncertain
response retry after reload, over-refund rejection and read/repair-only
reconciliation. This verifies component/handler wiring, not Supabase auth,
hosted Stripe settlement or native payment screens. Browser result is appended
after the single acceptance pass; do not infer success from this test plan.

**2026-12-06 result:** the single browser pass succeeded: $40 and $20 partial
refunds, native confirmation, lost-response retry after reload, exactly two
provider refund calls, one original $100 paid entry, $60 refunded total, and
409 rejection of an additional $50 refund. Reconciliation created no charges.
The browser detected a malformed synthetic charge linkage and correctly
recorded a blocked mismatch. After correcting only that fixture, an API replay
examined/reconciled the same collection with zero mismatches and still exactly
one payment creation/confirmation. No second browser pass was run.

Final automated results: **16 billing safety checks and 34 existing enrollment
checks passed**; portal TypeScript and whitespace checks passed. These results
do not certify hosted Stripe or the signed-in, shared-schema portal.

The PostgreSQL regression also covers PaymentIntent-first and invoice-first
receipt delivery, repeats and eight simultaneous mixed deliveries. Each leaves
exactly one paid cash entry with both provider identities. Verified reconciliation
may fill a missing provider link without altering gross cash, status or an
established identity. Independent merchant-scoped paid-PI and paid-invoice unique
indexes prevent duplicates even if a caller uses a different ledger key. When
safety is enabled the legacy invoice handler cannot insert another cash receipt.

## Obligation and reconciliation rules

- A scheduled obligation's amount, currency, membership and merchant identity
  cannot be edited after processing begins. Current enrollment supports one
  deferred/balance obligation per membership. Duplicate legacy schedules fail
  schema activation rather than silently deleting debt.
- Intent creation never confirms a card. A failed identity-persistence write
  cannot trigger confirmation. If Stripe accepted confirmation but a local
  commit/response was lost, retrieve the same intent and repair, never create
  a replacement. After Stripe's safe idempotency window, missing identity
  requires investigation; old keys are not treated as permanent guarantees.
- Only USD positive, verified Stripe cash receipts enter the paid ledger.
  Credit-only, out-of-band paid or zero-value invoices are not invented as
  cash. They require explicit finance classification.
- Repair is scoped to an authenticated owner's tenant and selected agreement.
  PaymentIntent metadata, provider customer, amount, charge linkage and merchant
  must agree. Subscription invoice scans recover renewals whose intents lack
  membership metadata. All provider list cursors are exhausted.
- Adjustment webhooks fetch current provider state, preserving pending/final
  refund and dispute records. Missing original cash entries cause a retryable
  response, not an acknowledged dropped adjustment.
- Recovered paid invoices cannot be regressed by stale failed events. Previous
  invoices may repair history but do not overwrite the latest billing cycle.
  Cancelled/manual-paused membership access is not reactivated by paid replay.
- A blocked/unknown/exhausted worker or detected mismatch requires a scoped
  reconciliation record. Reservations for unknown refunds remain counted
  against available amount. Never issue a new refund UUID to bypass uncertainty.
- No general automatic decline retries were introduced. Required customer
  authentication is not a retryable off-session decline. The separately drafted
  scheduled retry UI is not implemented here.

## Financial rules: explicit gates, not guessed defaults

| Operation | Meaning / current rule |
|---|---|
| Refund | Returns previously collected cash, not an invoice balance waiver. Authorized owner chooses exact amount/reason and confirms entitlement. Cannot exceed paid less reserved refunds or Stripe's remaining charge balance. Disputes block new app refunds. |
| Void | Ends a collectible invoice under provider rules. Blocked until business policy and state handling are approved. |
| Write-off / uncollectible | Bad-debt classification is not proof that collection/retries stopped. Blocked; no failed-attempt row may merely be hidden. |
| Credit | Reduces an invoice or creates customer credit; not cash collected or a refund. Blocked pending allocation/tax/recognition rules. |
| Fees, royalties, transfers | Refund requests do not silently refund application fees or reverse royalty treatment. Automatic reimbursement remains unapproved. Provider fee/net observations are separate raw inputs, not an entitlement policy. |
| Dispute | Preserves original gross, appends current dispute state/amount. Lost/won and refund are different economic events. Finance decides treatment. |

Gross collection comes from original paid `payment_events`; adjustments come
from `billing_adjustments`; original fee/net/charge balance transaction
observations come from `billing_provider_inputs`. Null fee/net means unknown,
not zero. A charge balance transaction's net is **not** a bank payout. Payouts,
refund/dispute balance transactions, credits and recognition need independent
reporting reconciliation. Do not subtract refunds from gross and call that a
Stripe payout.

## Environment activation checklist — separate approval required

1. Keep `supabase/release-approvals/billing-safety.pending` in place. The
   post-merge script stops before remote operations while this marker exists.
   Keep the unrelated CRM lock unchanged. Never run blanket pushes or the
   post-merge script to test this work.
2. Confirm the exact target and shared schema history with an owner. Review
   `supabase/operations/billing-safety.sql` against actual columns, RLS,
   grants, triggers and duplicate records in an approved isolated full-schema
   clone. Do not promote it to automatic migrations or apply it to shared
   infrastructure by implication.
3. Inventory merchant/subscription/customer/invoice identities and duplicate
   schedules/payments. Prove each legacy mapping from provider evidence.
   Document approval and exceptions; do not infer ownership from current family
   location or a reused bare Stripe ID. No bulk legacy adoption is included.
4. Verify actual Express connected-account `card_payments=active`,
   `charges_enabled`, `payouts_enabled`, intended currency and customer ownership.
   Historical onboarding status is not readiness.
5. In a Stripe-hosted **test-mode** account using synthetic customers only,
   repeat create/confirm lost responses, concurrency, decline, 3DS, renewal,
   partial/pending/failed refunds and out-of-order webhook delivery. Record
   provider request/event IDs in access-controlled evidence, never credentials.
   Fixture results here are not a substitute.
6. Separately approve exact additive schema activation, legacy-adoption process,
   portal rollout and specific function deployments. Enable
   `BILLING_SAFETY_ENABLED=true` consistently in the portal and relevant Edge
   Functions only as part of that reviewed activation. A mixed legacy/new
   worker deployment is forbidden.
7. Verify webhook URL/signature secret/event subscriptions, delivery retries and
   `verify_jwt=false` for the Stripe webhook after deployment. Include refund,
   charge-refunded and dispute events. Measure reconciliation lag; unresolved
   event 503s are stop conditions, not healthy ignored events.
8. Inspect current `cron.job` and `cron.job_run_details` before scheduler work.
   Current source **already attempts registration** in
   `20260708000002_activate_with_scheduled_charge_rpc.sql`; do not assume that
   historical registration succeeded or is absent. No remote cron inspection
   or registration occurred here. Scheduler activation remains the separate
   scheduled-charge activation draft. Require no overlapping legacy workers.
9. Agree who reviews unknown/exhausted obligations, pending refunds, unmatched
   provider events and stale reconciliation daily, with response deadlines,
   exception escalation and cash-receipt comparison.

## Pilot go/no-go order

All remain gates; the separate drafts are neither accepted dependencies nor
completion evidence.

1. **Portability discovery alongside safety:** confirm source/destination
   processor and merchant, authorization continuity and provider evidence.
   No-card-re-entry is required, not assumed. Keep Mindbody authoritative until
   a member-level verified handoff.
2. **Safety:** at-most-one collectible obligation, lost-response recovery,
   immutable merchant provenance, correct adjustments, no unresolved
   discrepancies. Hosted sandbox and shared-schema acceptance above must pass.
3. **Reporting:** use the existing finance/package reporting draft. Reconcile
   collected today, due today, failed/unpaid obligations, MTD collected cash,
   eligible scheduled collections and projected month-end. Projection means
   collected cash plus eligible future collections, never MRR/speculative sales.
   Disclose unknown inputs and missing history.
4. **Operations:** existing upcoming/past balances, parent membership visibility
   after failure and invoice-PDF drafts remain separate. Scheduler activation
   requires separate approval and verified configuration.
5. **Isolated migration rehearsal:** compare member counts/balances/recurring
   amounts/renewal dates/discounts/pauses/cancellations/historical payments and
   merchant mappings, with provenance-based rollback and no overlapping
   authoritative billing. Record location-specific exceptions.
6. **Separately approved pilot:** only after all preceding gates. Require one
   reconciled real billing cycle, decline/recovery evidence, daily reconciliation,
   support and rollback approval before expanding. No network-wide date or early
   Mindbody cancellation is promised.
