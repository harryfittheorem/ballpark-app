---
name: Replacing a family's saved card
description: What must be updated so renewals really use a new card, and the traps found testing it
---
- Changing the Stripe customer's default is not enough: subscriptions can keep their own card, which wins. Clear it (empty string) after setting the customer default, so later customer-default updates also apply.
  **Why:** the parent's in-app update only sets the customer default.
- Billing can sit on the platform or a connected account and a card cannot cross; decide from where live billing is, and refuse when split.
- Creating a Stripe object with a fixed idempotency key from a dialog-open request returns 409 `idempotency_key_in_use` under React's doubled dev effects. Retry, don't surface it.
  **How to apply:** unit tests with fake Stripe missed this; only the browser run found it.
