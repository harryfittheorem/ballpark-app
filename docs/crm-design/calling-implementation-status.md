# Contact-first calling: implementation status

Updated December 5, 2026. **Engineering delivered for merge; the creator elected
to perform manual voice/AI acceptance after enabling the required services.
Not a production activation or claim of provider-verified audio.**

The user approved starting the simple contact-first implementation. This is the
actual Clubhouse CRM, not the rejected standalone interaction simulation.

## Merge handoff

The creator explicitly requested merging before the remaining live audio tests
and will test manually on main after enabling voice/AI. This changes ownership
of the remaining provider acceptance; it does not convert blocked checks into
passes. Engineering build/regressions passed, including the rejection and
out-of-order status fixes.

Merging tracked code does not transfer the private rehearsal database, encrypted
provider credentials, per-environment voice application setup or approval data.
Verify the approved facility/staff-test setup in main first. No shared migration,
incoming routing change, family outreach or production activation is authorized
by this merge. Continue to use only explicitly approved staff recipients.

Manual acceptance should cover both My phone and browser/headset, No agent by
default, distinct staff/customer answer evidence, separate AI and recording
consent, private listening suggestions, staff-invited public speech, pause/remove
without dropping humans, and one reviewed booking with no duplicate effects.
Live audio latency/accuracy, native speech/recording access and provider retention
behavior remain unverified until those checks actually succeed.

Final merge checks also hardened deletion/expiry to scrub private questions and
reviewed speech from background jobs/effects while retaining only resource IDs
needed for cleanup. Late job/effect completions cannot recreate deleted text.
Recording callback URLs carry their originating consent generation; signed
callbacks validate that generation against a dispatched recording effect before
inserting/updating the recording. Regression cases cover callbacks arriving
before create responses, prevention of duplicate live/batch transcription, and
text removal across pending, in-flight, completed and failed work. All 26 focused
calling checks and the rebuilt portal passed after rebasing onto main.

Retention is enforced when content is read, not only when the cleanup worker
runs: expired transcript, suggestion, proposal and recording lists are hidden,
and playback authorization rejects expired recordings before provider access.
Exact-ID recording deletion alone has bounded backoff/recovery (five attempts),
including recovery after a worker crash and treating provider 404 as already
deleted. Exhausted cleanup is shown explicitly, with an authorized **Retry
provider deletion** action. Uncertain call/recording creates are never requeued
by this cleanup mechanism. Timeout/5xx, repeated worker passes, exhaustion,
manual recovery and expiry before housekeeping have regression coverage.

## Staff-test result and current blocker

On December 5, the creator approved the staff-test disclosure, Twilio native
speech/Deepgram plus existing Anthropic processing, separate per-call AI and
recording consent, and one-day retention. Two controlled My phone/No agent
attempts were rejected before either human leg connected. The instrumented
second attempt returned **HTTP 403, Twilio code 10005**. Both logical sessions
are closed; neither attempt started AI, recording or transcription. No further
dialing is scheduled, and no routing or shared schema was changed.

