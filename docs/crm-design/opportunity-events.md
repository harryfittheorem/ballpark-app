# Configurable pipelines and independent opportunities

## Release boundary

Optional custom-data integration preserves contact definitions/values and supports
exact independent opportunity UUIDs and `sales:<uuid>` contact identities. It adds
no registry prerequisite to opportunity creation. Sales and registry upgrades
compose the stable workspace projection instead of capturing each other's
mutable public Contacts wrapper; both features retain location authorization.

This is a private CRM rehearsal release. `scripts/fixtures/crm-sales.sql` is
intentionally **not** in `supabase/migrations`: post-merge setup pushes that
directory to a shared database. No shared schema, live pipeline, workflow,
message, payment or provider was activated. The authenticated portal endpoint
reports missing release setup explicitly; it never substitutes fixture data.

Private install: start the existing **CRM isolated rehearsal** workflow, which
runs the data-directory-verified `scripts/crm-sales-upgrade.py`. To refresh only
this feature in a running rehearsal:

```sh
CRM_REHEARSAL_PROFILE=staging python scripts/crm-sales-upgrade.py
CRM_REHEARSAL_PROFILE=staging python scripts/test-crm-sales.py
```

## Reviewed default mapping

| Persisted canonical evaluation meaning | Stable stage ID input |
| --- | --- |
| New inquiry | `<location>:evaluation:New inquiry` |
| In follow-up | `<location>:evaluation:In follow-up` |
| Evaluation booked | `<location>:evaluation:Evaluation booked` |
| Evaluated | `<location>:evaluation:Evaluated` |
| Decision pending | `<location>:evaluation:Decision pending` |
| Enrolled | `<location>:evaluation:Enrolled` |
| Lost | `<location>:evaluation:Lost` |

IDs are UUIDs derived from MD5 of the exact input above. The default pipeline
uses `<location>:evaluation`. Existing evaluation opportunity IDs retain their
thread UUID; new opportunities receive independent random UUIDs. This is
compatibility, not a requirement to create a conversation for a deal.

The explicit private mapping copies each original thread once, retains its
canonical stage/history and suite records, and preserves exact relational
contact/athlete evidence. Unknown stages block mapping instead of guessing.
No family or athlete is matched by name, phone, sibling order or a first row.
Existing display overrides are retained. Existing Lost/Enrolled *stages* do
not infer a sales status or value: migrated statuses start Open and estimates
are unset, deliberately separating lifecycle evidence from sales judgments.

The mapping does not delete or replace source records. Before any shared
promotion, review this table and the unmapped-record check, export the original
records, and obtain approval for a specific location. Reversal of an unactivated
mapping removes the sales projection and restores the pre-sales Contacts
function; the original thread/suite history remains. After sales writes, do
not drop the new tables: preserve/export independent deals and audit events
and reconcile them before any rollback. There is no automatic live reversal.

## Operational and identity invariants

- Only managers configure pipelines/stages. All authorized location CRM staff
  can create/edit/move opportunities. Corporate private access is denied.
- Every stage is identified by UUID and pipeline UUID; metadata names/order
  are not operational meaning. Only protected default stages have a `semantic`.
- Default booked/attended stages check actual evaluation-service bookings;
  default Enrolled checks an active native membership for the exact athlete.
  No sales mutation writes bookings, memberships, attendance, Stripe or outbox.
  A custom stage called Enrolled/Paid has no operational side effect.
- Mapped evaluations retain the original thread and canonical semantic path.
  Native stage observers synchronize only the mapped evaluation opportunity,
  never other independent deals sharing that thread. The existing workflow
  stage emitter remains connected to mapped evaluation changes.
- New contacts use `sales:<UUID>` and require neither family nor thread.
  Existing `family:<UUID>`/`thread:<UUID>` contacts use the existing verified
  projection. Optional athletes and conversations must belong to the exact
  selected contact. Linking a conversation confers no messaging permission.
