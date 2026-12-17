# Shared booking credit release

Applied, not queued, on `exjcwvvglthnxerzpukw` after owner approval of the missing prerequisite. Only `20261226000000_member_booking_entitlement_gate` and `20261228000000_booking_credit_debits` were executed, in that order, in one transaction with their history inserts. No bulk push, release marker edits, unrelated history repairs or customer changes. Both versions are recorded; do not replay on merge. The unrelated history gaps still require separate review before any bulk push.

Preflight found the existing `expires_at` column, authorization wrapper with row lock, staff/customer debit calls, cancellation and attendance guards, points constraints and booking observers. The evaluator and ledger were absent. Saved the six prior function definitions and checked their source hashes before replacement. Read-only verification after commit found exactly two added migration records and no removals, matching SQL checksums, all eight expected function bodies, definer/search paths, unchanged surrounding trigger functions, private restore and evaluator, ledger RLS, booking primary key and both foreign keys. No application role has direct ledger grants.

## Isolated evidence

`bash docs/agent-delegation/rehearsal/test-booking.sh` uses disposable PostgreSQL fixtures, not a full copy of shared CRM or scheduling. Also rehearsed the combined transaction over the saved prior definitions. Staff OTC 4 → 3 → 4 with newer pack unchanged; guest and primary each restore one independently. Two concurrent sessions produced one restore, one already-cancelled response and one cancellation audit. Covered retries, unlinked bookings, late overrides, completed, no-show, attendance undo, expired packs and same/changed EFT weeks. Rollback retained the restored debit. `cd portal && node --test tests/booking-entitlement-gate.test.cjs` passed four tests.

## Emergency rollback (not applied)

Suspend booking, cancellation and attendance writes. Confirm target and compare all eight functions against the released definitions; stop on later changes. Take a protected database backup. With separate authorization, execute `rehearsal/rollback-booking-credit.sql` as the migration owner in a new session with stop-on-error. It restores the prior functions, grants and expiry comment and removes the two new gate functions, **not** the ledger, expiry column or migration history. Verify prior definitions and grants, and compare ledger counts against backup. This reverts entitlement enforcement and automatic restoration; keep writes suspended until compatible clients and a reviewed forward fix are ready. Record rollback as a new migration, never delete applied versions or recreate the existing ledger.

## Published checks pending

No publishing or live bookings. Separately verify signed-in staff and family flows, cancellation response and displayed balances on approved test accounts. No backfill for bookings without debit evidence.
