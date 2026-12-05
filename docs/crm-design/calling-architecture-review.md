# CRM calling with an optional live agent — architecture review

Review date: **2026-12-05**. Status: **technical reference; contact-first interaction direction revised by creator**.

This is the review required before full UI implementation. It is not a calling
release, provider activation, permission to process real conversations, or
evidence of a working speech stream. No provider account was exercised in this
review. Public documentation was fetched; public prices are estimates, not an
account quote. Existing unrelated marketing edits were left untouched.

## Revised everyday interaction

The creator rejected the standalone simulation as overly complicated. It is
not the implementation brief or an approval prerequisite going forward.
Calling belongs directly on the lead's contact in the existing portal:

```text
Contact name · phone
[ Call ] [ Agent: No agent ▾ ]
```

The small adjacent selector offers **No agent** (default), **Agent listens**
(private assistance, never speaks), and **Agent can speak** (staff-invited public
speech). Browser/headset versus My phone is a compact call preference, not a
new workspace. Once dialing, show only the compact active-call controls and
relevant status. Private assistance appears only when selected. Required
disclosure/consent, permission failures and recovery appear contextually.
Readiness, provider wiring and test controls do not belong in the daily UI.

Official HighLevel references checked for this revision:

- https://help.gohighlevel.com/support/solutions/articles/48000981431-outbound-calls-softphone-how-it-works
- https://help.gohighlevel.com/support/solutions/articles/155000005807-the-phone-dialer-overview

These document contact-integrated browser calling, Calling From identity,
compact/minimized call handling, mute/keypad and contact-linked call history.
The optional Clubhouse agent selector is our addition, not a claim about
HighLevel's equivalent AI feature.

The technical sections below remain implementation requirements, **not screens
staff must work through**. The contact-call UI and real voice/agent infrastructure
are not implemented by this document.

## Recommendation and decision

Retain **each facility's independently owned Twilio account**, the existing
connection vault/dispatch/signature foundations, and **Anthropic reasoning through
the shared Clubhouse assistant tools**. Do not replace MCP, calendars, CRM or
external delegated execution.

**2026-12-05 implementation revision:** use Twilio conferences, native per-human
inbound-only Real-Time Transcriptions (explicit Deepgram Nova-3, en-US), the
existing Anthropic reasoning transport, and staff-invited Twilio `<Say>` on a
removable **TwiML Application participant**. This supersedes the earlier SIP
gateway proposal. Application participants were announced GA on 2025-10-06
[S19]; Twilio's example explicitly documents `<Say>` [S20]. Native STT has a
documented REST resource [S21]; account/region/processor entitlement remains
account-dependent until exercised. These documents are not evidence of live
audio accuracy, actual account pricing or successful provider acceptance.

Listen mode creates no application participant or TTS. Off creates no live
transcription, model or tool job. Separately consented recordings may use native
webhook-only batch transcription; no generative intelligence operators or second
agent platform are added. The selected path needs signed HTTP callbacks and the
existing durable worker, **not a new persistent media gateway or WebSocket host**.
External Deepgram STT/TTS remains an alternative if approved measurements justify
its lower speech cost and additional processor/runtime responsibility.

Approve interaction direction and isolated synthetic development first.
Processor contracts, retention/disclosure policy, persistent runtime provisioning,
account features, actual audio/model processing and staff-only provider tests
remain separate approvals. No shared migrations, routing edits or activation.

## 1. Verified repository reuse matrix

“Existing” below means source inspected, not live-provider acceptance.

