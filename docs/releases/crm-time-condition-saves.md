# Workflow time conditions — installed and verified

## Shared database verification — 2026-12-17

The portal URL and linked project matched `exjcwvvglthnxerzpukw`. Both
pre-install bodies and the migration file matched the checklist below.
With explicit approval, the two replacements, evaluator grants and one
history insert committed together. A separate read confirmed exactly one
`20261226100000` / `crm_condition_current_hour` row with all four reviewed
statements, matching signatures, search paths, security modes and grants.
Both functions remain executable by the owner and `service_role` only,
not PUBLIC, anon or authenticated. Installed `prosrc` SHA-256:

- Validator: `24a5b36c18d8aeed3d3dab0ea7c9ca31175ddcc4b52a90aabc0280387e0fd538`
- Evaluator: `4bb9b1127b59f283c7f06065d4836ada650a623e88e745d3e7e95b2dad4e72f8`

In a separate rollback-only transaction on that database, a fresh synthetic
tenant and disconnected location with a synthetic manager-authorized caller
passed six `workflow_save` calls. For Time of the day, Current hour and tag
exclusion, each first read matched the draft steps. After changing only SMS
text, each second read matched the revised steps on the same draft ID.
Direct evaluation matched the local minute and whole hour in Asia/Kathmandu
and the tag exclusion; a different hour selected None for both time fields.
Saves rejected an unknown field, invalid operator, 24:00, missing range end
and empty tag list. No runs or outbox rows appeared. After rollback, a new
read confirmed no test tenant, location, suite records or actions remained.

No customer workflow was edited, published or run. No outreach, other
migrations, history repairs, hold changes or app deployment. The 16 local
tests passed again. This verifies the shared database save path, not a
signed-in browser session. No database blocker remains for retrying Save.

## Pre-install baseline

2026-12-17: The portal URL and linked project both identify `exjcwvvglthnxerzpukw`.
Read-only inspection found `20261224200000` and `20261228000000` recorded,
but not `20261226100000`. The installed save command calls the validator,
which only allows tags in segmented conditions. The evaluator handles tags
and `time_of_day`, not `current_hour`. No later local migration replaces
either function. Both release holds existed when the fix landed; post-merge
would exit before pushing. No historical rollout log was available to
establish whether a separate rollout was attempted.

## Earlier private evidence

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
