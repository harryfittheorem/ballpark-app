# Manual release, verification, and recovery runbook

**Preparation only. None of the database commands in this document were run.**
This is a manual, bounded release, not `db push`, a post-merge script, or a
provider rollout. Both existing CRM and billing pending markers stay intact.

## 1. Obtain read-only inspection authorization

Confirm the intended project independently: historically
`exjcwvvglthnxerzpukw`, shared with the published Portal. A code fork, a
development hostname, a psql `project_ref` variable or a successful connection
does not prove the database is isolated or the intended project.

The operator must compare the approved Supabase project reference, verified
project connection metadata, Portal public Supabase configuration and the
actual connection service. Do not inspect/display credential values or commit
them. Use an existing secure credential/service mechanism; never paste a
connection string into chat or a shell command/history. The following libpq
service names must be provisioned securely by the authorized operator:

- `crm_release_readonly`: exact approved project, SELECT-only user;
- `crm_release_operator`: same project, reviewed trusted schema owner;
- an isolated socket service, if preferred for the separate rehearsal.

Do not use Replit's built-in database as a replacement. If connecting or
identifying the target needs platform configuration, follow the environment/
database instructions at execution time. No target credentials were accessed
in this task.

After separate inspection approval only:

```sh
umask 077
export EVIDENCE="/absolute/path/to/restricted-crm-release-evidence"
mkdir -p "$EVIDENCE"
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30000' \
  psql -X 'service=crm_release_readonly' -v ON_ERROR_STOP=1 \
  -f docs/crm-release/inspect.sql > "$EVIDENCE/inspection.txt"
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30000' \
  psql -X 'service=crm_release_readonly' -At -v ON_ERROR_STOP=1 \
  -f docs/crm-release/fingerprint.sql > "$EVIDENCE/baseline.hash"
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30000' \
  psql -X 'service=crm_release_readonly' -At -v ON_ERROR_STOP=1 \
  -f docs/crm-release/source-fingerprint.sql > "$EVIDENCE/cohort.hash"
```

An error or missing relation/function is a stop, not an instruction to create
objects. Migration history is evidence only: compare source files with actual
definitions, especially duplicate historical versions. Do **not** edit migration
history, rename old versions or mark this manual candidate applied automatically.
If history reconciliation is needed, prepare a separate scoped approval.

Inspect all objects/types/privileges/triggers named by the dependency report and
inventory, including transitive token-hook/scheduling/workflow dependencies.
Verify trusted owners, safe public schema CREATE permissions, function search
paths, role inheritance, RLS and default ACLs. A matching hash only binds a review
to a snapshot; it does not make an unreviewed snapshot safe.

## 2. Preflight stop conditions

Stop for any unresolved target/location/tenant/role ambiguity; missing prerequisite;
prior workspace/custom/sales install; changed baseline/cohort; unexplained trigger
or definition drift; unknown stage; duplicate suite metadata; inconsistent exact
identity; malformed required source JSON/date/UUID; unsupported stage label;
unreviewed clearing of optional owner/kid links; active unknown/attempting sends;
inability to quiesce writers/processors; failed backup/restore drill; failed or
not-run representative rehearsal; unsigned location report; or missing approver.

Do not bundle prerequisite channel SQL, Google Reviews, billing release, a mixed
migration backlog, a history repair or new provider authority. Missing prerequisites
remain blocked until their own approved work is complete. No release-lock removal
is necessary for this manual package and none is authorized.

## 3. Backup/export and mapping signoff

Required **before activation approval**:

- Verified recoverable database snapshot/PITR reference for the exact project,
  timestamp, retention, encryption/access owner and tested isolated restore
  evidence. Do not assume a backup product/tier or recovery point exists.
- Schema export including full original function bodies, owners/ACLs, policies,
  indexes, types, sequence state and trigger definitions. Capture original
  Contacts/Google/core-dispatch definitions before alias renames.
