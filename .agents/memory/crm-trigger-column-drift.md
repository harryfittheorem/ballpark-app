---
name: CRM trigger column drift
description: CRM-migration triggers on core tables reference columns that don't exist (crm_threads.updated_at), breaking unrelated writes like booking cancel/check-in.
---
CRM triggers attached to core tables (bookings) can reference columns that do not exist on CRM tables. crm_threads has no `updated_at`; ordering by it makes every booking status change fail at runtime ("column t.updated_at does not exist"), because plpgsql only resolves the column when the branch runs.

**Why:** found in the Dec 2026 acceptance run. Cancel, check-in and no-show for athletes without a lead appointment all failed; the same bug had already been fixed once in a lead-reservation function.

**How to apply:** when a booking/membership write fails with a "column does not exist" error, check the CRM triggers first. Validate fixes inside BEGIN/ROLLBACK through the Supabase Management API (impersonate with `set local role authenticated` + `request.jwt.claims`), since the database is shared with production. Supabase RPC errors are plain objects, not Error instances; `error instanceof Error` checks hide the real reason.

**Status (2026-12-16):** the booking trigger fix is applied to the shared DB. `crm_sales_opportunity_emit_stage_changed` still orders crm_threads by updated_at (family-contact branch) — same latent failure.
