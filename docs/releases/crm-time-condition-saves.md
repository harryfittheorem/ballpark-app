# Workflow time conditions — awaiting shared database approval

2026-12-17: The portal URL and linked project both identify `exjcwvvglthnxerzpukw`.
Read-only inspection found `20261224200000` and `20261228000000` recorded,
but not `20261226100000`. The installed save command calls the validator,
which only allows tags in segmented conditions. The evaluator handles tags
and `time_of_day`, not `current_hour`. No later local migration replaces
either function. Both release holds existed when the fix landed; post-merge
would exit before pushing. No historical rollout log was available to
establish whether a separate rollout was attempted.

## Evidence

In a private PostgreSQL 16 CRM fixture, using the installed function bodies,
the pathway-log workflow command and a synthetic manager, each time field
failed `workflow_save` with `Unsupported condition field` before the change.
With just the reviewed migration's definitions and grants inside the test
transaction, both fields and a tag exclusion saved as drafts. Reading the
stored steps, changing only SMS text, saving again and rereading preserved
the entire steps array and draft status. Exact local minute and whole-hour
matches routed to the SMS step in Asia/Kathmandu; a different hour routed
to None. Unknown field, invalid operator, 24:00, missing range end and empty
tags were rejected. The transaction rolled back. No publish, advance or send.
This was database-level verification, not a signed-in portal test.

All 16 tests passed:
`node --test portal/tests/crm-{if-else-condition,condition-current-hour,condition-time-of-day}.test.cjs`

## Approval scope and checks

1. Obtain explicit approval for this shared target, the single migration,
   its history record and a rollback-only synthetic draft check in an
   authorized isolated location. No customer workflows or provider calls.
2. Recheck target, history, signatures, permissions and SHA-256 of the exact
   `pg_proc.prosrc` strings (including whitespace). Stop on drift; do not
   overwrite newer definitions or blindly mark the migration applied.
   - `public.crm_suite_validate(jsonb)`: `e5d2bcdf5502e30979dbca0e6e6520bc1fac39137b6b3c4681fadc192fce1009`
   - `public.crm_workflow_eval_condition_branches(uuid,uuid,jsonb)`: `213ce5a539b42296ae546fb68eaf171ccdde6b3c880885d306dae4d58f64dfc8`
3. Apply only `supabase/migrations/20261226100000_crm_condition_current_hour.sql`
   (SHA-256 `1a9c8f4d55636c15e905f865e12f89627f30ef2ab2b71a28a5869162768edde3`).
   Replace those two functions and retain service-only evaluator execution.
   Record only version `20261226100000`, name `crm_condition_current_hour`,
   with the reviewed statements in `supabase_migrations.schema_migrations`
   in the same transaction before commit. No bulk push, release hold changes,
   other history repairs, data updates or app deployment.
4. Compare installed bodies and permissions with the reviewed definitions,
   confirm exactly one history row and repeat the private draft checks in
   the approved isolated location, rolling back all test writes. Never
   publish or run the draft. Report shared verification separately.