| Needed function | Existing tool / handler / service | Gap and smallest extension |
| --- | --- | --- |
| Staff/location authority | `crm/context.ts`, `assistant/context.ts`, CRM explicit location grants; scheduling `requireSchedulingLocation` | Bind the two verified contexts to one call scope; do not map a staging identity into live assistant services. Fail closed on any mismatch. No default owner authority. |
| Facility connection | `crm/connections.ts`, encrypted location credential access | Add voice readiness metadata/API-key lifecycle for the same independent account, only after approved provisioning. No shared fallback credentials. |
| My phone bridge | `sendPilotClaim` in `crm/pilotTransport.ts` | Existing staff-first `<Dial><Number>`; retain approved-handset, voice policy, cap and window checks. Introduce conference topology behind explicit readiness, not by changing active routing. |
| Dispatch dedupe/uncertainty | CRM pilot dispatch claims/outbox and `crm_pilot_receipt` in the staff-pilot/evidence migrations | Extend one logical call/leg ledger rather than create a second dial queue. Existing unknown attempts block another attempt. |
| Callback authenticity | `processProviderRequest`, canonical signed URLs, account/sender checks | Add exact call, conference, participant, stream and sequence binding with separate signed callback routes. Recording events need their own supported schema, not the current generic form parser. |
| Browser audio | Added official `@twilio/voice-sdk` | New media work: outgoing-only, short-lived call/actor identity, one-use permit and microphone preflight. It is not supplied by MCP. |
| Agent reasoning | `assistant/agent.ts`, `callTool`, `toolsFor` | Extract/reuse bounded reasoning with a call-specific allowlist/context, cancellation and synthetic-context gate. Do not call unrestricted `askAssistant` with a transcript. |
| MCP contract | `/api/mcp`: portal tools are proposal-only, external OAuth delegated tools execute directly | Reuse schemas/authorized handlers in-process. Do not fabricate an external grant or reuse direct delegated writes for call confirmation. |
| Scheduling options | `get_booking_options` | Real types/durations/location zones and setup, **not authoritative live slot enumeration**. Bind output to the call's authorized location. |
| Existing-athlete identification | `find_members`, scoped player checks, `propose_create_booking` | Current member search is tenant-wide. Add a call-contact-bound projection only after exact authorized family/athlete linkage is established. No fuzzy-name auto-linking or broad member results sent publicly. |
| Single member booking | `propose_create_booking` → existing `/api/owner/bookings/create` → `create_staff_booking` | Restrict to one non-walk-in session for this scope; immutable server-held proposal, one durable request ID, current-location permission and capacity check at commit; interpret actual booking result. Do not expose recurring/walk-in merely because the shared tool supports them. |
| Lead appointment availability | `crm/calendars.ts`, `crm_calendar_public`, existing lead-calendar SQL | Added `get_call_booking_options` and `get_call_availability` in the existing assistant registry, bound to exact call/contact. Calendar storage remains **isolated-staging only**. |
| Lead appointment booking | `crm_lead_execute`, existing calendar book path | Added `propose_call_booking` through existing `proposeAction`, plus an immutable, staff-confirmed wrapper. One exact-thread extension reuses domain reservations, capacity/host/cage rules and commit-time slot checks. No public-form impersonation or replacement engine. |
| Member exact-slot lookup | Booking options/schedule reads exist; exact lookup tool not verified | Inspect and expose the authoritative underlying availability rules before promising member slot alternatives. A list of occupied bookings is insufficient proof that a time is bookable. No second scheduling algorithm. |
| Private CRM note / follow-up | Existing CRM `note`, `save_note`, `save_sms`, callback commands | No corresponding narrow portal assistant proposal exposure was verified. Add only thin shared propose/confirm wrappers where approved; otherwise leave text as a copyable draft and link normal manual note/composer paths. |
| General tasks | Workflow `task` step exists | Not evidence of a standalone task-creation capability. Do not create/activate a workflow to satisfy a call follow-up. Use existing callback/manual path and disclose the gap. |
| Message proposal | `propose_member_email` exists for linked members | Sending is outside initial call assistance. Produce recap/follow-up **draft only**, with normal manual composer handoff. No automatic send or family lookup by guessed identity. |
| Recording/transcription/playback | No bounded recording/transcript lifecycle verified in calling transport | New call-bound consent, secure storage/playback, asynchronous jobs, tombstones and provider deletion required; no claim current call events contain audio. |

Source evidence includes the relevant files in the task plus the existing
staff-only provider test scope. Existing callback answer evidence is not proof
a human answered (voicemail can answer); staff disposition remains distinct.

### Authority split that must remain unchanged

* Portal call agent: signed-in staff, current tenant/location capabilities,
  exact bound contact, **propose then explicit staff confirm**.
* Existing external OAuth MCP delegation: current delegating user's authority,
  direct execution under its existing policy. No new approval steps.
* Customer speech, transcript, model text and a sentence claiming staff approval
  confer **no authority**. Do not broaden either policy to implement the other.