- Values are optional, nonnegative sales estimates, not collected cash.
  Currency is a required three-letter uppercase code. UI totals and estimate
  ordering keep currencies separate; unset values are not invented zeroes.
- Version checks reject stale opportunity/configuration edits. Location locks
  use the existing booking-then-CRM ordering. A retry key is bound to exact
  payload and actor and cannot emit a second event.

## Archive contract

There is no hard-delete command. Preview returns affected opportunity, workflow/
pinned-run and saved-list counts. Both new ID references and legacy stage-label
references are inspected conservatively. Operational default stages/pipeline
are protected because the existing operational reports depend on them.
Archive is safely blocked when rules/reports depend on the configuration.
Archive operations and all saved-list writes share the location's Contacts
transaction lock. A table-level reference guard rejects unknown or archived
stages, including advanced negative conditions, even for older list writers.
Active stage/pipeline row share locks prevent stale repeatable-read validation.
The two-session acceptance tests exercise both list-first and archive-first
commit orders; either the archive is blocked or the new list is rejected.

Apply requires an identical, recent, actor-owned preview; versions and a
fingerprint of affected opportunity IDs/versions are rechecked. A changed
cohort requires another preview even if the count stayed the same. Occupied
stages/pipelines require an active non-operational destination outside the
archived entity. Reassignments are atomic and each affected opportunity gets
its own version and durable transition. No rules are silently rewritten.

## Stable workflow-consumer event contract v1

`crm_sales_events` is an append-only-by-permission transactionally written
event log. Authenticated callers cannot insert/update/delete its rows.
`crm_sales_event_feed(location, after_timestamp, after_id)` exposes at most
100 events in ascending `(happened_at,id)` order after checking location
permission. Workflow draft work must consume this log, **not** derive deals
from phone numbers or treat a generic thread event as every deal on a contact.

Fields on every event:

- `id`: globally unique event UUID; the deduplication identity.
- `contract_version`: `1`.
- `kind`: `opportunity.created`, `opportunity.stage_changed`,
  `opportunity.status_changed`, or `opportunity.updated`.
- `opportunity_id`, `contact_id`, `location_id`: exact persisted identities.
- `pipeline_id`, `previous_pipeline_id`, `stage_id`, `previous_stage_id`.
- `status`, `previous_status`: independent Open/Won/Lost/Abandoned values.
- `actor`: authenticated user UUID, or null for native/system/import activity.
  Null is not assigned a fabricated staff actor.
- `happened_at`: database transaction timestamp.
- `before_data`: previous opportunity snapshot (null for creation).
- `after_data`: new opportunity snapshot, including revision `version`,
  optional thread/athlete/owner, source, decimal estimate/currency and dates.

When stage and status change together, kind is `opportunity.stage_changed`;
both previous/new stage **and** status remain in the envelope. Consumers must
inspect both, not assume only the named field changed. Stage rename/reorder
does not mutate opportunities and produces **no** opportunity transition.
No-op opportunity saves also produce no event.

Consumers deduplicate by event ID, pin opportunity/version and location, and
must not fan a single opportunity event out to sibling deals. Timestamp
cursors are pagination cursors, not commit-order watermarks: poll with an
overlap window and event-ID deduplication so a late-committing transaction
cannot be missed. Delivery/acknowledgement, new trigger rules, publishing,
loop policy and opportunity-aware actions belong to the existing workflow
runtime draft; this release does not auto-enroll independent deals or send.

## Verification

`portal/tests/crm-sales-database.sql` is rollback-only, using private fixture
managers/front desk/corporate identities. It checks mapping/replay, multiple
deals without conversation duplication, estimate currency, version conflicts,
stable operational semantics despite renaming, status/loss reason, exact-ID
links, archive/reassignment, rule dependencies, permissions and immutable audit
access. Existing contact/recipient acceptance remains unchanged and is run
alongside this suite. The separate synthetic browser harness uses the actual
components and handlers but is never imported by the Next application.
