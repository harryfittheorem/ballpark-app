# One coordinated approval checklist

**Current decision: NOT READY TO ACTIVATE. Preparation acceptance is not database
authorization. All unchecked conditions below remain open.**

## A. Read-only baseline and release preparation signoff

- [ ] Confirm exact database project: historical candidate
  **`exjcwvvglthnxerzpukw`**, shared Supabase used by the normal Portal. Verify
  current connection/project/Portal configuration independently; no credential
  values in evidence.
- [ ] Separately authorize SELECT-only `inspect.sql`, `fingerprint.sql`,
  `source-fingerprint.sql` using the exact commands in `runbook.md` section 1.
  These inspections have **not been run** in this preparation.
- [ ] Review actual columns/types/defaults/FKs/indexes, function signatures and
  named args/bodies/owners/search paths, transitive auth/workflow/scheduling
  dependencies, RLS/role inheritance/grants, triggers, migration history and
  schema-cache requirements against `compatibility.md` and `inventory.json`.
- [ ] Resolve missing prerequisites in separately approved work. Do not bundle
  channel setup, migration backlog/history repair, Google Reviews or billing.
- [ ] Attach complete affected-location/tenant/name list and per-location exact-ID
  reconciliation report. **No location UUID is approved or guessed here.**
  A database-global release requires every current CRM location, not a canary.
- [ ] Review canonical seven-stage mapping; zero unknown/null stages, ambiguous
  metadata or unresolved identity/owner/date exceptions. Approve Open status and
  NULL estimates, unchanged thread IDs/history and no historical sales judgment.
- [ ] Attach restricted backup/export checksums, recoverable snapshot/retention
  reference, isolated restore evidence, before-function definitions and recovery
  owner. No raw customer data, auth secrets or provider grants in Git.
- [ ] Independently authorize and complete the combined representative-schema
  rehearsal in `rehearsal.md`. **NOT RUN.** All required cases must have real
  outcomes; prior fixture successes and offline checks are not substitutes.

## B. Database activation decision — separate explicit approval

- [ ] Name approver/operator/window, verified project, complete locations/tenants,
  exact candidate/inventory/source checksums, baseline/schema fingerprint,
  source-cohort fingerprint and signed mapping file.
- [ ] Approve maintenance impact: quiesce CRM writers/processors and bounded
  locks on shared family/kid/staff/operator, tenant/coach/super-admin and auth-user
  tables (including possible login-metadata write blocking); no unresolved in-flight sends.
- [ ] Authorize **only** `psql -X 'service=crm_release_operator' ... -f
  docs/crm-release/candidate.sql` with the exact approval/hash/location arguments
  in `runbook.md` section 5. Do not run `db push`, fixture loaders, post-merge
  setup, migration repair or any provider activation command.
- [ ] Acknowledge effects: workspace audit/view/index/recipient guards and outbox
  snapshot column; custom catalog/value/history storage and APIs; sales tables/
  events/guards/APIs; final stable Contacts composition; trusted definer functions
  with restricted RPC grants; explicit default-stage and legacy-opportunity
  mapping for every approved location, atomically committed.
- [ ] Acknowledge no auth identity, family/guardian, consent/STOP, native booking,
  billing, charge or provider permission changes. Future CRM destinations still
  require proper consent/review; merge references remain preview-only.
- [ ] Run read-only `verify.sql` plus unchanged source-digest comparison and
  catalog/ACL review before resuming writers. Failed checks stop the release.
- [ ] Confirm non-destructive recovery: preserve new contacts/fields/custom values/
  independent deals/audits; forward repair preferred; any function restore or
  snapshot recovery separately reviewed/approved. No generic DROP rollback.

## C. Authenticated normal-Portal acceptance — separate approval

- [ ] Authorize exact staff/test identities, locations, record IDs and allowed
  reads/edits; use real normal cookie/JWT/PostgREST, no rehearsal mode.
- [ ] Confirm Contacts, shared editor/activity, custom values and Pipelines
  contracts against shared Supabase, persistence/conflicts and role/location
  denial. Read-only GET acceptance first, then only approved synthetic edits.
- [ ] Keep send/call/reply/workflow/provider/billing side effects blocked.
  Record signed acceptance evidence and reviewed queue state before any
  independently authorized processor resumption.

## D. Later publishing / operational decisions — not authorized here

- [ ] If publishing is desired later, request a **new publishing decision** with
  authenticated acceptance results. Accepting preparation or applying database
  SQL does not authorize publishing.
- [ ] Any provider, workflow, real outreach, public reply, charge, Google Reviews,
  prerequisite/history change or release-lock change needs its own scope/approval.

## Remaining unknowns preventing activation

Current target verification; actual schema/history/ACL/trigger state; prerequisite
presence; exact tenants/locations/cohort/queue state and exceptions; verified
backup/recovery point; representative rehearsal results; maintenance approval;
normal-Portal signed-in results; and any later publishing decision. This package
does not label any of these verified by assumption.