## 2. Official-source market and provider comparison

Sources were retrieved on the review date. “Documented” is not a claim of GA;
where no release statement was fetched, lifecycle/region/account eligibility
remains unverified. No late-2026 roadmap claim is used as an implementation fact.

| Option | Official evidence and lifecycle | Fit / limitations |
| --- | --- | --- |
| Twilio Voice JS SDK + conferences + Media Streams | Browser SDK and conference/stream API documented [S1–S4]. Stream receives raw audio; unidirectional both-tracks possible; bidirectional receives inbound only, one active stream, `<Connect><Stream>` blocks later TwiML. Region/account proof outstanding. | Retains facility account and familiar controls. We own gateway, speech adapters and security. Cannot append bidirectional Connect before Dial and expect a simultaneous bridge. |
| Twilio ConversationRelay | **GA announced May 14, 2025** [S5]; reference requires onboarding/AI addendum and WSS [S6]. STT Google/Deepgram; TTS Google/Amazon/ElevenLabs in retrieved reference. | Keeps our LLM and removes some speech plumbing. Does not by itself establish supervised three-party conference mixing, dual-human attribution or a silent private-assist mode. Separate topology/account proof required. Do not run Relay plus independent STT on the same human audio. |
| Twilio Conversation Intelligence | Published batch and streaming transcription pricing [S7]; product/feature/account release status must be checked individually. | Useful native alternative for post-call or live transcription. It is not a booking agent or speaking endpoint. Generative operators would duplicate reasoning; omit them. |
| Deepgram STT/TTS primitives | Public streaming STT/TTS and prices [S8], retention controls [S9]. No release-status guarantee inferred from price page. Region, model, concurrency and contractual eligibility require verification. | Candidate speech-only services around approved Anthropic/shared tools. Avoid managed Voice Agent API because orchestration is already Clubhouse's responsibility. Opt-out of model improvement mandatory under proposed policy. |
| Telnyx programmable voice | WebSocket streaming, signatures, bidirectional RTP/codecs documented [S10]; API and carrier rates separate [S11]. GA status of each feature/account not established. | Real carrier alternative, not a drop-in Twilio transport. Requires facility account migration/onboarding, caller identity/routing review and new callback/security integration. Lower headline rate is not a total quote. Not recommended for this task. |
| Aircall business-phone integration | Aircall Everywhere V2 explicitly embeds Workspace via iframe [S12]; V1 deprecated. Nested iframe microphone/autoplay permissions matter. Subscription/entitlements still unverified. | Valid existing business-phone embed alternative, **not** “non-embeddable.” Adds another phone product/account experience. Docs do not prove its AI/media can host our agent/MCP loop; do not assume that. Not selected. |

### Interaction benchmarks, not replacement products

* **HighLevel** [S13]: familiar conversations, call logs, calendar actions and
  AI-agent configuration. Voice AI permissions, sub-account resources and
  outbound approval are explicit. Its autonomous answering/deployment pattern
  is not our supervised invitation policy and is out of scope.
* **Aircall** [S12]: embedded dialer keeps staff in the CRM; lifecycle events
  should attach the call to the original record. Embeddable Workspace is not
  evidence of an embeddable custom live-agent engine.
* **Dialpad** [S14–S15]: keyword-triggered private live-coach cards suggest a
  useful non-speaking assist pattern. Transcript API scope does not demonstrate
  that live audio/coaching is exportable or embeddable in Clubhouse. Plan and
  entitlement remain account-dependent.

### Revised native-stack budget — checked 2026-12-05

Official US Voice pricing [S7] was fetched again for this revision. Budget both
human legs, including staff-first waiting time, conference mixing and every
human audio channel. The **new native REST products' exact billing mapping and
account entitlement are not verified**: the published Conversation Intelligence
streaming/batch categories are conservative allowances, not an account quote.

For `H` connected human minutes, `A` assisted minutes, `G` application-participant
minutes, `R` total recorded channel-minutes, `B` batch-only channel-minutes, `M`
storage months and `C` synthesized characters:

- Browser humans: `H × (0.004 + 0.014 + 2 × 0.0018)`.
- My phone humans: `H × (2 × 0.014 + 2 × 0.0018)` plus staff-only waiting time.
- Native live STT allowance: `2 × A × 0.027`; no separate Media Streams or external
  STT charge is added. Batch allowance: `B × 0.024`, only on recording segments
  without a live STT attempt for that speaker/generation.
- Join allowance: `G × (0.0025 application receive + 0.0018 conference)`.
  Application send is listed free; same-account charging needs invoice proof.
- `<Say>` uses the basic provider voice, not an added external TTS subscription.
  Conservatively reserve the listed premium-standard rate `C / 100 × 0.0008`
  until actual voice/account billing is verified. Listen has no TTS/app leg.
- Recording: `R × 0.0025`; storage: `R × M × 0.0005`. Separate human files count
  twice, not once. Playback is proxied; no application audio copy is retained.
  Include portal bandwidth/text-storage/worker cost, taxes and number rental.
- Existing Sonnet 4.6 list example [S16]: `input_tokens / 1e6 × 3 +
  output_tokens / 1e6 × 15`; count every reasoning/tool turn. No model switch is
  authorized or implemented. This is not the Anthropic Batch API discount.

Ten connected/assisted minutes, two recorded human tracks, one storage month:
human transport/conference is **$0.216 browser / $0.316 My phone**; native live
STT allowance **$0.540**; recording/storage **$0.060**. Listen totals
**$0.816 / $0.916 before reasoning/infrastructure**. An illustrative 20k input /
2k output tokens adds **$0.090**. Join for all ten minutes plus 1,000 characters
adds a conservative **$0.051**, yielding **$0.957 / $1.057** before waiting time,
infrastructure, taxes and actual account adjustments. Off without optional
recording remains **$0.216 / $0.316**, with no live STT/model/app participant.

This costs more in listed speech usage than direct Deepgram primitives, but
avoids a second processor account, persistent gateway, raw-audio relay and
duplicate orchestration. Initial selection favors operational simplicity and
existing facility account ownership, **not a claimed accuracy/latency victory**.
Accuracy, p50/p95 latency, echo behavior, actual cost and processor retention
remain staff-only acceptance gates; no measured values have been invented.

### Historical external-speech alternative — not the selected implementation

Public list rates [S7–S8, S11, S16]; billed leg durations/rounding, destinations,
taxes, negotiated rates and regional add-ons can change totals.

Let `H` be connected human minutes, `A` eligible assistance minutes, `G` agent
participant minutes, `R` recorded minutes, `C` synthesized characters, `I/O`
actual Anthropic input/output tokens, and `M` retained recording-months.

* Browser human transport: `H × (0.004 browser + 0.014 outbound PSTN)`.
* My phone human transport: **two outbound legs**,
  `H × (0.014 staff + 0.014 recipient)`, plus staff-only waiting/answer time.
* Proposed two-human conference: `2 × H × 0.0018`.
* Optional SIP speaking leg: `G × (0.004 SIP + 0.0018 participant)`;
  gateway hosting/egress extra. Do not count it in Off.
* Proposed separate inbound streams: conservatively budget
  `2 × A × 0.0044` (verify actual per-stream billing).
* Two-channel Nova-3 STT: `2 × A × 0.0048`, retrieved promotional list
  rate; opt-out/region/add-ons may change it. Multichannel duration is billed
  across channels, not as one wall-clock minute. Flux candidate is
  `$0.0065/channel-minute`; its exact dual-channel usage needs verification.
* Aura-2 TTS candidate: `C / 1000 × 0.030`. Listen has no TTS.
* Recording: `R × 0.0025`; provider storage:
  `R × M × 0.0005`, plus private app-copy storage/egress if retained.
* Post-call native intelligence candidate: `$0.024/audio minute` batch;
  native live transcription `$0.027/minute`. Twilio generic recording
  transcription is separately listed at `$0.0500/minute`; not interchangeable.
  Use **one** selected transcription pipeline, not all three charges.
* ConversationRelay alternative: `A × 0.07` plus human transport, applicable
  media/conference charges, model tokens, recording/storage. Do not add separate
  STT/TTS for work Relay already bills; exact option inclusions need account quote.
* Anthropic: `I / 1e6 × input_rate + O / 1e6 × output_rate`; account/model
  must be approved and verified. Public Sonnet 5.5 example is `$2/$10` per
  million tokens [S16], **not** permission to switch the existing model.
  Include all turns and repeated context, not only the final response.

