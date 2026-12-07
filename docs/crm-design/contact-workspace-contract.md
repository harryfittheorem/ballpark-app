# Unified contact conversation workspace

## Release boundary

This implementation extends the reviewed CRM, not a second CRM. The SQL is in
`scripts/fixtures/crm-contact-workspace.sql`, **outside shared migrations**.
The private rehearsal loader installs it only after checking the local socket's
data directory. No shared SQL, channel activation, provider configuration,
outreach, login/billing changes, merging or publishing is included.

The normal portal uses its existing verified cookie identity and authorized
location list. A live database without the approved functions returns an
explicit release-setup error; it never substitutes synthetic data. A separate
shared-schema compatibility review and approval are required before promotion.

## Exact identity and editing

`/api/crm/contact-workspace` accepts `location_id` and either a persisted
`contact_id` (`family:<uuid>` / `thread:<uuid>`) or an exact `thread_id`. Family
mapping uses the existing location, tenant and kid/family relationship rules,
not a name, phone or email match. Corporate context cannot inspect households.

The shared editor exposes name, **CRM email**, **CRM phone**, IANA timezone,
private CRM profile notes, source and owner label. Profile labels never reassign
opportunity/workflow ownership. Household memberships remain authoritative and
are displayed by the existing Contacts projection.

Commands:

- `profile_save`: exact contact ID, optimistic version, all seven profile fields
  (full replacement, not a partial patch), validated values and
  explicit destination-change acknowledgement.
- `conversation_start`: exact contact ID and version. Reuses existing exact
  threads; otherwise creates one contact-only conversation with no athlete,
  no consent and no workflow/send.
- `recipient_review`: manager-only, versioned, affirmative confirmation plus
  documented permission source. It removes only the correction-specific gate.
  It never grants channel consent or removes STOP.

Versions include linked thread revisions as well as profile changes. The server
locks pending attempts and exact threads before committing recipient changes.
Uncertain/in-flight attempts must be reconciled first. Duplicate destinations
within authorized location projections fail with a readable conflict; no
automatic identity merge is attempted.

Changes update the actual future CRM thread recipient, not just a display
override. Auth login, Stripe customer, family membership, guardianship, verified
relationships, channel-consent facts and STOP remain untouched. Existing
verification cannot authorize a corrected endpoint by itself: a separate
destination-review gate applies even to previously verified households.

Legacy display profiles which differ from actual conversation destinations are
called out explicitly and require the same acknowledgement before synchronizing.
The display-only `contact_save` action is retired rather than left as a bypass.

## Pending messages and historical evidence

- Unattempted legacy SMS/email is held. Old held SMS cannot be released to a new
  endpoint; cancel it and compose a newly reviewed message.
- Queued normal-channel attempts are invalidated as failed/unsent, retaining
  their original endpoint. They are not automatically retried.
- New legacy SMS records capture an immutable destination snapshot. Older
  records without destination evidence remain **not recorded**, not backfilled
  from the current phone.
- Normal attempts retain their immutable endpoint; legacy Gmail replies must
  still match the current CRM destination. An old correspondent mapping cannot
  redirect a historical reply.
- No provider/send is invoked by saving, reviewing or starting a conversation.

## Navigation and drafts

Contacts remains mounted when navigating to Conversations; its filters, Smart
List selection and list position are retained. Inbox remains mounted with
inactive polling stopped. Exact thread navigation updates the thread reference
and opens the thread on mobile, including when that thread was already selected.
Facility switches update the URL scope and clear its prior thread. Browser
back/forward restores only a granted location and a thread present in that
location's loaded state. Invalid links show an explicit error and the mobile
list, never another facility's empty thread pane. Old refreshes and delayed
navigation callbacks cannot replace the newly selected facility.

Multiple-thread options show athlete/contact-only context, stage, available
history/source information and a distinct conversation reference. Identical
historical records are not assigned invented differences.

Unsaved profile drafts are stored by actor/location/mode/canonical contact ID.
SMS/email/internal-note drafts retain their exact actor/location/thread/channel
scope. Version conflicts show latest values beside the retained draft and
require an explicit reapply decision. Refreshing Activity cannot silently
rebase edits. A delayed response cannot overwrite another contact's workspace.

## Activity

The on-demand projection returns at most 50 records with a stable time/ID cursor.
It reads persisted profile events, CRM actions/audits, conversation notes/events,
tag assignments (including exact family/athlete scopes), tasks/callbacks,
opportunity/stage evidence, native bookings and supported communication attempts.
It does not add a full activity history to the initial CRM workspace payload.

Every item carries event time, source, outcome and only the actor actually
recorded. Authorized teammate display names are used when available; missing
attribution remains unknown. Native booking snapshots are labeled as snapshots,
not fabricated booking-change history. Older mutations with no preserved audit
evidence cannot be reconstructed. Website visits, opens, ad attribution and
tracking pixels are not generated.

Type, UTC date range and actor filters are applied before pagination. Displayed
timestamps use the device timezone. Empty results explicitly mean no recorded
evidence, not proof that no interaction occurred.

## Reproducible verification

With the private `CRM isolated rehearsal` running:

```sh
CRM_REHEARSAL_PROFILE=staging python scripts/crm-contact-workspace-upgrade.py
CRM_REHEARSAL_PROFILE=staging python scripts/test-crm-contact-workspace.py
CRM_REHEARSAL_PROFILE=staging node --test portal/tests/crm-contact-workspace-local.test.cjs
node --test portal/tests/crm-contact-workspace.test.cjs \
  portal/tests/crm-contact-workspace-ui.test.cjs \
  portal/tests/crm-contacts.test.cjs portal/tests/crm-live-interface.test.cjs \
  portal/tests/crm-inbox-render.test.cjs portal/tests/crm-channel-ui-recovery.test.cjs
npm --prefix portal run typecheck
```

Database acceptance writes roll back, including tests against the actual
normal-channel lifecycle schema. HTTP acceptance exercises the actual private
text-ID serialization path as well as caller-grant denial.

`node scripts/crm-contact-workspace-browser.cjs` builds a separate, test-only
server on port 3002 (or explicit `CRM_ACCEPTANCE_PORT`). It renders the actual
CRM components and uses actual handlers/private SQL with fixed synthetic staff
sessions. It is not part of the Next application and does not bypass or replace
product authentication. Its request allowlist blocks all sending, calling and
provider actions. It must be stopped after acceptance; the normal Portal dev
workflow is restored. Browser evidence from this harness verifies signed-in
synthetic desktop/mobile navigation, not Supabase login or provider readiness.

### Recorded acceptance result

- 72 automated HTTP/component/regression checks passed, plus three rollback-only
  database suites (workspace safety, existing Contacts behavior and actual
  normal-channel lifecycle).
- Synthetic signed-in browser acceptance verified reload persistence, Activity
  filters, stale-version rejection, exact two-way navigation, retained Contacts
  search/private-note draft, distinct thread references and contact-only start.
- Inbox editor navigation failures found in that pass were fixed and
  specifically rechecked. Final 390px light/dark screenshots verified the
  calling-status wrap fix without another full browser pass.
- A completion-review finding about cross-facility URLs was fixed and covered by
  real-Inbox component regressions at desktop/mobile widths: switch, stale
  responses/callbacks, refresh, back/forward, full reload and denied links.
- The temporary browser workflow was removed and the normal Portal dev workflow
  restarted cleanly. No message/call/provider action was performed. Product
  Supabase sign-in and shared-schema rollout were not exercised or changed.
