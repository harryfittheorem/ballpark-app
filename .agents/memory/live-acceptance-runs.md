---
name: Live acceptance runs with test accounts
description: Constraints when testing payments, bookings and refunds signed in against the shared database
---
- Use the `mcp.*@ballpark.test` accounts with magic-link sessions and temporary families whose email is `delivered+<tag>@resend.dev` (Resend's sink), with no phone.
  **Why:** the POS emails a receipt on every successful sale.
- Only Frisco can take card payments; Plano's Connect account is restricted.
- Saved-card sales use a **platform** Stripe customer; `tok_chargeCustomerFail` attaches and then declines.
- A booking that used a credit can never be fully deleted (private audit rows), so that test family stays. Use one booking family per run.
- Signed-in refunds are impossible while Billing Safety is locked: the refund database function is not installed. The owner chose on 2026-12-22 to keep it locked; use a throwaway local PostgreSQL with real Stripe test mode.
