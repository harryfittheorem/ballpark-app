# Per-location mapping and reconciliation decision

**No shared location list or row mapping has been reviewed yet.** There are no
approved location UUIDs in this package. Private fixture locations are not release
candidates by implication. The SQL must reject `[]`, a subset of current CRM
locations, a tenant mismatch, a changed cohort, or any unknown canonical stage.

## Scope decision

Function replacement and triggers are database-global. This candidate is **not a
single-location canary**. Approval must enumerate *every* existing
`crm_locations.location_id` and its exact tenant, plus acknowledge that future
CRM locations inherit the new functions/triggers. A new CRM location needs its
default configuration through a separately approved onboarding procedure; this
package does not silently provision future locations. If a location cannot be
approved, do not run this package; design/review a scoped activation gate first.

For each location, retain a restricted report with these fields:

| Field | Required evidence |
|---|---|
| Target, location UUID/name, tenant UUID | Current authorized catalog/config verification, not a fixture label |
| Source cohort | Source fingerprint plus exact thread ID report from `inspect.sql`; export timestamp and checksum |
| Counts | Threads, unique canonical Contacts, source opportunity metadata rows, source profiles, lists, queued/held/attempting/unknown sends |
| Mapping | Every thread ID, family/kid evidence, proposed canonical contact, pipeline UUID, stage UUID, initial Open/unset estimate |
| Exceptions | Unknown/null stage; malformed owner UUID or due date; ambiguous metadata; invalid family/kid relationship; label collision; source owner not currently authorized |
| Approval | Human reviewer, exact location set, source fingerprint, signed mapping decision, approved maintenance window |
| Reconciliation | Expected/actual mapped IDs and counts; zero missing/duplicate IDs; unchanged source checksum; one creation event per initial mapped deal |

Do not approve while exceptions remain undecided. Invalid optional relations are
not silently “fixed”: the report must explicitly accept retaining thread-only
identity, clearing an unsupported athlete/owner in the projection, or require
source correction under separate authorization. Original source rows/history stay
unchanged either way. The default mapper omits unsupported athlete/owner links;
it never repairs protected relationships.

## Exact deterministic rules

| Original canonical `data.stage` | Stage UUID input (exact case/spaces) |
|---|---|
| New inquiry | `<location UUID>:evaluation:New inquiry` |
| In follow-up | `<location UUID>:evaluation:In follow-up` |
| Evaluation booked | `<location UUID>:evaluation:Evaluation booked` |
| Evaluated | `<location UUID>:evaluation:Evaluated` |
| Decision pending | `<location UUID>:evaluation:Decision pending` |
| Enrolled | `<location UUID>:evaluation:Enrolled` |
| Lost | `<location UUID>:evaluation:Lost` |

UUID = PostgreSQL `md5(exact_input)::uuid`; pipeline input is
`<location UUID>:evaluation`. These UUIDs are deterministic compatibility keys,
not cryptographic authorization tokens. A display label from `kind='stage'`,
`external_key='main'` can supply the stage name, never its semantic. Missing,
custom, misspelled or null canonical stages block mapping; do not normalize
historical labels by guessing. Review any custom-stage source as a separate
mapping revision.

Existing opportunity ID = **thread UUID**. Contact ID follows the exact
tenant/location/family/kid relationship rule in `compatibility.md`. Optional
athlete ID is included only with exact kid→family→tenant/location evidence.
Optional owner UUID must pass the existing `crm_pilot_operator_allowed` authority
check, including the real token-hook dependencies, not a display owner label.

`source`, `next_action`, `due_at` use the existing suite opportunity keyed by the
thread UUID (callback is the documented next-action/due fallback). Preserve the
source record and all original events; no legacy history is converted into
invented transitions or actor attribution. Unknown due-date formats or invalid
UUID casts abort the transaction; reconcile before approval.

All mapped sales statuses start **Open**, estimates **NULL**; currency defaults
to USD as a denomination, **not** a claim of value or payment. Even historical
Enrolled/Lost stages do not infer Won/Lost sales judgments, cash, loss reasons
or closed dates. No booking, attendance, membership, consent or billing record
is created/modified by mapping.

## Safe reruns and independent deals

`mapping-body.sql` has no publicly callable mapping function. It runs only for
the explicitly approved temp-table locations, after transaction-wide source locks
and fingerprint comparison. Pipeline/stage deterministic identity conflicts fail.
An opportunity conflict on its exact thread UUID is accepted only if it already
is the same legacy deal in the same location with the same thread. Other
conflicts fail atomically. The unique legacy-thread index prevents duplicates.

A mapping-only replay leaves staff-edited deal fields and audit history intact:
it inserts only missing rows; it does not reset status, stage, value or version.
Rehearsal must prove identical deal/event counts after a second mapping and
preservation of an intervening deliberate sales edit. A full candidate rerun
intentionally fails the prior-install guard; do not confuse that safe refusal
with a replay bug or remove the guard.

Independent deals use new UUIDs, can share a conversation, and are never swept
up by source thread/suite observers. Custom opportunity values remain keyed to
their original exact opportunity UUID. Existing thread-subject values are not
duplicated into unrelated independent opportunities.

## Snapshot signoff

The final signoff attaches the complete per-location report and exact
`approved_locations.json` array of objects
`{"location_id":"<verified UUID>","tenant_id":"<verified UUID>"}`.
These are input placeholders, not usable defaults. Do not check customer mapping
exports or operational backup files into this repository.
