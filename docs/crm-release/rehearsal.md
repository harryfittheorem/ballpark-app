# Combined isolated compatibility rehearsal

## Evidence status

**NOT RUN.** No database query, schema change, data seed, private upgrade loader,
or provider request was made during this preparation. The task's no-query
boundary takes precedence over generating a new private acceptance claim.

Earlier reports in the three feature contracts are historical, synthetic
feature-level evidence only. They are not evidence for this candidate's strict
preflight, ACL normalization, combined upgrade or real shared-schema compatibility.
The following is an exact operator procedure with required inputs. Missing
inputs block execution; they are not silently replaced by `crm-preview.py`.

## Required independently approved inputs

In a restricted directory outside the repo, an operator must provide:

1. `baseline-schema.sql`: reviewed current catalog export of the shared schema
   and dependent schemas/extensions, with no data or credentials. Preserve the
   actual function bodies, grants, policies, constraints, triggers and types.
   Do not build a baseline by applying the latest migration directory.
2. `baseline-local-roles.sql`: locally reproducible roles/memberships/default ACLs
   from inspection, **NOLOGIN and no passwords**; preserve the authorization/RLS
   semantics being tested. Explain necessary hosted-service adaptations. Do not
   grant ordinary actors superuser/BYPASSRLS. Only the isolated bootstrap role
   may create the cluster.
3. `baseline-synthetic-data.sql`: separately reviewed, minimal **synthetic** seed
   matching the actual baseline constraints, not a shared data dump. It must
   include two tenants/locations; manager/front desk/corporate/denied identities;
   family with two exact kids/threads; family without a thread; thread-only lead;
   all seven historical stages; old profile override; suite opportunities/tags/
   lists; queued/held and attempting/unknown messages with immutable destinations;
   native evaluation bookings/membership evidence; token-hook role evidence.
   Seed no credentials, OAuth state, live sender, mailbox grant or worker lease.
4. `approved_locations.json`, baseline and cohort fingerprint outputs for this
   isolated seed. They are separate from later shared approval inputs.
5. A schema-diff report explaining all local-only adaptations. Core Contacts,
   recipient, authorization, custom-data, sales, scheduling, membership and
   existing trigger behavior may **not** be replaced by simplified stubs.

Approval to run a private rehearsal is not approval for shared queries or SQL.
Use PostgreSQL matching the inspected server major version (not a guessed
version). Disable network egress and start **no app/CRM/cron/queue workers**.
Copy only reviewed schema/test assets into that environment; do not copy `.env`,
libpq service files, shared credentials, provider tokens or customer data.

## Cluster and candidate commands (later authorized isolated environment only)

All variables below refer to the isolated filesystem; `REVIEW_INPUTS` must
contain the reviewed five inputs above. Do not use a shared `DATABASE_URL`.

```sh
export ISO="$PWD/generated-artifacts/crm-release-rehearsal"
export REVIEW_INPUTS="/absolute/path/to/approved-isolated-inputs"
mkdir -p "$ISO/socket" "$ISO/home" "$ISO/evidence"
chmod 700 "$ISO" "$ISO/socket" "$ISO/home" "$ISO/evidence"
env -i PATH="$PATH" HOME="$ISO/home" initdb -D "$ISO/data" -U postgres -A trust --no-locale
env -i PATH="$PATH" HOME="$ISO/home" pg_ctl -D "$ISO/data" \
  -o "-k $ISO/socket -p 55473 -h ''" -l "$ISO/evidence/postgres.log" start
env -i PATH="$PATH" HOME="$ISO/home" createdb -h "$ISO/socket" -p 55473 -U postgres crm_release
```

Define a local-only command in that clean environment. Verify it reports the
isolated data directory before any import; stop if the resolved directory
differs. The TCP listener is disabled; the socket path and port are explicit.

```sh
local_sql() {
  env -i PATH="$PATH" HOME="$ISO/home" psql -X -h "$ISO/socket" -p 55473 \
    -U postgres -d crm_release -v ON_ERROR_STOP=1 "$@"
}
local_sql -Atc "SELECT current_setting('data_directory');"
local_sql -f "$REVIEW_INPUTS/baseline-local-roles.sql"
local_sql -f "$REVIEW_INPUTS/baseline-schema.sql"
local_sql -f "$REVIEW_INPUTS/baseline-synthetic-data.sql"
local_sql -f docs/crm-release/fingerprint-regression.sql > "$ISO/evidence/fingerprint-regression.txt"
local_sql -Atf docs/crm-release/fingerprint.sql > "$ISO/evidence/baseline.hash"
local_sql -Atf docs/crm-release/source-fingerprint.sql > "$ISO/evidence/cohort.hash"
local_sql -v activation_approval=APPROVED_CRM_DATABASE_ONLY \
  -v mapping_approval=APPROVED_EXACT_EVALUATION_MAPPING \
  -v project_ref=exjcwvvglthnxerzpukw \
  -v baseline_fingerprint="$(cat "$ISO/evidence/baseline.hash")" \
  -v cohort_fingerprint="$(cat "$ISO/evidence/cohort.hash")" \
  -v approved_locations="$(cat "$REVIEW_INPUTS/approved_locations.json")" \
  -f docs/crm-release/candidate.sql > "$ISO/evidence/upgrade.txt"
local_sql -f docs/crm-release/verify.sql > "$ISO/evidence/verify.txt"
local_sql -Atf docs/crm-release/source-fingerprint.sql > "$ISO/evidence/source-after.hash"
cmp "$ISO/evidence/cohort.hash" "$ISO/evidence/source-after.hash"
```

