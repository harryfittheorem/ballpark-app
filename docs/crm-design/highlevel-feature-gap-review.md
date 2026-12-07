# HighLevel CRM feature gap review

Date: 2026-12-07

## Scope and evidence

Compared the four supplied screenshots, current portal components and SQL definitions with the official HighLevel and Google documentation linked below. This is a source-level feature review and proposed scope, not signed-in acceptance or proof that every migration/provider feature is active in the shared environment. No provider accounts were connected and no messages, replies, migrations or deployments were performed.

## 1. Contact information and Conversations

### Current implementation

- Contacts has household/customer-status tabs, original search/owner/source/stage/plan controls, Smart Lists, tags, linked athletes, memberships and opportunities.
- The Contacts drawer edits name, email, source, owner label and a private profile note. Phone is deliberately read-only.
- Those edits are display-profile overrides. They do not update message recipients, canonical family identity, login email, payment details or messaging permission.
- Conversations' Edit contact dialog edits name and recipient timezone, not phone/email.
- Linked opportunity cards already offer Open conversation, and the shared callback selects the thread and switches to Inbox. This direction is partially implemented; the missing experience is consistent contact-specific navigation back from Conversations, coverage for all contact types and preserving context.
- Family-only contacts can have no linked conversation. No safe arbitrary match by name/phone should be introduced to hide that fact.
- Messages/internal events and suite audit records exist, but the contact drawer has no unified Activity tab with filters.

### Recommended end-user experience

Use the same contact profile from Contacts and Conversations. Show editable name, CRM email and phone, owner, tags and custom fields. Make the destination used for the next message explicit. Simple corrections should save through one normal interaction, with additional review only for conflicts, shared recipients or queued-message effects.

Do not make ordinary CRM email correction change Supabase Auth login email or Stripe identity. Changing a phone does not establish consent, remove STOP, verify a guardian or automatically reroute queued messages. Preserve historical message destinations. Hold or explicitly review queued sends affected by a recipient change.

Provide Open contact and Open conversation in both directions with exact persisted IDs. Preserve current location, search/list position, selected thread and unsaved drafts. When multiple threads exist, present a meaningful chooser; when no thread exists, allow a properly scoped contact-only conversation without inventing an athlete or matching a stranger.

Activity should combine authorized, persisted contact edits, tags, notes, tasks, opportunity/stage changes, bookings and communication events. Show actor, event time, source and outcome; paginate/filter by type/date/user. Use actual attribution evidence only. Do not invent website visits, email opens or ad-source attribution.

## 2. Custom fields versus custom values

HighLevel distinguishes these capabilities:

| Capability | Meaning | Example |
|---|---|---|
| Custom field | A typed value on an individual contact or opportunity | Preferred training time, program interest, target start date |
| Custom value | A reusable location-level key/value for supported content | Booking URL, facility address, standard sign-off |
| Merge field | A reference resolved from the current contact, opportunity, location or other supported context | Contact name plus facility booking link |

Current CRM has fixed profile fields, tags, template wording and limited workflow filters. No general user-managed custom-field/value registry was found. Arbitrary JSON storage is not a completed feature: definition management, validation, UI, references and execution semantics are also required. Existing workflow validation rejects unresolved placeholders.

Recommended scope:
- Location-scoped Settings for definitions, folders, stable keys, display order, permissions and archive/dependency management.
- Contact and opportunity custom fields: short/long text, number, date, boolean, single/multi-select, email, phone and URL. Unsupported file/signature/rich-object types remain explicit rather than fake inputs.
- Persist typed values with validation and version conflict handling; distinguish unset from empty/false/zero.
- Render/search fields in the contact and opportunity editors; make supported fields available to optional advanced filters, templates and workflow rule pickers.
- A shared safe merge resolver with preview, missing/archived-value errors and explicit resolution timing. Required missing recipients/variables must not silently produce a send with broken wording.
- No arbitrary code, credentials in custom values, changing real channel sender authorization through merge text, or replacement of authoritative memberships/payment facts with manually entered labels.

## 3. Pipelines and opportunities

### Already present

Board/list views, drag/drop and dropdown stage movement, inquiry intake, owner/source search filters, next action/due dates, loss reason, linked conversations and booking/enrollment checks.

### Missing or materially limited

- A single Evaluation pipeline with seven canonical stages, not an ordinary multi-pipeline manager.
- Configuration preserves the seven required labels/order; it is not arbitrary create/reorder/archive stages.
- Opportunity identity is closely coupled to a thread/inquiry. This is insufficient for independent repeat sales or multiple deals for the same contact.
- No complete deal name/value/currency/expected-close lifecycle or independent Open/Won/Lost/Abandoned status model was found in the reviewed opportunity type.
- No complete configurable opportunity field editor or rich pipeline-specific rules.
- Stage automation receives a generic event/thread identity; a durable transition containing pipeline, opportunity, old/new stage and actor is needed for reliable transition-specific rules.

Recommended model:
- Stable pipeline, stage, contact, opportunity and thread identities. A contact can have multiple separate opportunities and a conversation need not be duplicated for each.
- User-created pipelines and stages with names/order, archive and safe reassignment on removal. Preview records, automations and reports affected before destructive changes.
- Keep sales status separate from stage and operational evidence. A manually named Enrolled/Paid stage cannot create an active membership, collect money or mark attendance.
- Preserve current evaluation behavior through a reviewed default-pipeline mapping, not replacement of existing stage history.
- Separate sales value forecasts from actual Stripe cash. Support currency-specific totals and explain missing data.

## 4. Workflow comparison

