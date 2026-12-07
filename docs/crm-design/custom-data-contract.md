# CRM custom data consumer contract

Custom data is location-scoped CRM metadata, never membership, payment, consent,
guardian evidence, credentials, or channel sender authorization.

## Identity and persistence

Definitions have immutable UUID `id`, immutable `key`, immutable `scope`
(`contact`, `opportunity`, `location`) and immutable `type`. Labels, folder,
order, options and archive state are versioned. Options have immutable IDs;
removal means archival, not erasure. Folders are independent versioned records.
Contact subjects use the existing exact `family:UUID` / `thread:UUID` identity.
Opportunity subjects use the existing `SuiteOpportunity.id` UUID, currently
the persisted thread UUID (not the suite metadata record UUID), not a second
opportunity model. A future opportunity service must preserve or explicitly
map these identities without copying values to an unrelated deal.
Location reusable values use the location UUID as their subject.

Values are `{definition_id,subject_id,value,version}`. No row means unset.
JSON empty string, empty array, false and zero are stored literally. `unset`
removes the current row but retains an immutable audit record. Every write
requires its observed version; conflicts require refresh, not last-write-wins.

## HTTP and consumers

`/api/crm/custom-data?location_id=UUID[&preview=1]` GET returns
`{data:{definitions,folders,values,manage}}`. With `scope` and `subject_id`,
only that subject's values are returned; without them only location values
are returned. POST body is `{location_id,command}`:

- `definition_save`: `{id,version,data:{key,label,scope,type,folder_id,order,options,archived}}`
- `folder_save`: `{id,version,data:{label,order,archived}}`
- `value_save`: `{definition_id,subject_id,version,value}` or `unset:true`
- `preview`: `{text,contact_id?,opportunity_id?}` returns `{preview:{text,errors}}`

Only managers manage definitions, folders and reusable location values.
Authorized location staff can edit individual subjects. All RPCs recheck the
caller and exact subject; no service-role client or cross-location fallback.
Catalog fetching is lazy and subject-bound, not added to the suite payload.

## Merge references and conditions

The shared typed catalog exports validation, typed comparison and a pure safe
resolver. Tokens are `{{custom.UUID}}`; UUID references survive label/key
renames. All references are required. Unset, empty, missing, archived,
wrong-scope and archived-option references are explicit errors. False and zero
render as `false` and `0`. Replacement is single-pass plain text, never script,
HTML or recursive token evaluation. Resolve using authorized current data at
preview time. In this preview-only release, tokens cannot be dispatched:
the normal messaging boundary and private outbox guard reject unresolved
references in both body and subject. A future approved sending integration
must resolve and revalidate at dispatch time, not trust a browser preview.
Saving a template does not send it.

Workflow drafts can consume the catalog's immutable IDs/types/options and
`compareCustom` for conditions. This does not expand the workflow engine or
publish capability. Advanced contact conditions use `custom:UUID` with a typed
operand, re-evaluated from the current authorized values; old regular filters
are unchanged. Missing/archived definitions fail closed, including negatives.

## Archival and rollout

No destructive definition/option deletion is offered. Archive checks include
current values, saved Smart Lists and suite template/workflow references
(including historical JSON). Folder archival requires moving active children.
Audits retain prior definition/value data. Catalog-version locks coordinate
definition and value writes. SQL lives only in the private rehearsal fixture
directory: shared database activation and publishing require separate approval.

## Verification

With the existing private rehearsal running:

```
CRM_REHEARSAL_PROFILE=staging python scripts/crm-custom-data-upgrade.py
CRM_REHEARSAL_PROFILE=staging python scripts/crm-custom-data-test.py
node --test portal/tests/crm-custom-data.test.cjs portal/tests/crm-custom-data-ui.test.cjs portal/tests/crm-contacts.test.cjs portal/tests/crm-contact-workspace.test.cjs
npm --prefix portal run typecheck
```

The SQL acceptance script verifies its private data directory before connecting
and rolls back all fixtures, including identities, grants, values, lists and
history. It exercises typed persistence, conflicts, archived options,
dependencies, existing opportunity identity, location/role isolation and
outbound placeholder rejection without provider access. Component tests cover
false/unset saves, retained conflict drafts and preview invalidation.