Example: ten-minute call, ten assisted minutes, two channels, one-month recording
retention, no additional pre-answer leg time:

| Component | Browser | My phone |
| --- | ---: | ---: |
| Human legs + two-person conference | $0.216 | $0.316 |
| Two streams + two-channel Nova-3 | $0.184 | $0.184 |
| Recording + one month provider storage | $0.030 | $0.030 |
| Listen subtotal before reasoning/runtime | **$0.430** | **$0.530** |
| Join: SIP participant for all ten minutes + 1,000 Aura-2 characters | +$0.088 | +$0.088 |

For an illustrative 20k input/2k output at the public Sonnet example rate,
reasoning adds `$0.060`; Join becomes `$0.578/$0.678` before hosting, app storage,
egress, taxes, waiting-leg time and price/opt-out changes. This is a worksheet,
not measured cost or approved configuration. Off without recording is
`$0.216/$0.316`; Off with independent post-call transcript adds only its selected
recording/transcription costs, **no live agent or stream**.

Aircall/Dialpad require an actual subscription/AI entitlement quote plus usage
and integration costs before comparison. Telnyx lists `$0.002/min` API **plus**
destination SIP trunk rates, `$0.002/participant-min` conference and
`$0.002/min` recording; a headline carrier rate alone omits a second bridge leg,
speech, models, gateway, storage and migration engineering.

## 3. Proposed media topology and hosting gate

**Superseded:** the diagram and gateway proof requirements below describe the
earlier alternative, not the implemented stack. The selected topology is:

```text
Browser Voice SDK OR staff handset --> Twilio conference <-- customer PSTN
  each human inbound track --> native Twilio STT --> signed HTTP events
    --> bounded existing worker --> shared Anthropic/tools --> private UI
  explicit staff invitation --> reviewed safe text --> removable TwiML app
    --> Twilio Say --> conference (both humans)
```

No RTP/WSS service is claimed to run in Next.js. Browser SDK uses Twilio's own
media connection. Staff departure ends the conference; removing the application
participant never ends either human leg. The separate conference-participant
and application-media CallSids are tracked defensively; exact pairing, audible
mixing and interruption remain provider acceptance checks, not documentation
claims. Native inbound-only tracks exclude digitally mixed AI output; live
ingestion also discards packets during invited speech and a short echo window.
Generated AI utterances are labeled and excluded from customer tool context.

The application participant's GA status does not imply that every newer STT,
batch API, voice, region or customer account is enabled. No new Replit runtime
or deployment was provisioned. The historical gateway alternative follows for
comparison only:

```text
browser Voice SDK OR approved staff handset ----\
                                               Twilio human conference
customer PSTN --------------------------------/
    each human inbound-only track -- consent gate --> bounded speech runtime
                                                   --> selected STT (one pipeline)
                                                   --> Clubhouse reasoning/tools
                                                   --> private authenticated UI
staff "Speak this" --> customer-safe text --> selected TTS
    --> removable SIP media participant --> conference (both humans)
```

Conference participants and SIP destinations/mute/removal are documented [S3–S4].
Set agent `endConferenceOnExit=false`; agent failure must not end the human room.
Staff departure ends agent activity and tears down any agent-only remainder.
Customer departure also closes assistance. Do not change the active staff-first
transport until the new topology has isolated and approved provider evidence.

Use separate human inbound tracks for attribution; never feed conference-mixed
agent output back as customer input. The SIP gateway must authenticate only the
bound Twilio account/session, reject arbitrary destinations and expose no tools
or business secrets. Listen uses no SIP output participant; Join adds it only
after disclosure/consent and explicit invitation. No speech based solely on a
customer request. Private results require a separately constructed customer-safe
answer; never a blanket read-out.

Ordinary Next.js request handlers are **not** assumed to host persistent WSS/RTP.
The repository has no verified persistent media runtime. Official Replit
deployment guidance [S17] identifies Reserved VM as a persistent server option;
published documentation did not establish specific WebSocket lifetime guarantees.
This is not approval to provision/publish it. SIP/RTP ingress, secure WSS 443,
proxy upgrade support, region, TLS, connection affinity, drain/restart and idle
behavior must be proven on the selected host. If this cannot be proven, keep
assisted modes unavailable and human calling independent. Do not promise a
working stream from a development HTTP preview.