The native implementation is more than a visual prototype. SQL supports saved/versioned workflows, event enrollment, bounded execution, waits, conditions, reply/timeout, tasks, tags, SMS/drafts, exits, pause controls, re-entry suppression and simulation.

However, the current builder disables Publish, has six trigger choices, filters only source/program/stage and branches only on stage/consent/verified/hold. It does not provide broad HighLevel-style pipeline-specific/custom-field conditions, merge fields, an email node or general opportunity-update action.

Extend the existing engine and existing workflow draft, not another automation subsystem:
- Specific opportunity-created, pipeline/stage transition, status and supported field-change events with durable before/after context.
- Typed AND/OR filters for pipeline, old/new stage, owner, tags, status, value and supported custom fields.
- Implement only offered actions end-to-end: create task, assign owner, add/remove tag, update supported opportunity fields/stage, wait, branch, SMS/email via approved channels and exit.
- Validate dependency references and permission at save/publish and execution. Simulate recipient, sender, resolved variables, branch and timing without any send/enrollment.
- Prevent stage/tag loops and duplicate events; control repeat entry and multiple opportunities on the same household.
- Keep immutable published versions, meaningful changes/impact review and explicit active-run policy. Editing a draft must not silently alter running journeys.
- Show run history and readable held/failed/unknown results with safe retry/cancel. Check opt-outs, consent, quiet hours, location permissions and human takeover at actual dispatch.

Example proposed journey: Opportunity enters Decision pending in a chosen pipeline, owner is assigned and contact has the selected tag -> create a staff task -> wait one day -> if still eligible, unresolved and no reply, send a previewed approved-channel follow-up -> exit on reply or completion. This example is not activation or authority to contact anyone.

Existing draft #608 covers the automation runtime and should be updated/reused. Task #641 remains the broader CRM acceptance effort; these are specific new gap deliverables, not a second seven-phase rebuild. Existing Contacts performance draft #688 remains separate, but new views must be bounded and avoid increasing the full-workspace payload.

## 5. Google reviews

No native Google Business Profile review/reply module was found. Gmail authorization does not authorize Business Profile management.

Use Google's official Business Profile APIs for location-authorized review listing and reply creation/update/deletion. Public Places review snippets or scraping are not substitutes for the managed-location API.

Proposed flow:
1. Platform obtains/validates Business Profile API project access and the required OAuth configuration.
2. Facility manager clicks Connect Google Business Profile, authorizes an owner/manager account and selects the matching verified business location.
3. Reviews screen shows rating, review text/date, existing owner response and pending/error states. Use provider-supplied counts/ratings rather than inventing derived reputation aggregates.
4. Staff compose and preview a public reply, then explicitly post. Editing/deleting a reply is distinct from deleting the review itself, which the app cannot promise.
5. Use bounded background sync, saved permitted content, last successful sync, cooldown/backoff and optionally approved Pub/Sub review notifications. Navigation does not trigger a full review import.

Important provider gates:
- API access is approved at Google Cloud project level. Possessing Gmail credentials is not proof of approval, granted scopes or business ownership.
- Google documents an active/verified profile eligibility requirement for API access applications; confirm current project readiness rather than promising instant authorization.
- Google's Content storage policy permits limited temporary content storage for performance, securely and no longer than 30 calendar days, with restrictions on manipulation/aggregation. Revalidate policy and implement expiry/purge, refresh and disconnect cleanup; no indefinite review warehouse, copied text in durable audit logs or model training.
- Preserve Google attribution and authorization/revocation boundaries. Public replies require prior specific authorization. Start with human-posted replies, not automatic AI responses or rating-gated review solicitation.
- Do not change the existing Gmail client, shared consent setup, callbacks or credentials by implication. Any reuse needs an impact review.
- No Google Business Profile catalog connector was returned by the integration search in this review; this proposal uses Google's documented API, not a claim that Gmail provides review access.

## Delivery order and approval boundaries

1. Contact editing/navigation and Activity address the immediate staff friction.
2. Custom data definitions and customizable opportunities establish stable identities.
3. Extend the existing workflow draft to consume those approved identities and enable a safe publish/runtime path.
4. Google reviews is independent and can be built separately while platform access is resolved.

These are proposed work scopes. No new implementation, shared database migration, real recipient change, messaging/workflow activation, Google OAuth change, public review reply or publishing is authorized by this review. Review familiar UI changes in the existing product before rollout. Tests should cover exact-ID navigation, recipient changes with pending messages, location/role isolation, concurrent edits, field/stage archive dependencies, stage-event replay, loops, opt-out while queued and uncertain provider outcomes.

## Official sources

- [HighLevel contact detail workspace](https://help.gohighlevel.com/support/solutions/articles/155000006651-contacts-all-new-contact-detail-page)
- [HighLevel custom values versus fields](https://help.gohighlevel.com/support/solutions/articles/155000008770-how-to-use-custom-values)
- [HighLevel merge fields and custom variables](https://help.gohighlevel.com/support/solutions/articles/155000004390-overview-of-merge-fields-custom-variables)
- [HighLevel pipelines and safe stage removal](https://help.gohighlevel.com/support/solutions/articles/155000001982-understanding-pipelines)
- [HighLevel pipeline-stage-changed trigger](https://help.gohighlevel.com/support/solutions/articles/155000002493-workflow-trigger-pipeline-stage-changed)
- [Google review operations](https://developers.google.com/my-business/content/review-data)
- [Google Business Profile API prerequisites](https://developers.google.com/my-business/content/prereqs)
- [Google Business Profile API policies](https://developers.google.com/my-business/content/policies)
