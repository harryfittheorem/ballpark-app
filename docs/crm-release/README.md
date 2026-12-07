# Coordinated CRM database release — approval package

**Disposition: prepared, NOT approved for execution.** No database was queried
or modified while preparing this package. Neither release lock was changed.
No provider, workflow, billing action, or publishing action was performed.

This package covers Contacts workspace, custom fields/reusable values, and
configurable Pipelines together. It is deliberately outside
`supabase/migrations`, fixtures' upgrade loaders, and post-merge automation.

## Read in order

1. [Compatibility and dependency report](compatibility.md)
2. [Mapping and reconciliation](mapping.md)
3. [Isolated rehearsal procedure and evidence status](rehearsal.md)
4. [Manual operator and recovery runbook](runbook.md)
5. [One approval checklist](approval-checklist.md)
6. [Executed checks and explicit evidence limits](evidence.md)

## Files for technical review

- `build_package.py`: offline compiler; reads repository SQL only, never connects
  to a database, invokes a subprocess, or reads environment credentials.
- `candidate.sql`: compiled, frozen, single-transaction candidate. **Do not run.**
  Requires explicit approval inputs, the reviewed baseline fingerprint and
  source-cohort fingerprint, and the complete reviewed location allowlist.
  Rejects partial/prior installations instead of guessing wrapper history.
- `inventory.json`: source hashes, created function declarations, referenced CRM
  names, prerequisite table DDL evidence, and source dependency candidates.
  This is repository evidence, not an introspected database manifest.
- `inspect.sql`, `fingerprint.sql`, `source-fingerprint.sql`, `verify.sql`:
  SELECT-only SQL for later separately authorized read-only inspection.
- `mapping-body.sql`: schema candidate's scoped mapping body, not a fixture
  loader; no fixture identities, staff grants, provider settings, or sample data.
- `fingerprint-regression.sql`: rollback-only isolated regression for the outbox
  digest across the nullable-column addition; provided but **NOT RUN**.

Regenerate/check offline from the repository root:

```sh
python docs/crm-release/build_package.py
python docs/crm-release/build_package.py --check
```

The compiler freezes reviewed implementation bodies, removes their transaction
boundaries and the local-only mapper, adds strict coordinated preconditions and
one transaction, and emits a source inventory. It never installs a prerequisite
migration or executes the output. Any source change invalidates `--check` and
requires re-review of the candidate, its checksums, and rehearsal.

## Evidence statement

The earlier feature documents record private synthetic acceptance, not combined
compatibility with the current shared schema. The combined representative-schema
rehearsal described here is **NOT RUN**: this assignment forbids database queries
during preparation and supplied no separately approved baseline export. The
explicit “procedure, not run” path in the task is used. Activation approval must
remain blocked until that rehearsal and a fresh read-only shared baseline review
are complete. Offline package checks are not signed-in Portal acceptance.
