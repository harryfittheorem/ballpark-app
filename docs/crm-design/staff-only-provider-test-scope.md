# Proposed staff-only provider acceptance

## Status and purpose

**Phase A completed with read-only checks and unresolved release blockers.**
The final Twilio account/inventory GETs passed, without changing the existing
active pilot. The callback configuration does not match this workspace's
expected callback. See `provider-preflight-results.md`, which supersedes the
older disconnected handoff and the initial guarded stop.
Phases B and C remain unapproved.

Complete the remaining provider evidence for the existing Frisco Academy
self-service CRM work, without rebuilding its setup. Calendar implementation,
offline regression, isolated build and consolidated desktop/mobile checks are
already recorded in the release review. This document does not authorize merge,
publishing, production data changes or customer outreach.

## Do not repeat accepted work

| Provider | Credit the existing evidence | Remaining scope |
|---|---|---|
| Gmail | Real consent, received/replied staff round trip, duplicate sync and same-thread reply mapping passed in the latest November 28 handoff follow-ups | Refresh longevity; separately approved revocation/reconnect behavior |
| Twilio | FITT Coaching confirmed by fresh GETs; two capable numbers; saved sender/staff setup and active pilot retained | Review intended callback target; do not reroute working traffic into this task workspace. Supervised SMS/voice/STOP acceptance remains separately gated |
| Anthropic | Alternate account passed live model metadata and one bounded synthetic draft through the adapter | No additional model call proposed; automatic generation, tools and sending stay paused |
| Meta | Existing app selected; Clearwater Page is explicitly metadata-only | Verify existing app/Page identity and permitted metadata access only; no lead retrieval, callbacks/subscriptions or Page traffic routing |

The older handoff paragraphs predate some successful Gmail follow-ups. Use its
latest evidence, not a repeated consent/send exercise. A provider's accepted
message state is not delivered/read evidence. A connected account is not a
working phone round trip.

## Phase A — proposed read-only preflight

This is the recommended first approval. It authorizes **no sends, calls,
connection changes, new grants, revocations or routing edits**.

1. Inspect the existing staging connection's safe metadata, designated operator,
   readiness, paused state, approved staff mappings, current contact policy and
   pending/unknown attempts. Do not retrieve or display stored credentials.
2. Confirm the current Twilio account still matches FITT Coaching. Inspect
   existing number capabilities and routes without binding or modifying them.
   Do not buy a number or use an existing customer-traffic number for tests.
3. For Gmail, first inspect sanitized evidence for a successful token refresh
   after the earlier token expired. If that evidence is absent, do **not** count
   the old consent as a refresh pass. A bounded read of the exact already
   approved staff thread may exercise automatic refresh, but only if the current
   UI/adapter can guarantee that narrow scope. No broad mailbox resync, inbound
   customer ingestion or outbound email is authorized. Otherwise report blocked.
4. For Meta, inspect only existing app/Page identity and permitted metadata
   under an already authorized grant. Stop if new permissions, account sign-in
   or lead access would be required.
5. Report each item passed or blocked, with sanitized timestamps/provider IDs
   and no message bodies, secrets or private customer data.

An expired connection is a blocked result, not permission to reconnect,
replace credentials, change scopes or switch accounts.

## Phase B — separately approved supervised staff rehearsal

This phase is **not** included in Phase A approval. Before starting, record:

- The dedicated, non-customer Twilio sender selected in the existing UI.
- Two distinct consenting staff handsets and their owners, including a callback
  handset different from the sender and the other staff handset.
- The exact participating staff operator and their usable existing login.
- The agreed test date, each participant's timezone and overlapping contact
  window, current SMS/email and voice policy, remaining attempt allowance, and
  any trial verified-recipient or messaging-registration constraints.
- Approval for the precise staging-number webhook changes shown by the existing
  route preview and the intended restoration plan. Preserve the prior route
  snapshot. Never change a number carrying customer traffic.

