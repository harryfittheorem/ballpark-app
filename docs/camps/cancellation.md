# Cancelling a booked camp

Owners and location admins cancel from **Camps & Clinics** or Ask or jump, after one confirmation.

- Sales stop, the camp is archived and marked cancelled, and upcoming days release their cages. Upcoming roster bookings are cancelled; families see them as "Cancelled" in their booking history. Past days, attendance, enrollments and payment records stay.
- Nothing is refunded. **Refunds & family notice** on the camp lists each family, what they paid and what has been refunded (our payment and refund records, plus a read-only Stripe check).
- Nothing is sent. The draft notice opens in the bulk message composer, which skips opted-out families and needs its own send confirmation. CRM workflows are not started by these booking cancellations.
- Unfinished checkouts are closed in Stripe where possible. A payment that completes anyway cannot enroll and appears on the refund list.

## Database update: installed on the shared database 2026-12-22

`isolated/camp-cancellation.sql` is deliberately outside `supabase/migrations` because billing-safety holds normal migrations. With the owner's approval that one file was installed; no pending migration was pushed and `billing-safety.pending` is untouched. Verified afterwards: the table, three functions and one read policy were added, migration history and record counts were unchanged, row security is on, only signed-in staff can call `cancel_camp`, and the API sees the new objects. No camp was cancelled on the shared database.

It amends three live booking trigger functions in place (previous definitions: `isolated/camp-cancellation.previous.sql`). A later migration that redefines `guard_camp_booking` turns cancellation off again until the file is re-run. Any other database needs the file too; without it both places say cancellation isn't turned on.

Not tested: signed-in pages against real data, Stripe test mode and a real email send. The portal changes reach the published app only when it is published.

## Tests

`python3 scripts/test-scheduling.py` (database, disposable cluster), and in `portal/`: `node --test tests/camp-cancellation.test.cjs tests/ask-confirmations.test.cjs`.