The project-ref value above tests the approval gate with **no shared connection**;
it is not a claim that this isolated cluster is the Supabase project. Never
relax connection isolation just because the candidate requires that token.

## Required acceptance cases and evidence

Run each data-changing case in `BEGIN ... ROLLBACK` where possible; check actual
role denial with `SET LOCAL ROLE authenticated` and local synthetic JWT claims,
not only a superuser simulating an actor. No provider processes may run.
Record each case as pass/fail/not-run with SQL/HTTP output and before/after IDs.

| Cases | Required result |
|---|---|
| Existing cohort upgrade | All seven stages mapped, original threads/profiles/events unchanged, exact legacy UUIDs and Open/NULL estimate, one creation event per mapped deal |
| Outbox source digest across DDL | `fingerprint-regression.sql` proves adding nullable `destination_snapshot` preserves old-row digests; real snapshot/body/status/thread/location changes alter them; pre-existing non-null snapshots remain covered |
| Fail-closed preflight on a fresh clone | Wrong baseline/cohort, subset/empty/wrong-tenant locations, missing messaging prerequisites, prior aliases/tables, non-owner default table grants all abort with no persistent schema/data changes |
| Unknown stage and conflicting metadata | Fresh clone aborts atomically; do not fix the fixture to force a pass without recording the exception |
| Snapshot composition | Load Contacts, workspace, custom values and board together; lists/tags/membership fields remain; no recursion on snapshot, create, list save, filter preview or update |
| Existing profile edits / activity | Version conflict preserves draft; seven-field replacement; UTC date/actor/type filters and stable 50-item cursor; missing actors/history stay unknown; legacy display override requires recipient acknowledgment |
| Recipient correction | No-ack rejected; queued legacy sends held; queued normal attempts failed/unsent at old immutable endpoint; attempting/unknown blocks edit; destination gate required despite old verified consent; manager review cannot clear STOP or grant consent; no auth/billing/family changes |
| Custom catalog / values | Manager-only definitions/location values; front desk subject writes; exact family/thread/sales and legacy/independent-deal subjects; zero/false/empty distinct from unset; audit retained; conflicts/archive/options/dependencies fail closed |
| Merge wording | Required token preview errors explicit; unresolved body **and subject** cannot queue; no dispatch, provider or new workflow activation |
| Independent opportunities | Two deals on same contact/thread retain distinct IDs/custom values/currencies; sales-only contact creates no conversation; retry same payload emits no duplicate event; changed key payload/actor rejected; stale version rejected |
| Native operational evidence | Default booked/attended/enrolled requires real exact booking/membership evidence; custom names confer none; native thread/suite changes affect only mapped legacy deal |
| Mapping replay | Re-run only mapping body with approved temp locations; counts/events unchanged; after deliberate deal edit, another mapping preserves fields, values, version and audit; full candidate rerun stops safely |
| Grants / tenancy | anon denied; direct new tables/events and helpers denied; authenticated only explicit RPCs; manager/front desk/corporate/denied and cross-tenant/location IDs tested; current owner/super-admin policy evaluated explicitly |
| Concurrency | Two sessions test list-save/archive both commit orders; recipient preparation/correction serialization; sales optimistic conflicts; no source-writer race during cutover locks |
| Recovery | Inject failure late in candidate: no partial DDL or mapping remains. After successful writes, export/reconcile new profile/field/independent-deal data without table drop or guessed reverse mapping |
| HTTP contracts | Actual handlers with cookie-authenticated local test sessions and real local SQL transport; exact RPC named args/result shapes; no mock response counted as SQL or Supabase acceptance |

Reusable existing test bodies:

- `portal/tests/crm-contact-workspace-database.sql`
- `portal/tests/crm-contact-workspace-normal-database.sql`
- `scripts/fixtures/crm-custom-data-test.sql`
- `portal/tests/crm-sales-database.sql`
- concurrency cases in `scripts/test-crm-sales.py`

These tests assume private fixed identities/schema; **do not run their private
Python loaders against the candidate or shared database**. On the isolated
baseline clone, either seed those synthetic IDs with reviewed baseline-compatible
DDL or adapt the IDs in a recorded test-only copy. The sales suite explicitly
calls `crm_sales_map_local` (which the candidate removes): replace its replay
invocation with `mapping-body.sql` in a separate owner transaction with the same
temp allowlist and replace its mapper privilege check with a missing-RPC check.
Do not add the old mapper to the candidate to satisfy an obsolete test.

The normal-channel suite is a body, not a standalone transaction; wrap it with
test setup, role/claims and rollback. Existing source-compatible tests do not
cover all candidate preflight/ACL cases; the matrix above is mandatory before
activation, not implied to have passed by referencing these files.

Repeat the composition check on disposable clones for workspace→sales→custom→
sales and the documented workspace→custom→sales sequence using the private
implementation bodies **only in isolated test copies**, then run strict-candidate
checks from a clean representative baseline. Their repeat behavior does not
change the production candidate's fresh-install-only guard.

Capture environment/version, schema/role/source digests, exact adaptations,
candidate SHA-256, each case result, and blocked outbound attempt logs (zero
external requests). Record the signer and remaining discrepancies. Shut down:

```sh
env -i PATH="$PATH" HOME="$ISO/home" pg_ctl -D "$ISO/data" -m fast stop
```

Do not upload raw data or logs to Git. Only a sanitized signed summary belongs
in a later package revision. This rehearsal still cannot prove normal hosted
Supabase cookie/JWT/PostgREST acceptance; that is a separate approval gate.