The fresh local preflight found **09:00–18:00** windows for both channels,
with **5** saved for text/voice and **3** for Gmail. Preserve both policies;
do not treat the Gmail cap as the saved SMS cap or raise either. Verify the
actual shared-budget behavior and current approval before any test send.
Voice rules remain separately enforced. Spread tests across approved days if
limits are reached; never reset counters.
Staff consent here is not customer marketing consent or guardian verification.

Test messages and calls can incur ordinary provider usage charges. This scope
does not approve number purchases, deposits, top-ups or plan changes.

| Check | Exact bounded action | Passing evidence |
|---|---|---|
| SMS inbound and reply | Staff handset A sends one clearly labelled test to the approved dedicated sender; the approved operator reviews and sends one reply to A | Actual inbound signature/thread, unique provider IDs, delivered receipt and staff confirmation of receipt; no duplicates |
| Staff voice call | One supervised connection between approved callback handset B and A, through the current calling UI | Both staff confirm the intended call legs; actual status callbacks and one CRM call record; no recording/transcription |
| Missed call and callback | One staff-generated missed inbound call, followed by its explicitly reviewed callback | Persisted missed-call/task state, correct callback handset and final result; no autonomous dialing |
| Booking suppresses follow-up | Create one explicitly identified staff-only follow-up while dispatch is held, then commit an isolated synthetic lead appointment | The follow-up is suppressed before any provider attempt; canonical booking/reminder projection is correct; no membership/charge implied |
| Delivery recovery | Inspect the accepted/delivered test record and perform a controlled worker restart if safe | Durable final state; no second provider attempt after restart. Do not manufacture a real timeout or retry an unknown send |
| STOP and disconnected safety | After other SMS checks, pause/local-disconnect the staging channel and have A send STOP to the same dedicated sender | Actual provider-signed STOP is retained; further outbound to A is blocked without a provider attempt. The provider may send its standard opt-out acknowledgment |

Before unpausing anything, review all existing held/queued/unknown records.
If enabling the worker could dispatch an unapproved record, **stop and keep it
paused**. Do not delete history, release old messages, blindly retry unknown
outcomes or broaden recipients to make the test work.

Leave the pilot paused afterward. Preserve signed receipt/STOP handling and
the existing encrypted history. Restore only the approved dedicated sender's
previous routing when the agreed receipt/STOP observation is finished and
restoration is safe. Report any route deliberately retained rather than
silently abandoning it.

## Phase C — separately approved Gmail revocation

Revoking the app's Google grant can affect this same mailbox at other locations
using the application. Do not revoke it as part of routine verification.

1. Confirm the mailbox owner, all affected uses and explicit approval for the
   interruption. If the grant is shared or impact cannot be established, remain
   blocked; do not assume location-local revocation.
2. Preserve connection/message/attempt history and inspect uncertain attempts.
3. Use the existing UI's explicit revoke action. Verify the provider response
   and that further app access is denied, without sending a test email.
4. Reconnect only with a **separate, explicit restoration approval**, through
   the existing UI and same mailbox; verify recovery using the bounded approved
   staff thread. Do not alter the shared Google project/client or consent scopes.

The earlier exposed Google client secret's revocation is also not independently
confirmed. That is a distinct owner/platform security follow-up in the existing
self-service work; this proposal neither displays nor rotates any secret.

## Evidence, stopping rules and release decision

- Keep new evidence in the existing self-service acceptance ledger and reconcile
  it into the calendar release report; do not create a competing implementation.
- Stop on identity/route mismatch, customer content, an unapproved recipient,
  missing consent, quiet hours/caps, unexpected costs or an uncertain outcome.
- Record blocked checks honestly. Metadata, fixtures and browser doubles never
  substitute for handset delivery or provider revocation.
- Meta lead retrieval and autonomous assistant operation stay disabled/outside
  this scope. Gmail approval does not authorize Google Calendar access.
- No merge or publication follows automatically. Required provider gates and
  the final candidate/report review must still pass.
