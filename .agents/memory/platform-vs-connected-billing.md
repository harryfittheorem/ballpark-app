---
name: Platform vs connected-account billing
description: Where membership subscriptions live in Stripe, and why platform-account invoice webhooks can be rejected
---
- Activation creates destination-charge subscriptions: subscription, invoices and customer are on the **platform** account. Older direct ones are on the location's account. Staff actions must try platform first (as cancel does).
  **Why:** routes that assumed the connected account failed on every newly activated member ("Could not verify outstanding invoices" / "No such customer").
- With billing safety enabled on the Edge Functions, the Stripe webhook answered 503 to platform invoice events (no `event.account`), so declined renewals were never recorded. Observed Dec 2026 on the shared test-mode project; fixing needs an approved Edge Function deploy.
  **How to apply:** don't assume a failed charge will show as overdue until a real decline has been seen to reach the database.