Proof required before selecting this as a verified implementation topology:
both call methods; both humans hear an invited agent; removing/crashing the
gateway leaves their audio intact; per-human tracks do not include synthesized
speech; mute/clear actually stops output; handset answer never sets recipient
answer; bounded interruption and reconnection; no media before consent.

## 4. Call, consent and operation contract

One durable logical call binds tenant, authorized location, actor, conversation,
contact identity, method, caller identity and operation ID. Provider leg IDs,
conference ID, agent generation and media/session IDs are children. Navigating
to another thread cannot rebind it. A persistent panel says which original
contact is on the line; no new dial while active/unknown.

Keep human-leg state independent: `not_started`, `dialing_staff`,
`staff_answered`, `dialing_recipient`, `recipient_network_answered`,
`connected`, terminal busy/no-answer/failed/ended, and `needs_reconciliation`.
Network answer is not verified human presence. Browser failure before dispatch
can offer My phone; failure after a possible dispatch requires reconciliation,
not an automatic second dial.

Consent is separately recorded for calling, AI listening, AI speaking, recording
and transcription: actor, parties, approved disclosure version, source and time.
SMS consent is not voice/AI consent. No STT/model/audio processing starts merely
because staff selected an assisted mode or ticked an unapproved script.
If verbal consent capture itself requires recording, use an approved pre-consent
procedure rather than recording first to prove permission.

Off creates no agent session, live subscription, STT stream, TTS or tool work.
Independently consented post-call recording/transcription remains possible.
Listen has a private suggestions/chat panel and **no output path**.
Join requires listening and speaking approval, identifies the AI audibly, and
speaks only on authenticated staff invitation. Handset keypress invitation is
not initially supported: browser-authenticated controls avoid treating customer
DTMF as staff authority.

* Silence speech: mute agent participant, clear queued playback; listening may
  continue and UI says so.
* Pause assistance: stop incoming processing, queued speech and new tools;
  increment generation and discard stale results. Humans remain connected.
* Remove/Off/end/withdrawal: revoke session, stop streams and speech, suppress
  undispatched tools, clear proposals and cancel queued work. An already
  dispatched action may finish; show its reconciled outcome honestly.
* Unavailable speech/model/tool vendor: stop agent, preserve human call, show
  manual booking/composer paths. Never retry a human dial to recover AI.

Server grants should be short-lived (proposed 60-second connection credential,
renewal under fresh staff checks), audience-bound, one-call scoped, with nonce,
expiry and revocation/generation checks on every ingress/output/tool dispatch.
These are proposed targets, not implemented guarantees. Rate-limit audio bytes,
session length, transcript size, model turns and tool calls. Validate canonical
provider signatures and exact participant IDs; browser-submitted transcripts
are not trusted provider speech or staff authorization.

### Booking acceptance

1. Recognize final scheduling intent; partial STT updates can update the screen
   but cannot dispatch writes or replace a confirmed payload.
2. Resolve lead assessment versus existing-athlete session; date including year,
   timezone/DST, appointment type, duration, exact location and exact authorized
   contact/athlete. Ask about ambiguity; never infer a family from name/phone.
3. Run the narrow shared availability tool against authoritative rules, privately
   show alternatives with timezone and expiry; do not fabricate slots from a
   schedule grid. Missing live calendar release stays a visible blocker.
4. Prepare one server-held proposal: bound identities, exact start/end/type/zone,
   location, request ID, version/hash and expiry. Staff confirms that immutable
   version; changed preferences invalidate it and require a new review.
5. Fresh permissions, call/generation/consent and slot check at dispatch, existing
   booking handler for commit, durable operation ID passed as domain request ID.
   Only a confirmed domain booking ID/status means success. A conflict offers
   refreshed alternatives; a timeout becomes reconciliation, not another booking.
6. Repeated final utterances, partial/final revisions, reconnects and duplicate
   callbacks share the same intent/proposal/operation identity. Old call actions
   cannot execute after removal/end except through an explicit authorized
   recovery flow for an operation already dispatched.