- Restricted transactional exports of source CRM tables, exact profile overrides,
  contacts' family/kid evidence, suite records/history, lists and pending-send
  records with original endpoint evidence. Do not export auth password hashes,
  OAuth tokens, encrypted provider credentials or unrelated billing/customer
  records for rehearsal. Backups themselves must use approved secure storage,
  not this repository.
- Per-location expected counts/UUIDs/stages/status/value decisions and checksum,
  following `mapping.md`. Exact full location/tenant array in
  `$EVIDENCE/approved_locations.json`, human reviewed (no fixture values).
- The combined rehearsal report, candidate SHA-256 and source/inventory hashes;
  restore/recovery owners and agreed maintenance window.

Example schema-only export command, only after separate export authorization:

```sh
pg_dump --dbname='service=crm_release_readonly' --schema-only \
  --schema=public --schema=auth --file="$EVIDENCE/schema-before.sql"
sha256sum "$EVIDENCE/schema-before.sql" "$EVIDENCE/approved_locations.json" \
  docs/crm-release/*.sql docs/crm-release/*.py \
  docs/crm-release/*.md docs/crm-release/*.json \
  > "$EVIDENCE/release-checksums.txt"
```

The two-schema export is not by itself a full restorable backup: include dependent
schemas/extensions and sanitized role evidence after review. Use the operator's
approved transactional backup/export mechanism for data; it must produce the
exact relation/row counts, source digest and restore evidence above. Missing that
evidence blocks release rather than substituting an untested generic dump command.

## 4. Quiesce and final read-only preflight

After explicit maintenance approval, stop CRM writers and CRM message/workflow/
provider processors for the affected database; do not change provider activation
or billing controls as part of this work. Prove no in-flight send is unresolved.
The candidate locks shared family/kid/staff/operator, tenant/coach/super-admin and
`auth.users` relations as well as CRM sources, so the maintenance plan must
acknowledge possible enrollment, login-metadata and identity write blocking during
its bounded transaction. No password/credential columns are read for the source
digest; only actor role/tenant-slug metadata is included. Do not run when that impact is
unacceptable. It does not take locks on billing tables or change charges.

Repeat the **authorized SELECT-only** fingerprint/report commands after quiescence.
If data changed since mapping review, regenerate exports/reconciliation and get
new approval; never just replace the approved hash to force a pass. Function/
trigger changes likewise require a new compatibility review.

## 5. Execute exact reviewed candidate (separate activation approval only)

The approver must explicitly approve both database activation and the exact
mapping effects, not merely accept this preparation task. Verify repository files
against signed checksums with `sha256sum -c` and offline `--check` first.

```sh
python docs/crm-release/build_package.py --check
psql -X 'service=crm_release_operator' -v ON_ERROR_STOP=1 \
  -v project_ref=exjcwvvglthnxerzpukw \
  -v activation_approval=APPROVED_CRM_DATABASE_ONLY \
  -v mapping_approval=APPROVED_EXACT_EVALUATION_MAPPING \
  -v baseline_fingerprint="$(cat "$EVIDENCE/baseline.hash")" \
  -v cohort_fingerprint="$(cat "$EVIDENCE/cohort.hash")" \
  -v approved_locations="$(cat "$EVIDENCE/approved_locations.json")" \
  -f docs/crm-release/candidate.sql > "$EVIDENCE/activation.txt" 2>&1
```

No `--single-transaction`: the candidate owns its one BEGIN/COMMIT. It fixes
search_path; has 5-second lock / 120-second statement limits; uses an advisory
release lock; verifies schema digest and exact location list; locks source/
identity tables; verifies cohort; then workspace→custom→sales→mapping→ACLs.
Errors disconnect/ROLLBACK, including preflight, trigger contract and mapping
errors. **Check exit status before proceeding.** Do not pipe through `tee` without
`pipefail`, ignore errors or blindly retry with larger timeouts.

Mapping inserts default configuration/deals and audit creation events in the
same transaction as schema activation. It does not alter original source history.
The commit sends `NOTIFY pgrst, 'reload schema'`; notification is delivered only
on commit. Do not separately patch caches or restart workers as a substitute for
a failed commit. No provider/application publishing occurs here.

