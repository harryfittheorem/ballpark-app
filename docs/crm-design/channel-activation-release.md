# Communication Channels: release and owner checklist

## Current release status

**The owner's real-account test journey is blocked, not ready for use.** The
implementation does not provision platform keys, apply shared SQL, register a
Google callback, connect a real mailbox, configure a real number, send messages,
activate real channels, or start workflows.

Read-only workspace inspection on 2026-12-05 identified the configured external
Supabase target as `exjcwvvglthnxerzpukw.supabase.co`. REST metadata checks found:

| Requirement | Observed state | Release action |
| --- | --- | --- |
| Existing connection storage | Accessible | Preserve existing rows/ciphertext |
| Google mailbox/state storage | Accessible | Preserve grants and state isolation |
| Channel diagnostics | Missing from the exposed schema (404) | Apply reviewed additive repair |
| Connection lease table | Missing from the exposed schema (404) | Apply reviewed additive repair |
| Messaging lifecycle storage | Not released (404) | Apply reviewed lifecycle release |
| Platform credential key | Not present in the current workspace runtime | Recovery/provisioning approval required |
| Google application values | Client, project and secret present; values not disclosed | Presence is not provider validation |
| Normal callback registration approval | Not recorded | Confirm exact callback and application requirements |
| Applied migration history | Not accessible through the exposed REST schema (406) | Engineering must inspect through an authorized SQL/admin channel |

Deployment metadata identified `https://ih.fittcoaching.ai` as the public portal.
This is URL/visibility evidence only, not a claim that this branch is released
or that production secrets/providers have been validated.

The historical migration version `20261205000000` has two source files
(marketing and diagnostics). **Do not rename, delete, or mark an applied version
again based on its name alone.** No history repair or blanket migration push was
run here.

### Merge safety

`supabase/release-approvals/crm-channels.pending` makes the post-merge script skip
its otherwise automatic shared-database push. This also defers other pending
shared migrations: merging code is not approval to apply a mixed migration
backlog. Dependency installation, local staging-calendar maintenance and builds
retain their existing behavior. Do not run the post-merge script as a release
test: its existing unrelated deployment operations have real external effects.

Remove the marker only after an explicitly approved, target-verified release
and history reconciliation. Never bypass it just to make a connection badge
green. The marker does not prevent a human from running an unapproved manual
push; release operators must follow the scoped procedure below.

## Engineering-owned prerequisites

These are not steps for a facility owner to perform.

1. Confirm the target, applied history and actual object definitions/privileges.
   The same database may serve the published application and task forks.
   Compare the calling release's connection contract before applying changes.
2. Inventory whether encrypted credentials/grants already exist **without
   exporting their values**. Recover and validate the original
   `CRM_CONNECTION_KEY` through the secure platform process if ciphertext exists.
   Never generate a replacement master key over existing ciphertext. If there
   is demonstrably no ciphertext and the owner separately approves provisioning,
   provision a 32-byte key represented as 64 hexadecimal characters. This
   implementation provides no key reset, replacement or rotation operation.
3. Review and apply only the explicitly approved additive files, in order:
   - `20261205120000_crm_channel_release_repair.sql`
   - `20261205120100_crm_normal_mailbox.sql`
   - `20261205120200_crm_messaging_lifecycle.sql`
   They are in `supabase/migrations/`. The repair is uniquely versioned and
   additive/idempotent over either existing diagnostics or the missing-object
   target. It preserves records, restricts table/functions to service role,
   retains 90-day / 10,000-per-location diagnostic cleanup and restores private
   rehearsal RPC access boundaries. The other files extend existing mailbox
   storage and add separate channel/test/attempt/action/receipt storage.
   Reconcile exact-file application with migration history after verifying
   success; do not rewrite the old duplicate-version history blindly.
4. Verify the existing separate Google web OAuth client in the existing project.
   Do not replace the project, unrelated OAuth client or shared consent branding.
   Normal callback: `https://ih.fittcoaching.ai/api/crm/gmail/callback`.
   The staging callback ending `?preview=1` is different and stays separate.
   Ensure the portal uses its approved canonical HTTPS origin
   (`CRM_PUBLIC_ORIGIN`) when behind a proxy.