7. Prepare a private recap and editable follow-up draft. No automatic sends,
   workflow enrollments, membership edits or financial tools.

## 5. Recording, transcript privacy and deletion

Proposed policy for review: maximum 30-day audio and transcript retention;
ephemeral live-audio buffers bounded to 5 seconds; no debug audio/body logs.
These values are not configured policy. Legal/business review must approve
disclosure, access and retention before actual recording or processing.

Prefer participant-separated source audio. A dual-channel conference recording
does not automatically mean staff/customer/AI are individually separated. If
identity attribution is unavailable, show **speaker unknown**, never invented
labels. Store generated speech as agent-authored segments, not customer intent.
For assisted recordings, reuse finalized live transcript segments where eligible;
do not run a competing second live transcription pipeline. Off may use a
separately consented asynchronous post-call job.

Playback/transcript reads must recheck current tenant/location CRM capabilities,
not rely on knowing a URL. Use private storage, short-lived playback authorization,
no permanent public provider URLs, and range-request access checks. One logical
call card contains actual timestamps, separate ring/talk durations, outcomes,
consent scope and transcript status, not one entry per callback.

Use a unique recording/job identity and bounded retry queue. Deletion first
tombstones the call artifact and revokes reads, then deletes provider/app copies,
derived transcript/search copies and queued jobs; retry failed deletions visibly.
Late recording/transcript callbacks see the tombstone and delete rather than
recreate. Retain minimal redacted audit evidence (operation/event identifiers,
scope, state, timestamp), not content. Backup expiry and processor retained
metadata need explicit disclosure; do not promise deletion beyond verified
contractual controls.

Deepgram's retrieved policy [S9] says model improvement participation is default;
set and verify `mip_opt_out=true` per request for STT/TTS if selected. Opt-out
retains content only for processing, but usage metadata remains retrievable
for 90 days with summarized usage longer. Region alone is not opt-out.
Twilio, Anthropic and any TTS subprocessor terms/account retention remain
separately unverified. Live processing without recording is still processing.
Keep the CRM's synthetic-only guard intact; generic assistant real-data approval
does not authorize feeding real calls into it.

## 6. Evidence and acceptance matrix

| Area | Existing implementation inspected | New simulation | Provider verified in this work | Blocking evidence |
| --- | --- | --- | --- | --- |
| Staff-first bridge and signed leg receipts | Native conference adapter on existing outbox; separate human evidence | Isolated ledger tests | No | Real staff round trip; no routing changes authorized |
| Browser audio / human controls | Official SDK, scoped 90-second token/permit, mute/keypad/end | Token/protocol tests; no fake audio claimed | No | Approved API key/application setup; real devices |
| Optional agent modes / consent | Actual contact UI and server consent/generation fences | Isolated state tests | No | Approved facility disclosure and processor configuration |
| Live STT/TTS / three-party audio | Native REST/callback adapter; shared Anthropic; removable app participant | No provider audio simulation represented as real | No | Account entitlement, audible mixing, stop/echo and latency evidence |
| Authoritative availability to booking | Thin shared-tool wrappers over existing lead calendar/reservation | Isolated real domain booking and dedupe checks | No | Shared calendar release remains separately gated; member lessons use manual calendar |
| Recording / transcript / deletion | Per-human segments, native webhook-only batch fallback, secure proxy/tombstones | Isolated callback/job tests | No | Real recordings, native callback format and deletion proof |
| Security/recovery / duplicate effects | Bound actors, fresh permissions, immutable proposals, durable operations | Automated scope/stale/unknown checks | No | Real failure/device acceptance; no security certification claimed |
| Desktop/mobile authenticated QA/build | Code implemented; consolidated acceptance tracked in implementation status | Not replaced by the old review HTML | No | Signed-in UI and build evidence must be recorded, not assumed |

Proposed measurable gates (not observations): final STT latency p95 ≤1 second
after utterance end; private suggestion p95 ≤3 seconds after final speech;
authoritative lookup p95 ≤2 seconds; invited speech first audio p95 ≤2 seconds;
pause/removal stops new local processing/output within 250 ms and confirmed
provider stop within 1 second, otherwise visible “stopping”; zero unauthorized
writes/duplicate bookings; ≥95% exact scheduling-field extraction on an approved
staff-script corpus, all uncertain identities/dates clarified. Record WER and
name/date/timezone errors by noise/accent/device, not a single vendor accuracy
claim. Report p50/p95, sample size, per-stage latency and actual metered cost.
If targets fail, tune or leave that mode unavailable rather than report success.

