# Preparation evidence and limitations

## Executed without a database

| Command | Result | Evidence boundary |
|---|---|---|
| `python docs/crm-release/build_package.py` | Compiled frozen candidate and inventory | File generation only; no SQL execution |
| `python docs/crm-release/build_package.py --check` | Passed | Reproduced artifacts against repository sources |
| `python -m unittest discover -s docs/crm-release -p 'test_package.py' -v` | 10 passed | Structural/offline guards and a modeled outbox-digest regression only |
| `node --test portal/tests/crm-contact-workspace.test.cjs portal/tests/crm-custom-data.test.cjs portal/tests/crm-sales-http.test.cjs` | 24 passed | Mock-backed endpoint contracts and pure custom-data logic; no SQL/auth/provider acceptance |

One initial offline assertion incorrectly flagged the phrase “db push” in a
prohibitive comment as executable code. The assertion was corrected to check
execution mechanisms instead; it required no product change.

The package tests cover frozen artifacts, one transaction and cache notification,
approval/fingerprint/location guards before feature DDL, dependency order, no
fixture identities or public local mapper, stable Contacts leaf, ACL allowlist,
idempotent mapping structure, SELECT-only inspection files, transitive auth-hook
inventory, and absence of database/network/credential access in the compiler.
Completion review identified that an outbox whole-row hash would change merely
because this release adds a nullable column. The digest now normalizes that
property from absent to JSON null while retaining actual recorded destinations.
The offline regression covers unchanged rows and meaningful source changes.
`fingerprint-regression.sql` provides the corresponding real PostgreSQL
regression for later authorized isolated execution; it is **NOT RUN**.

These checks are **not a SQL parser, SQL runtime test or independent security review**.

## Not run / not verified

- Shared read-only inspection, target verification or any SQL execution.
- A combined representative-schema upgrade or rollback/restore drill.
- A private database rehearsal (the exact authorized-input procedure is in
  `rehearsal.md`).
- Normal hosted Supabase sign-in, PostgREST schema-cache acceptance or signed-in
  CRM feature behavior.
- Provider requests, messages, calls, workflow dispatches, billing changes,
  migration/history repair, post-merge setup or publishing.

No app runtime code, fixture loader, automatic migration, post-merge script or
either existing release lock was modified. No app restart or UI screenshot is
needed to validate documentation/offline-generated SQL; such a check would not
resolve any of the database acceptance gaps above.

## Release disposition

The deliverable is an approval **package**, not an activated or activation-ready
database. `approval-checklist.md` is the single checklist for the remaining
read-only baseline, rehearsal, activation, authenticated acceptance and later
publishing decisions. SHA-256 source/candidate/support hashes in `inventory.json`
bind this package to the reviewed repository bodies; actual shared evidence must
be attached after separate authorization.