## 6. Read-only post-release checks before resuming writers

```sh
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30000' \
  psql -X 'service=crm_release_readonly' -v ON_ERROR_STOP=1 \
  -f docs/crm-release/verify.sql > "$EVIDENCE/verification.txt"
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30000' \
  psql -X 'service=crm_release_readonly' -At -v ON_ERROR_STOP=1 \
  -f docs/crm-release/source-fingerprint.sql > "$EVIDENCE/source-after.hash"
cmp "$EVIDENCE/cohort.hash" "$EVIDENCE/source-after.hash"
```

Review all violation queries (zero rows), report queries (exact approved counts),
all seven guards' trigger instances (attempt guard appears twice), RLS/ACLs and
named RPC signatures. Compare normalized grants with `inventory.json`, including
inherited role privileges; no anon/helper/direct new-table grants. Compare new
function bodies/call graph with candidate to ensure no recursive wrapper capture.
Source digest equality is required immediately before resuming writers.
The outbox digest normalizes an absent `destination_snapshot` property to JSON
null, because this release intentionally adds that nullable column without a
backfill. Existing non-null snapshots remain hashed; a changed destination,
body, status or exact thread/location still changes the digest. Do not exclude
the column entirely or relax equality to work around a mismatch.
Inspect schema-cache readiness via an authenticated **GET-only** normal Portal
session under separate acceptance approval, without `preview=1`; 404/PGRST202/
missing setup means stop and diagnose schema-cache/transaction state, not use
staging. A health check is insufficient.

## 7. Authenticated normal-Portal acceptance (separate gate)

Approve exact synthetic staff identities, location(s), record IDs, allowed edits,
cleanup strategy, session permissions and no-outreach containment first.
Start with read-only Contacts/workspace/activity/custom catalog/pipeline GETs;
validate grant denial in other locations. Real cookie/Supabase JWT/PostgREST must
be used. Browser renders or mocked RPC tests from this preparation are not proof.

Then, only if explicitly authorized, create/edit test contacts, custom definitions/
values and independent opportunities; test version conflicts, refresh persistence,
archive safeguards, exact linked athlete/thread, and corrected-recipient holds.
Do not mutate customer recipients to test this. Keep workflows/processors stopped,
test record names explicit, and no message/call/reply/charge/provider API allowed.
Do not delete durable audit evidence as cleanup. Resume only approved existing
processors after acceptance and separate operational go-ahead; review any queued
work first. This is not provider activation or workflow publication approval.

## Recovery decision table (non-destructive)

| Situation | Required action |
|---|---|
| Error before COMMIT | Transaction rolls back. Keep writers stopped, retain sanitized error evidence, compare catalog/source with baseline, investigate. No history change or automatic retry. |
| Connection lost near COMMIT | Outcome unknown. Do not replay. Read-only inspect table/function existence, final ACLs, full mapping/event counts and digest. Determine commit state first. |
| Committed, no feature writes yet | Keep writers/processors stopped. Export current state. Prefer forward correction. A reviewed prior-function restore may be considered only from saved exact bodies/owners/ACLs with a new transaction and approval. Keep added tables/data/guards until the recovery review decides compatibility; do not issue generic DROP rollback. |
| Any profile/custom/independent-deal writes | Preserve/export ALL new rows, definitions/options, custom values/history, deals/events/commands, profile audits and destination corrections. Keep protective guards and old endpoints; do not restore recipients or consent. Reconcile forward under separate approval. Never drop new tables or silently revert source-contact identity. |
| Need full snapshot/PITR restore | Restore into an isolated recovery target first and diff all writes since cutover, including unrelated enrollment/billing. In-place restore can lose unrelated data and requires a separate explicit recovery decision. |

There is intentionally no destructive `down.sql`. Prior-function restoration
alone can hide independent deals and custom values, leave incompatible writers,
or bypass recipient protections; it is not an automatic rollback. A new approved
recovery package must specify compatible function/trigger/ACL sets and retained
data reconciliation. Publishing, provider activation and history repair remain
independent decisions throughout recovery.