Consolidated engineering acceptance after implementation: CRM/assistant/external
delegation regressions, typecheck, isolated production build, state/consent and
auth adversarial tests, then one authenticated desktop/mobile pass over both
methods and all modes. Only separately approved staff accounts/recipients and
consented recordings may supply real provider evidence; no family outreach.

### UI-only UAT checklist for the eventual implementation

- Start each method from the right conversation; check caller identity and
  independent staff/customer leg state; navigate threads without rebinding.
- Verify Off has no live agent; separately choose recording/transcription.
- Invite Listen: suggestions/chat remain private and cannot speak.
- Invite Join after disclosure: only staff can request a customer-safe response.
- Silence, pause and remove separately; humans stay connected.
- Clarify identity/timezone; review one exact booking; conflict refreshes slots;
  repeated confirm/reconnect cannot double-book.
- Exercise microphone denial, expired credentials, busy/no-answer, provider
  uncertainty and agent outage; do not let Retry place an uncertain second call.
- Check one call card, real attribution/unknown labels, permissions, retention
  and late-event deletion. This checklist is not a request for creator debugging.

## Official references

All accessed 2026-12-05; revalidate public prices and account eligibility before tests.

- **S1** https://www.twilio.com/docs/voice/sdks/javascript — browser support and mobile-background limitations.
- **S2** https://www.twilio.com/docs/voice/media-streams — direction, track, blocking and WSS/signature limits.
- **S3** https://www.twilio.com/docs/voice/api/conference-resource — conference lifecycle.
- **S4** https://www.twilio.com/docs/voice/api/conference-participant-resource — SIP endpoints, mute, coaching and exit behavior.
- **S5** https://www.twilio.com/en-us/changelog/conversationrelay-is-now-available-in-ga — dated GA notice.
- **S6** https://www.twilio.com/docs/voice/twiml/connect/conversationrelay — speech providers, onboarding and AI addendum.
- **S7** https://www.twilio.com/en-us/voice/pricing/us and https://www.twilio.com/en-us/voice/conference/pricing — public US prices.
- **S8** https://deepgram.com/pricing — speech rates, promotional pricing, multichannel billing.
- **S9** https://developers.deepgram.com/trust-security/your-data — default improvement, opt-out, region and metadata retention.
- **S10** https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming — signed WSS, RTP, stop/clear and retry limitations.
- **S11** https://telnyx.com/pricing/voice-api — carrier/API/add-on costs.
- **S12** https://developer.aircall.io/docs/embed — Workspace iframe SDK V2 and permissions.
- **S13** https://help.gohighlevel.com/support/solutions/articles/155000004107-creating-voice-ai-agents — permissions and agent deployment patterns.
- **S14** https://www.dialpad.com/features/real-time-assist — private live-coach patterns.
- **S15** https://developers.dialpad.com/reference/transcriptsget — transcript API reference; fetched extraction was empty, scope evidence is search-only and must be reverified.
- **S16** https://platform.claude.com/docs/en/about-claude/pricing — illustrative model token prices; not account-access proof.
- **S17** https://docs.replit.com/features/publishing/deployment-types — persistent hosting guidance, not tested audio-runtime guarantees.
- **S19** https://www.twilio.com/en-us/changelog/added-support-of-adding-a-twiml-app-directly-to-a-conference — application participants GA announcement, 2025-10-06.
- **S20** https://www.twilio.com/en-us/blog/developers/tutorials/product/connect-twiml-app-twilio-conference — application participant setup, custom parameters and explicit Say example, 2025-10-07.
- **S21** https://www.twilio.com/docs/voice/api/realtime-transcription-resource — native REST live transcription and lifecycle; not account entitlement proof.
- **S22** https://www.twilio.com/docs/voice/api/batch-transcription-resource — v3 asynchronous webhook-only batch option; no documented transcript DELETE.
- **S23** https://www.twilio.com/docs/configurations/transcription-configuration-resource — v2 batch configuration and participant/channel mapping.
