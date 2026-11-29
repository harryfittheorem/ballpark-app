# GHL-familiar Pipeline and Workflow design review

## Goal and scope

Infinite's staff already use standard GoHighLevel. Preserve recognizable
navigation, terminology, information density and task sequences so adopting
Clubhouse requires less retraining. The supplied Opportunities board and
Workflow Builder screenshots are the references; this is not a proposed
replacement with a different operating model.

This review is **design only**. Sample opportunity changes, workflow edits,
tests, saves and activation controls are local to the previews. No contact,
booking, communication, provider route, permission or running automation changes
are authorized or performed by this work.

## Comparison sources

The Current Pipeline and Current Workflow frames extract the actual rendering
branches from the working CRM, shared Card wrapper, styles and inherited staging
theme. API operations are stubbed and records are fictional. They preserve the
current pipeline's three native stages and the existing linear inquiry
follow-up semantics. The source application's shared dark cards also expose a
contrast mismatch within its light staging theme; this comparison is not a
fix to those live modules.

The proposed frames should preserve familiar GHL task sequences while using
Clubhouse identity and readable foregrounds. References contain third-party
customer information; do not copy those private identities into public previews.

## Functional meaning during later implementation

- **Opportunities:** Keep opportunity stage distinct from a confirmed booking.
  Moving a card must not create or cancel an appointment. Native stages and any
  additional proposed pipeline stages need explicit mapping and validation.
- **Workflow builder:** The existing inquiry sequence is not proof of a generic
  graph executor. Any added visual trigger, condition or action must map to a
  versioned persisted workflow and a supported server-side operation.
- **Save and publish:** Preview changes are not production persistence or
  activation. Later activation must follow the existing authorized role,
  location and provider policies without making daily editing cumbersome.
- **Testing and history:** Prototype sample results are not provider acceptance.
  A working release must use actual enrollment and execution evidence and keep
  uncertain delivery outcomes distinct from success.
- **Safety:** Reuse consent, STOP, private-athlete access, contact windows,
  shared caps, cancellation and idempotency at execution boundaries. Familiar
  presentation is not permission to remove them.

## Review focus

Evaluate whether a staff member familiar with GHL can locate opportunities,
inspect and move work, find workflows, understand triggers/actions, and
distinguish draft edits from activation without a new conceptual model.
Approve the design before starting integration into the working application.

## Delivered preview interactions

- **Pipeline:** Search, owner/source filters, sorting, board/list views,
  drag-and-drop stage movement and a labeled select alternative, opportunity
  detail editing and sample creation. The existing three-stage evaluation
  pipeline remains distinct from the separately labeled GHL-style sample.
- **Workflows:** Open a workflow from its list, edit connected steps, add/remove
  actions, switch settings/history/log tabs and inspect a non-executing plan.
  Settings remain local to each workflow across navigation. Staff holds are
  shown as mandatory, not an optional bypass.
- **Verification:** Four component interaction checks passed, TypeScript passed,
  and the proposed desktop Pipeline and Workflow Builder rendered without
  browser errors. No provider or database acceptance is implied.

The proposed Workflow canvas opens directly in the builder; **Workflows list**
returns to the sample list. All preview changes reset on reload.

## Approved staging integration

The creator approved both designs and subsequently authorized integration into
staging. The working Pipeline and Workflows navigation now uses the graduated
layouts only in staging; the production legacy screens remain unchanged.

- Pipeline uses the existing suite snapshot, configured stage labels, intake
  form and audited stage command. Moves are shown as saved only after server
  confirmation. Lost transitions open the reason/next-action editor rather than
  inventing a loss reason. Canonical booking and enrollment evidence remains
  authoritative. Monetary opportunity values are not invented.
- Workflow editing uses persisted suite workflow definitions and the supported
  server step types. Saving calls the existing draft API; saved authority, SMS
  approval and intent are preserved. New drafts remain selected after creation,
  and unsaved new drafts survive returning to the list.
- Testing calls the server's non-sending simulation for a **saved** workflow.
  History shows persisted run summaries/publication history, not fabricated
  per-step receipts. Publishing is disabled in this integration. Automatic
  owner-assignment actions remain unsupported and are labeled accordingly.
- Built-in location inquiry follow-up, eligibility review, version history and
  internal reevaluations remain accessible through **Open location workflow**.
  Its existing activation settings were not changed.
- Drawers/test dialogs provide keyboard focus containment, Escape/close behavior
  and visible save/failure feedback. Corporate pipeline access hides private
  contacts.

Verification: TypeScript and 14 targeted component/render/theme checks passed.
Authenticated staging sign-in, page, CRM state and suite requests returned 200.
The runtime check made no suite writes; no staging reset, provider activation,
message send, schema change or production rollout was performed.

## Approved Contacts integration

The approved Contacts layout and customer-status/saved-list refinement are now
connected in staging only; production's existing Contacts screen is unchanged.

- Family rows use exact native family/athlete links. Shared names or phone
  numbers never merge identities. Native families without CRM opportunities are
  included in the authorized location.
- Tabs separate sales stage from customer status. Paid groups may overlap for
  mixed households; Leads only excludes paid households. Unknown identities,
  paused/unconfirmed recurring billing and unavailable package expiry appear
  under Needs review. Package eligibility requires positive remaining sessions
  AND no elapsed expiry; known null expiry means no date limit. The isolated
  rehearsal's older membership schema lacks expiry/subscription fields, so it
  cannot honestly populate every paid segment.
- Plan/package and stage filters must match the same athlete. Search, owner,
  source, stage, plan and sort settings persist in private per-user/location
  saved lists, with create, rename/update, delete and version-conflict handling.
- Contact-only creation needs no athlete and uses a stable retry identifier.
  It records no consent, native identity, paid membership or enabled workflow.
  The existing guardian/athlete intake remains available as a separate option.
- Contact profile names, email, notes and contact-level source/owner labels
  persist separately from messaging recipients and opportunity ownership.
  Phone routing is read-only here; profile edits do not verify identity or
  authorize messages. Existing audited opportunity editing is retained.
- Added tables/functions were applied only to the isolated staging database.
  Existing records, fixtures, grants, stages and provider setup were not reset.

Verification: portal TypeScript and 23 targeted component/model/theme checks
passed. Transactional database checks covered persistence, RLS/user/location/
tenant isolation, corporate denial, stale versions, exact sibling links,
contact-only retry safety and absence of queued outreach; all test writes
rolled back. Authenticated staging page and Contacts API requests returned 200,
and cross-location access returned 403. The screenshot tool verified the
public sign-in boundary; signed-in behavior was verified by components, SQL
and authenticated HTTP, not a new browser test run.