[Twilio's official 10005 guidance](https://www.twilio.com/docs/api/errors/10005)
says voice calling is disabled for the account; possible causes are a missing
approved Primary Customer Profile or account review. Account status `active`,
an owned voice-capable number and successful application/key provisioning are
not evidence that outbound calling is permitted. The account owner must resolve
the applicable restriction before staff-only audio testing can resume.

The failed attempts also exposed stale UI evidence: a definitive rejection could
remain labeled “Waiting to dial.” Terminal evidence now survives out-of-order
contact/poll reads, and definitive pre-leg rejections end the native session
without inventing human answer or duration evidence. These paths have regression
coverage. Live bridge, browser microphone, STT/TTS, AI and recording acceptance
remain **unverified/blocked**, not passed by the successful engineering build.

## Current build

- Contacts drawer: **Call** beside **No agent / Agent listens / Agent can speak**.
  A contact with multiple linked conversations requires an explicit conversation
  choice. No athlete, family or conversation is guessed from a phone/name.
- The Conversations header has the same control. The older tools path reuses it,
  rather than retaining a second, less-protected dialing button.
- **My phone** uses the existing reviewed staff-first callback bridge and facility
  sender. Its worker/allowlist/consent/location/operator restrictions remain.
- A compact persistent panel stays attached to the original contact/location.
  Staff and customer receipt evidence remain separate. Staff answer never means
  customer answer; network answer is not proof a human rather than voicemail answered.
- Queue cancellation uses the existing authorized pending-item handler. Attempted
  calls cannot be cancelled as if they had never dialed.
- Provider hang-up uses the exact ledger-bound human legs and verified facility
  account. Legacy calls retain their parent/child checks. An
  accepted hang-up request is not a confirmed end. Handset mute/keypad stay on
  the handset; there are no fake browser controls.
- Voice-permission recording is a separate action and does not start a call or
  imply AI, recording or transcription consent.
- Start keys are retained across an uncertain response/remount. Only the matching
  operation evidence clears that uncertainty; status refresh never retries dialing.
  An atomic operator-scoped check blocks a second call across contacts/locations.
- Idle screens do not poll calling every few seconds. Pending/active calls do.

## Evidence and remaining work

| Capability | Implemented | Verification / limitation |
|---|---|---|
| Contact and conversation controls | Yes | Component/render tests; authenticated desktop/mobile visual QA not yet performed |
| Default No agent; no hidden AI/media subscription | Yes | Off creates no live STT, application participant, model or tool job; independent consented recording/post-call processing remains separate |
| My phone durable queue and callbacks | Native conference adapter over existing dispatch | Separate human-leg evidence; one original outbox intent; uncertain creates are not redialed |
| Operator/location checks and exact call identity | Yes for these endpoints | Forged scope/control tests; existing revocation regression remains passing |
| Queue cancellation | Yes | Handler tests and existing transactional cancellation rules |
| Provider hang-up | Adapter implemented | Fake-provider tests only; real staff-account proof remains pending |
| Browser/headset calling | Implemented | Official SDK, microphone preflight, 90-second outgoing-only token plus one-use permit, actual mute/keypad/end; device/provider proof pending |
| Agent listening/private Ask and suggestions | Implemented | Bounded native STT callbacks and existing Anthropic transport; no global CRM synthetic guard removed |
| Invited public AI speech and media controls | Implemented | Separately tracked application participant/media leg; exact reviewed response only; pause, speech mute, removal and consent withdrawal do not end humans |
| Live STT/TTS/media runtime | Implemented native HTTP adapter | No new SIP/WSS server. Native account entitlement, mixing, latency, echo and real audio remain unverified |
| Consented recording, secure playback, transcript jobs and deletion | Implemented | Per-human/generation segments; batch only without a live STT attempt; server proxy; tombstones and late-event idempotent deletion |
| Agent availability-to-confirmed-booking flow | Implemented for existing lead calendars | Shared assistant tools/propose-confirm, exact thread/athlete, immutable review, fresh slots and actual domain outcome. Other lesson/rental types use normal calendar |
| Provider latency, accuracy and actual total-cost measurements | No | Architecture review contains estimates, not measurements |
| Production/shared-database activation | No | Not authorized by starting isolated development |

## Isolated schema, not an automatic shared migration

`scripts/fixtures/crm-contact-calls.sql` and `scripts/fixtures/crm-voice/` add
calling helpers and the durable voice ledger to isolated PostgreSQL. The local
rehearsal startup and `upgrade-calling` command load it without changing fixtures,
provider setup, grants or routing. Post-merge setup invokes that **local-only**
upgrade if staging is already running.

It is deliberately **not** in `supabase/migrations`: the existing post-merge
script automatically pushes that directory to the linked database. Shared-schema
activation requires separate approval and compatibility checks. A regular
connected portal without these functions returns an explicit release-unavailable
response rather than falling back to another sender, simulation or transport.

Do not run the complete post-merge script merely to test calling: its existing
unrelated remote migration/deployment steps are outside this approval.

## Previous contact-control milestone checks

- `npm --prefix portal run typecheck`
- `npm --prefix portal run build`
- `node --test portal/tests/crm-calling.test.cjs portal/tests/crm-calling-ui.test.cjs portal/tests/crm-inbox-render.test.cjs portal/tests/crm-contacts.test.cjs`
- `CRM_REHEARSAL_PROFILE=call-tests node --test portal/tests/crm-calling-ledger.test.cjs`
- `CRM_REHEARSAL_PROFILE=call-regressions npm --prefix portal run test:crm`
- `node --test portal/tests/agent-delegation.test.cjs portal/tests/crm-anthropic.test.cjs`

Those checks passed at the earlier contact-control milestone; they do not prove
the new voice adapter.

Current verification (December 5, 2026):

- Production build passed after the complete adapter/UI implementation.
- CRM regression command passed (14 tests); contact/inbox/connection/assistant/
  external-delegation group passed (71 tests).
- Private voice-ledger tests passed (5), including browser and My phone domain
  bookings, concurrent/repeated confirmation, stale speech/tool rejection,
  recording segments, playback audit, late deletion and actual per-leg duration
  fields. Only the disposable `voice-tests` profile can run these resets.
- Mocked protocol tests passed (3): outgoing-only short-lived browser grant,
  one-use permit hash, Off media isolation, speech escaping and unknown-effect
  no-retry/redaction. These are not provider/audio acceptance.
- Signed-in desktop/mobile contacts and compact controls were inspected. The
  rehearsal suite exceeded its old 4 MB local transfer cap; the bounded cap was
  raised to 16 MB without deleting data, with a passing 5 MB regression. The
  mobile header was separated into identity and controls rows. The signed-in
  390 px recheck confirmed the Contact button inside the card, zero horizontal
  overflow, expanded options clipped/scrolled inside the header, and messages
  starting below it. The 45% cap is relative to the conversation, not viewport.
  Bottom safe-area padding now reserves room for the fixed navigation; mobile
  page scrolling to the composer was not rechecked after that final spacing fix.
- After explicit creator approval, the actual approved staff-test Twilio account
  successfully created its TwiML Application and browser API key. The key secret
  is encrypted server-side; no incoming routes/numbers were changed. This proves
  provisioning only, **not** WebRTC, conference mixing, STT, speech or recordings.
- Provisioning left AI speech, recording/transcription and real-context policy
  flags **off** initially. The creator subsequently approved the exact staff-test
  audio policy/disclosure and selected **Approve and test now**; those flags are
  now enabled for the reviewed, allowlisted staff scope with one-day retention.
  Per-call human consent is still required; no blanket recording or AI invitation.
- Pre-dial checks found the saved incoming webhook points to another environment.
  Native call callbacks now use the separately provider-verified voice application
  portal, captured per call with server-bound isolation scope. Incoming number
  routing was not changed. Regression checks cover the actual binding-to-media
  URL, and REST callback-event arrays use repeated form keys, not TwiML syntax.

Provider configuration is environment state, not a Git deliverable. Credentials
must never be committed or assumed to move with a merge. Before testing in a
different environment, reconcile/securely hand off the approved configuration;
do not blindly create additional applications/keys. The post-merge local upgrade
installs private helpers without reseeding; it does not release shared schema.

## Processing, consent and approval boundaries

- The creator approved **staff-only real audio tests**, not family outreach.
  Audio/model processing still requires the reviewed/allowlisted staff contact,
  designated active operator, facility policy/processor approval and the separate
  development-only `CRM_CALL_PROCESSING_SCOPE=approved-staff-only` gate.
- Creating a Twilio API key/application is a separate explicit provisioning
  approval. No number purchase or incoming-route change is needed or authorized.
- Existing `CRM_MODEL_STAGING_ENABLED` and the synthetic-only CRM model guards
  are unchanged. The call adapter has its own narrowly approved staff-test path;
  there is no unrestricted real-family-context switch.
- Live assistance has a 30-second authenticated portal-presence lease, a
  60-minute session limit, a bounded generation budget, 120 model requests and
  120 recording segments maximum per logical call. A lost lease stops the agent,
  not the human call. Removing an agent cancels undispatched work; in-flight
  effects remain accurately recorded and stale responses cannot reach tools/UI.
- Recording and post-call transcription/optional recap are separately consented.
  Stopping AI does not silently withdraw independently granted recording consent;
  both have explicit withdrawal controls.
- Native batch is webhook-only: no transcript storage destination is configured,
  and there is no invented v3 DELETE endpoint. App text and provider recordings
  are deleted; provider processing logs/job metadata/backups follow the provider
  contract, not a false “all vendor data erased” claim.
- Live packets during invited AI speech and a short echo window are discarded,
  and generated speech is labeled/excluded from customer tool context. Staff
  should silence the agent before interrupting or use private Ask; acoustic echo
  suppression and transcription accuracy still need real-device measurements.
- Unknown creates are not retried. “Check provider status” reads only exact known
  resource IDs; missing IDs require signed callback evidence or manual provider
  investigation, never matching by phone number or nearby timestamps.

## Normal manual paths and known exposure gaps

Member lesson/rental availability, general task creation and CRM note/message
proposal wrappers are not invented here. Use the normal calendar, contact note
and composer/callback controls. Recap/follow-up output is a copyable **draft**;
nothing is sent, charged, enrolled in a workflow or saved as a task automatically.
External explicitly delegated MCP direct-execution policy remains unchanged.

## UI-only acceptance checklist for the next authenticated pass

Use an isolated synthetic fixture or separately approved staff-only test scope,
never a family recipient by assumption.

1. Open a contact. Confirm Call and the adjacent No agent default, without opening
   tools or a separate simulation. If multiple conversations are linked, select one.
2. Confirm unavailable browser/agent choices explain missing readiness. Recording
   voice permission must not dial or imply recording/AI approval.
3. With an eligible isolated contact, start My phone once and click rapidly again.
   Confirm one logical call, original conversation association and facility sender.
4. Navigate contacts and locations; the ongoing panel must keep the original
   identity and location, while another call is blocked.
5. Exercise queued cancellation, separate staff/customer evidence, no-answer,
   uncertain dispatch and a late ringing callback after terminal evidence.
6. Lose the start response and reload. Refresh must reconcile its exact operation,
   never dial again because another contact event happens to have a similar timestamp.
7. On browser, test real microphone mute, keypad and hang-up. On My phone those
   controls stay on the handset. Provider receipt, not HTTP acceptance, confirms
   termination. Never treat microphone permission failure as a reason to redial.
8. Invite Listen after disclosure: private Ask, alternatives and booking review
   remain private. Switch to Speak: acquire separate consent, review/unmute and
   explicitly invite one customer-safe response. Silence differs from pause.
9. Remove/withdraw while a response or booking review is pending; no stale work
   may execute. Repeat Confirm and reconnect: one domain booking only.
10. Independently grant/withdraw recording and post-call processing; check actual
    speaker segments, authorized playback, deletion-pending state and late events.
11. Repeat the contact/control layout on mobile. Record UI verification separately
    from actual device audio, native provider acceptance and measured latency.
