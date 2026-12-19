# Scenarios that are still not automated

Catalog after batches 2A and 2B: 41 automated, 26 manual, 9 gap.

These rows stay unautomated because the product path is incomplete, blocked by policy, needs a live clock or daily job, or the current spec only covers a related page smoke.

## Gap rows

| Id | Why it stays a gap |
| --- | --- |
| BILL-12 | Spec runs. Catalog expected result is still the known kiosk decline gap until the product is confirmed fixed. |
| BILL-23 | Spec runs when `REGRESSION_SINGLE_CHARGE_DEPLOYED=true`. Catalog stays gap until the double-collection protection is the default product behavior. |
| BILL-27 | Spec runs. Refund recording depends on `REGRESSION_BILLING_SAFETY_DEPLOYED`. |
| BILL-28 | Spec runs with BILL-27. Dispute recording depends on the same deploy flag. |
| BILL-29 | Waive is refused on purpose. A passing test would have to assert the refusal, not a successful waive. |
| BILL-33 | Upgrade or downgrade only emails admin. No Stripe change, proration, or downgrade. |
| CHECKIN-02 | Coach attendance write is not covered by a dedicated regression yet. The coach sessions page smoke is extra coverage only. |
| PACK-01 | `/owner/expiring-packs` smoke exists. The catalog expected result requires a named pack with remaining credits. |
| REPORT-02 | `/owner/coach-hours` smoke exists. The catalog expected result requires a completed session row and CSV contents. |

## Manual billing rows

| Id | Why it stays manual |
| --- | --- |
| BILL-03 | Coach mobile enrollment with a card. Needs the coach app payment sheet. |
| BILL-04 | Split deposit and later balance. |
| BILL-05 | Deferred charge date and scheduled-payment email. |
| BILL-06 | Monthly plan with a future first charge. |
| BILL-07 | POS sale, stock, and branded receipt. Page smoke is not the charge. |
| BILL-08 | Paid camp sales are switched off. |
| BILL-09 | Reward store purchase on the Earn tab. |
| BILL-11 | First monthly decline on mobile. |
| BILL-13 | 3DS challenge on a pack. |
| BILL-14 | 3DS on the first monthly charge. |
| BILL-15 | Renewal needs a Stripe test clock advanced one month. |
| BILL-16 | Failed renewal retries need a test clock and card 0341. |
| BILL-17 | Automatic pause needs the daily pause job. |
| BILL-19 | Recovery after a new card. |
| BILL-20 | Staff reset of the failure count. |
| BILL-24 | Reschedule or cancel a scheduled charge. |
| BILL-30 | Pause and resume for 7–90 days. |
| BILL-31 | Owner cancel now or on a date. |
| BILL-32 | Member cancel with 30-day notice. |
| BILL-34 | Change billing date or card. |
| BILL-35 | Staff assigns a pack with no charge. |
| BILL-36 | Pack credits and expiry. |
| BILL-37 | Money lands in the gym Stripe account. Read-only Connect check; Frisco Connect settings are not changed. |
| BILL-40 | Ledger match after charges. |
| BILL-41 | Billing safety lock. Related unit test exists; the live lock check is still manual. |
| BILL-42 | Receipts across flows. |
