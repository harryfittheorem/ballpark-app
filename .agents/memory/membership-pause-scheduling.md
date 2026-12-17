---
name: Scheduled membership pauses
description: How future-dated owner pauses are represented and cancelled; read before touching pause/resume flows or the daily pause job.
---
A future-dated owner pause leaves the membership `active` with `pause_start`/`pause_end` set; the daily resume-paused-memberships job flips it to `paused` (and voids Stripe collection) on the start date. Resume on an active membership that still has `pause_start` cancels the pause in the portal route without calling Stripe; a real pause still resumes via the Edge Function.

**Why:** owners schedule pauses ahead of time from the portal and agents; access and billing must continue until the start date, and resume must cancel either kind identically on both agent surfaces.

**How to apply:** "today" for pauses is America/Chicago everywhere (portal + job). Only active memberships can be paused (never pending enrollment or payment overdue). Edge Function changes need a manual deploy to the shared Supabase project; the owner immediate-pause route claims the row, voids Stripe collection, and rolls the row back if Stripe fails (same claim-then-rollback order as the daily job).

**Live verification recipe (2026-12-16):** proven end to end against a Stripe test subscription. Create a throwaway test-mode sub on the connected account, insert an `active` membership with `pause_start`=Chicago today, POST the job with the service-role Bearer, then set `pause_end`=today and POST again. Clean up by cancelling the Stripe sub and setting the row `cancelled` (`cancellation_reason` has a CHECK constraint; leave it null). The job only touches rows matching its date filters, so check for other matching rows first. Stripe `resumes_at` is UTC midnight of `pause_end` in this job, the owner immediate-pause route and the parent pause function, not Chicago midnight.