5. Confirm Gmail API availability and these exact scopes:
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/gmail.send`
   Confirm audience, testing-user restrictions, Workspace administrator policy,
   and any Google verification required for **this** app/account. Not every
   internal or limited testing application has the same verification needs.
   Only after verifying registration, record
   `CRM_GOOGLE_NORMAL_CALLBACK_APPROVED=true`. This records engineering review;
   it is not a substitute for successful real mailbox authorization.
   The simplified customer setup also requires the separately approved
   `20261209000000_crm_simple_channel_onboarding.sql` release. It adds a
   service-only enable action without requiring a test/reply, retains existing
   dispatch and consent guards, and does not activate any channel by itself.
   The server checks its release marker before making any SMS routing change.
   Existing test/pause/off controls remain available while that update is pending.
6. Verify scoped access to the new service RPCs and catalog-readiness result.
   Confirm unauthenticated/authenticated direct table and service RPC access
   remains denied. `crmContext` validates the normal Supabase user/session and
   existing location grants; it never uses a staging cookie for normal OAuth.
7. Before a real SMS test, separately approve an existing dedicated SMS sender,
   callback host reachability and exact SMS impact. The configured SMS callback
   is `/api/crm/messaging/callback?location_id=<authorized location>`, with a
   per-attempt parameter on status callbacks. No number is purchased.
   Twilio trial verified recipients, US local A2P 10DLC and toll-free verification
   restrictions depend on the sender/account/destination. Owner confirmation
   is not a provider-issued registration certificate.

### Calling contract

Normal SMS setup writes only `SmsUrl` and `SmsMethod` after explicit approval.
It rejects an SMS-application-controlled number, verifies route fingerprints,
and verifies that voice URL/method/application/trunk values were preserved.
Calling continues to own its existing binding, voice routing and policies.
SMS-only account metadata uses separate fields, not the calling number binding.
Both use the existing connection-change lease. Account reconnects remain
paused and cannot silently substitute a different bound account.

A routing write is marked uncertain before contacting Twilio. An interrupted
operation leaves messaging off; an explicit account-health inventory inspection
is needed before a fresh routing review. Health inspection never repairs routes
or sends a message.

## Owner checklist after engineering release

No scripts, SQL, secret editing, technical location IDs or rehearsal screens are
needed for these steps.

1. Open the correct facility's **Communication Channels**. Resolve any displayed
   platform blocker with Clubhouse before entering account credentials.
2. **Connect Twilio** with the facility's account, or **Connect Gmail** and approve
   the expected facility mailbox in Google. Connection does not enable sending,
   message access, calls or workflows. Review the account/mailbox and inventory.
3. Choose **Test connection** separately for text or email. Enter your own or an
   explicitly approved staff recipient, timezone and contact window. Review
   real-message charges, consent and applicable provider restrictions.
   For SMS, explicitly approve the dedicated sender and SMS callback impact.
4. Enable the bounded test. It lasts **one hour**, permits at most **three
   approved recipients** server-side, and caps the location/channel at **five
   attempts per 24 hours** (the UI currently approves one recipient and defaults
   to a smaller cap). Nothing sends automatically. Choose **Send test SMS** or
   **Send test email** to send the first message, then reply from the approved endpoint.
5. Review evidence. Queued is not sent; attempting/unknown is not permission to
   resend; provider accepted is not delivered. In particular, Gmail acceptance
   never establishes inbox delivery. **Recheck status** observes evidence only.
   SMS callbacks can establish delivery; received replies appear on distinctly
   labelled test contacts in normal **Conversations**. Gmail reply checks inspect
   only known outbound conversation threads during the enabled period.
6. Choose **Turn off testing** whenever needed. Unknown attempts and signed
   callbacks remain available; pausing/off cannot recall provider-accepted mail.
7. After current-connection tests pass, choose **Enable customer messaging** for
   the desired channel. Review the actual sender/mailbox, policy, consent and
   provider restrictions, then confirm. SMS requires provider delivery plus a
   reply; email requires provider acceptance plus a reply. Evidence expires
   after 24 hours and is invalidated by a new connection/test scope or failed
   current test. A connected badge alone cannot activate a channel.
8. In **Conversations**, compose a new eligible customer/prospect message. Normal
   permissions, reviewed recipient identity, channel consent, STOP/suppression,
   recipient/facility local hours and shared contact limits are enforced at
   dispatch. Email permission is explicitly recorded for the exact address;
   a family/athlete record is not required for reviewed prospects.
9. **Pause messaging** separately for text or email to stop future dispatch and
   new Gmail polling. Resume customer messaging requires current readiness and
   a fresh policy review. Paused tests must be turned off and restarted rather
   than silently promoted to live. Neither activation nor resume releases old
   queues, promotes staff test records, enables workflows or starts campaigns.

## Recovery and rollback

- Do not resend an unknown attempt. Gmail reconciliation searches a deterministic
  RFC Message-ID; signed SMS receipts remain bound to the saved attempt. When a
  lost SMS response has no provider identifier or callback evidence, its outcome
  remains unknown pending provider investigation, not failed or safe to retry.
- Disconnecting stops connection use but preserves encrypted reconciliation
  material and evidence. Revocation is separate and may affect other locations
  authorized to the same Google mailbox/application. A failed revocation is
  reported as unconfirmed, never as revoked.
- Pause/off is available independently of encryption/connection readiness once
  lifecycle storage exists. Do not erase attempts, callback records or grants as
  a shortcut around an uncertain operation.
- For application rollback, first pause both channels, retain this additive
  schema and encryption key, stop Gmail polling and preserve signed callbacks.
  Keep the old-queue guard in place. Reverting application code is not permission
  to restart a legacy SMS worker. Observe/reconcile in-flight attempts first.
  Provider routing restoration is a separately approved action, never automatic.
- No drop/down migration is supplied: deleting grants, diagnostics or attempts
  would destroy evidence. New grant refreshes are lease-protected and cannot
  resurrect a disconnected/replaced mailbox.

## Evidence matrix

| Area | Automated / simulated evidence | Real provider / owner gate |
| --- | --- | --- |
| Readiness | Safe missing-key, schema and callback states; status reads do not contact providers | Current workspace is blocked as listed above |
| Twilio connection | Existing isolated account/encryption/revision/lease regressions; SMS-only route double preserves voice | No new real account, number or routing verification |
| Normal Gmail | Isolated real SQL plus token/profile doubles; normal context without staging cookie; PKCE, session changes, replay, cancellation, expiry, concurrent callback/start, scope/identity, encrypted grant and disconnect/revoke checks | No normal-location real Google consent or new provider grant |
| Staff first sends and replies | Isolated lifecycle SQL and provider-protocol doubles; no fabricated inbound/family/athlete prerequisite | No real staff message sent or received by this implementation |
| Activation/pause | Connection/sender/time-bound evidence; per-channel state; STOP/consent checks at begin; legacy queues blocked; no workflow activation | No real customer channel activated |
| Gmail reply access | Known-thread metadata first; exact sender/time/thread validation; current enabled-period enforcement | No unrelated mailbox history accessed |
| Uncertain results | Durable attempting/unknown state; duplicate begin denied; reconciliation never resends; callback ordering/deduplication | Real provider outcomes require later authorized testing |
| Permission/tenant isolation | Normal-session context and SQL authorization checks; service-only tables/functions | A normal Supabase browser sign-in is a separate check from isolated UI doubles |
| Checks | Regression suite, focused final tests, lint, TypeScript/production build | See final verification notes below |

### Verification notes

The regression command covers 117 cases after adding the missing-schema,
lease ownership and diagnostic retention repair check. The isolated repair test
starts with absent tables, reapplies the repair over existing history and checks
the 90-day / 10,000-record retention bounds. Dispatch tests also prove that the
legacy SMS queue cannot bypass an absent lifecycle row (default OFF), while
the existing calling transport remains excluded from the guard. An outbound
Gmail message cannot count as an inbound reply, including self-mail. After grant
revocation, fresh authorization to the same independently verified mailbox can
recover reconciliation access; switching mailboxes remains blocked while an
attempt is unknown. Reauthorization changes the connection generation and cannot
retry an old send or restore its prior sending scope.

Completion checks also cover an ordinary policy-denied send followed by pause:
only the stable `CHANNEL_RELEASE_REQUIRED` error represents missing schema.
Other conflicts retain the controls and refresh their current revision.
Open conversations refresh scoped metadata every ten seconds without clearing
drafts or invoking Gmail polling. Historical thread/outbox messages remain
read-only alongside current attempt evidence; correlated thread events are
deduplicated, and old queues cannot acquire new dispatch/reconcile actions.
These fixes were verified with targeted asynchronous component/hook regressions,
render checks and isolated SQL, not an additional browser pass.

TypeScript, lint and the production build are part of the delivery checks.
Lint retains existing warnings; production output is separate from the running
development preview.

### Consolidated authenticated desktop/mobile UI check

The check used an authenticated **isolated staging manager fixture**, actual
normal-mode components and in-memory browser API/provider doubles. Only the
browser's serialized `preview` prop was transformed; no server route, identity,
session rule or application auth bypass was changed. All connection/messaging
mutations were answered by the double. This is **not** a real normal Supabase
browser sign-in or provider-verified account.

Passed at 390px and 1440px:

- Missing encryption readiness explanation and blocked account reconnect.
- Twilio transient fake-credential form, one explicit mocked authorization,
  token field removal, saved account and read-only number inventory, without
  configure/test/send side effects.
- Gmail expected-email and explicit-consent gating, safely refused non-Google
  authorization redirect, cancelled callback notice, reconnect state and
  disconnect impact confirmation/cancel.
- Bounded SMS/email test confirmations; enablement without automatic send.
- Explicit first test sends; accepted versus delivery, unknown/recheck without
  resend, duplicate request key reuse, evidence-gated activation and independent
  pause/off.
- No horizontal overflow in the channel controls.

The same check continued after the disposable database needed a managed process.
No messaging worker was started for that profile. Its temporary database workflow
was removed after the check; doubles existed only in the test browser and both
simulated modes ended OFF. Two stale Gmail feedback notices found were corrected
and checked through the cheaper type/lint checks, not another browser pass.

Not browser-verified: successful real Google consent navigation, real mailbox
health/revocation, real SMS callbacks/delivery/replies, normal Supabase sign-in
or a multi-location browser switch. Backend protocol/SQL simulations cover
those authorization and lifecycle boundaries where applicable; real providers
remain gated by the separate approvals above.
