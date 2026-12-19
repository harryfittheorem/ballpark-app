# Scenarios that are still not automated

Catalog after this pass: 58 automated, 12 manual, 6 gap. BILL-41 is automated.

A row stays unautomated only when the product behavior is missing, intentionally blocked, or the remaining path cannot be completed in Stripe test mode without a capability the product does not expose.

## Gap rows

These specs still run. The catalog keeps them as gaps because the checklist marks the product behavior as a gap, and the catalog validator does not allow a Gap checklist row to be marked automated.

| Id | Why it stays a gap |
| --- | --- |
| BILL-12 | The kiosk decline spec runs. The checklist still records the historical gap that a decline could show success. |
| BILL-23 | The double-collection spec runs when the single-charge parameter is deployed. The checklist still records the unprotected path. |
| BILL-27 | The dashboard refund spec runs. Recording depends on billing-safety activation and webhook subscription. |
| BILL-28 | The dispute spec runs with BILL-27. Dispute recording depends on the same activation. |
| BILL-29 | Waive is refused on purpose. The spec asserts the 409 refusal. The checklist status is Gap, so the catalog row stays gap. |
| BILL-33 | Upgrade or downgrade only emails admin. There is no Stripe change, proration, or downgrade to assert. |

## Manual rows

| Id | Why it stays manual |
| --- | --- |
| BILL-03 | Coach mobile enrollment confirms the card in the coach payment sheet. The web kiosk and owner APIs do not complete that sheet. |
| BILL-08 | Paid camp sales are switched off. Camp checkout cannot complete a charge while sales stay disabled. |
| BILL-09 | Reward-store purchase is a parent Earn-tab checkout. Parents cannot open the web portal, and the store charge is not on the staff POS APIs. |
| BILL-11 | The first monthly decline on mobile uses the parent payment sheet, which the portal suite cannot open. |
| BILL-13 | Pack 3DS uses card 3155. The kiosk Payment Element challenge is not completed by the current Stripe test helper. |
| BILL-14 | Monthly 3DS has the same Payment Element challenge, and the checklist also records that the kiosk does not show the challenge. |
| BILL-15 | A normal renewal needs a Stripe test clock advanced one month on the connected subscription. The staging subscriptions are not created on a test clock. |
| BILL-16 | Failed renewal retries need that same test clock plus card 0341. |
| BILL-17 | Automatic pause is performed by the `enforce-payment-pause` job after the scheduled pause time. The regression environment has no credential to invoke that job. |
| BILL-19 | Recovery after a new card is a parent payment-method update. Parents cannot open the web portal. |
| BILL-32 | Member cancel uses the parent app and a 30-day notice finished by the daily job. Parents cannot open the web portal, and the daily job is not invokable here. |
| BILL-36 | Pack credit spend and expiry need a booked session that consumes a credit, then an expiry date the product may never set. Credit grant on purchase is covered by BILL-01. |
