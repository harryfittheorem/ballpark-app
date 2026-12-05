# Self-service CRM staging handoff

**Status: partial staging delivery, not final UAT-ready or production-ready.**

**Settings update, 2026-12-05:** The earlier setup/testing instructions below are
historical. Ordinary settings now use **Communication Channels** with compact
Twilio/Gmail cards; staff mappings, worker controls and delivery diagnostics are
restricted to engineering tooling. See [current readiness](channel-settings-readiness.md)
and the [private troubleshooting runbook](channel-troubleshooting-runbook.md).
Provider acceptance gaps in this delivery are not resolved by the UI change.

The native seven-phase staging functionality remains available. This delivery adds a location-scoped Twilio connection wizard, a separate Gmail OAuth/correspondence UI, and an Anthropic adapter restricted to synthetic context. Their actual provider acceptance is distinct from passing tests with doubles. Meta remains a signed local adapter, not a real Page connection.

## What a location manager can now do in the application

1. Open **Staff CRM → Provider connection** in the isolated staging workspace.
2. Enter the location-owned Twilio **Account SID and account Auth Token** in the protected form. This is secure account-token authorization, **not Twilio OAuth**. The account Auth Token is required for webhook signature verification.
3. Inspect the returned account status and existing SMS/voice-capable numbers. No number is purchased. Review current routes beside the application's callback before approving any change.
4. Choose an eligible operator by name and role, not by copying a staff UUID.
5. Enter approved staff test numbers in international format. Use **two distinct staff handsets**, including a callback handset separate from the facility sender and the other staff recipient.
6. Record approved local contact hours, daily cap, consent and dedicated-number/routing approval. Confirm all four checkboxes.
7. Choose **Bind location, keep paused**. Only this explicit action updates the selected number's SMS and voice POST routes. Application/trunk-controlled numbers and stale routing previews are rejected rather than silently detached.
8. Sign in as the designated operator and use the separate pilot controls to start the approved rehearsal. Real rehearsal is labelled as real and warns about texts, calls and provider charges. Binding alone does not start it.
9. Inspect health, pause, reconnect or disconnect from the UI. Reconnect/disconnect pause dispatch; a health check cannot start it. A failed health check disables transport.

Credentials are encrypted server-side and are not returned by the API or kept in browser storage. Disconnect retains encrypted credentials for signed STOP and pending receipt processing; it does not revoke the Twilio token or restore previous provider routes. Do not bind a number carrying customer traffic.

### Gmail: UI-only staff rehearsal

1. Open `/crm-staging/login` in a **full browser tab**, not the embedded preview, with the securely supplied fixture manager account. Google does not permit embedded sign-in. Open **Contacts → Gmail staff rehearsal**. Normal production activation remains blocked.
2. Enter the approved location mailbox and a **different approved staff correspondent**; map that address to the exact readable synthetic thread. The two staff email addresses supplied by the creator are approved for rehearsal, not family campaigns.
3. Record staff-only consent and contact-policy approval; set hours/cap. Both facility and recipient timezones, STOP and a shared native SMS/email attempt budget are enforced.
4. Choose **Authorize with Google**, select the exact expected mailbox, and approve the requested read/send scopes. Existing Google project consent/audience settings were not changed; a provider denial is a blocked acceptance result, not an application success.
5. Back in Contacts, choose sync to retrieve at most ten recent approved-correspondent messages since connection approval. No historical mailbox import, attachment processing or HTML rendering is claimed.
6. Review an inbound message in its exact thread, write a draft, and review recipient/thread/subject/body before explicitly confirming a real staff email. Gmail **accepted** is never labelled delivered or read.
7. An unknown/attempting result blocks new replies. Reconcile checks the existing RFC message identity and Google thread; it never resends, and absence of evidence remains unknown.
8. Disconnect stops this location immediately while preserving evidence, including uncertain attempts. Reconciliation can use retained grants after local disconnect. The separate revoke action requests Google grant revocation; its result is explicit. Google revocation may affect this same mailbox at other Clubhouse locations using the application.

Platform client identifiers and the replacement secret are provisioned for development; no per-location environment edits are required. The private staging migration was applied without resetting its history.

**Latest Gmail acceptance update — November 28:** Real Google consent and the first staff email round trip succeeded. The creator confirmed both receiving and replying worked. A read-only evidence check found the mailbox connected, one imported inbound email and one durable send attempt marked `accepted`. Reply receipt is operator-confirmed, not inferred from Gmail acceptance. No additional email was sent during this check. The approved correspondent maps to Avery Morgan. Saved limits remain the stricter 09:00–18:00 / 3 shared attempts daily, within the previously approved 08:00–20:00 / 5 limits. Live duplicate-sync/threading, refresh longevity and revocation checks remain outstanding. Earlier disconnected/unverified Gmail observations below are historical and superseded by this update.

On November 28, the current staging host was verified reachable while the previously registered host returned 404. After secure Google Cloud sign-in, the separate Clubhouse CRM staging client's redirect list was updated to additionally include `https://4799229d-16d5-4596-8bee-aa8967d74d38-00-2da6w4uekd8ym.kirk.replit.dev/api/crm/gmail/callback?preview=1`. Save confirmation and reopening verified persistence; the old redirect was preserved. Other clients, shared branding/audience/test users and credentials were not changed. This repairs platform callback registration only; actual mailbox consent, callback completion, synchronization and correspondence remain unverified.

The creator approved Gmail rehearsal contact hours **08:00–20:00 local time** and a **daily shared SMS/email attempt cap of 5**, and selected **Avery Morgan** as the exact synthetic thread for the approved staff correspondent. An authenticated read-only status check returned HTTP 200, `platform_ready=true`, manager access and `disconnected`, with no saved Gmail policy or mappings. These approved limits and mapping are not yet saved as an active connection; mailbox consent and correspondence remain unverified.

After the private staging access file was found empty, the creator approved login recovery. Only the four existing fixture password hashes and local login signing key were replaced; previous staging sessions and attempt counters were cleared. Roles, CRM records, Google configuration and provider credentials were not changed. The restored private file uses mode 0600. Actual manager login and authorized Gmail status GET returned HTTP 200; invalid password returned 401, and the verification session was signed out. Gmail remained disconnected. Credentials were not printed or added to this handoff.

**Duplicate-sync follow-up — November 28:** The creator ran two consecutive mailbox syncs and confirmed no duplicate messages. This passes the live duplicate-sync check listed as outstanding in the earlier update. Reply-threading, refresh longevity and revocation checks remain outstanding.

**Threading follow-up — November 28:** The creator's screenshot shows the original inbound, accepted CRM reply and follow-up inbound under Avery Morgan. A read-only local check confirms two inbound messages share one Google thread ID, with both inbound messages and the outbound reply mapped to Avery Morgan. The live round-trip threading check passes; refresh longevity and provider revocation remain outstanding.

## Seven-phase implementation and evidence

| Area | Available staging functionality | Evidence level | Not certified |
|---|---|---|---|
| 1. Staff phone / inbox | Inbox, reviews, callbacks, call queue, operator policy, UI account/number binding, signed receipt handling, STOP suppression | Private PostgreSQL/application tests; Twilio requests and callbacks doubled | Real account connection, inbound SMS, actual delivered reply, both physical call legs and missed-call callback |
| 2. Leads and opportunities | Manual intake, source deduplication, private contacts, stage changes and native lifecycle reconciliation | Isolated application/database integration; UI modules rendered | Real Meta page/form retrieval and authorization |
| 3. Tags and audiences | Entity-scoped tags, previewed bulk changes, manual assignment/removal, consent-safe audiences | Isolated integration | Live campaign outreach is not approved |
| 4. Workflow runtime | Versioned publication, simulation, waits, pause/reentry protections and cancellation gates | Isolated integration; no provider campaign dispatched | Unattended real outreach and equivalence with every GoHighLevel workflow feature |
| 5. Booking and lifecycle | Native final-slot race, booking reconciliation, no-show/rebooking, stopped stale sales follow-up, internal reevaluation rules | Isolated PostgreSQL integration | Physical staff/provider booking walkthrough against real phones |
| 6. Business / corporate | Cohorts, counts, permissioned exports, location-scoped corporate proposals | Isolated integration | Production reporting completeness or an approved retention-policy change |
| 7. Recovery / import / email | GHL dry-run/apply/replay/rollback, bounded mailbox test adapter, separate real-path Gmail authorization/sync/reply/revocation UI | Isolated integration with Google HTTP doubles; authenticated desktop/phone form walkthrough | Actual Google consent, real Gmail synchronization/reply, provider revocation and real email threading |

The workspace exposes **ten tabs** covering these seven implementation phases; phase count is not a tab count.

## Acceptance ledger: what passed, and what has not

| Check | Current result | Remaining prerequisite or implementation |
|---|---|---|
| Manager and location authorization; corporate/front-desk connection denial | Passed, private integration | Shared/production targets were not modified |
| Encrypted credential round trip, tamper/scope rejection and no token in API results | Passed, private integration | Production master-key provisioning is platform work, not location-admin setup |
| Account inspection and inventory; reviewed routing; stale preview protection | Passed with provider doubles | Approved real Twilio account, dedicated SMS/voice sender and explicit route-change approval |
| Automatic queue recovery using the UI-bound credential | Passed with provider double; second drain did not resend | Real provider connection and worker acceptance |
| Signed inbound, receipt deduplication and delivered reducer | Passed using synthetic signatures and provider responses | Actual Twilio-signed inbound and delivery callback evidence |
| Signed STOP after disconnect and suppression of queued work | Passed using provider double | Real handset sends STOP; verify provider/app suppression without resending |
| Uncertain previous attempt blocks credential replacement/routing | Passed, private integration | Real uncertain-provider outcome is not induced |
| Native booking cancels stale follow-up; STOP/tenant/guardian protections | Passed, isolated suite/legacy integration | Real staffed acceptance remains pending |
| Portal production build and focused lint | Passed | No production publication performed |
| Desktop/phone connection form | Walkthrough found one default-number state defect; fixed by removing the contradictory state reset | Initial walkthrough used browser-only POST doubles; see browser notes below |
| Gmail provider choice | Real consent, two inbound messages sharing one Google thread and one accepted reply; creator confirmed receive/reply and repeated sync without duplicates | Live refresh longevity and revocation remain unverified; old exposed secret revocation is not independently confirmed |
| Meta provider | Creator supplied existing App ID `1028193016939074`, saved for development staging; existing Clearwater Page is **metadata only for now**; signed local adapter remains | App identity/ownership and metadata access remain unverified. Lead retrieval, subscriptions and routing are not approved in this step |
| Real model | Alternate-account key supplied securely; live model-list HTTP 200 included configured Sonnet 5.5; one synthetic request returned a validated nonempty reply through the adapter | Automatic generation remains paused. No customer context, sending or tool execution was tested or authorized by this check |

**Latest Twilio acceptance update — November 28:** The UI-authorized account passed a fresh read-only Twilio inspection: active Full account, two SMS/voice-capable numbers, and no application/trunk override. No sender is bound; pilot readiness is disconnected and dispatch is paused. The account display name differs from the earlier intended account name, so the operator must confirm the account, dedicated sender and two approved staff handsets before routing changes. No real Twilio SMS, call, routing change or number purchase was performed. This account inspection is not SMS/voice acceptance. Real staff-only Gmail acceptance is recorded above; customer outreach remains outside scope.

**Subsequent account-choice reconciliation:** The creator explicitly selected
**FITT Coaching**, superseding the earlier intended account name. That account
choice does not need to be repeated. It does not establish a dedicated sender,
staff handset approval, current route-change authorization or real SMS/voice
delivery. No fresh provider inspection was performed during this reconciliation.
The proposed remaining scope is in `staff-only-provider-test-scope.md`; it also
credits the later Gmail duplicate-sync/threading passes rather than treating the
older outstanding lists as current.

**Read-only local preflight — November 29:** Authenticated current metadata
shows FITT Coaching already routed/bound, two distinct staff recipients and an
active, unpaused pilot. This supersedes the older disconnected snapshot above;
it does not prove live SMS/call/STOP acceptance. Two outbox records are held
without an attempt timestamp or provider ID, and one inbound receipt exists.
The saved text/voice policy is 09:00–18:00 / 5; Gmail remains 09:00–18:00 / 3.
No settings were changed. After an initial active-state guard stop, the existing
inspection adapter completed two enforced GET-only Twilio requests, both HTTP
200. FITT Coaching is active/Full with two SMS/voice-capable numbers and no
application/trunk override. Neither combined SMS/voice callback configuration
matches this task workspace's expected callback; review the intended target
without automatically rerouting working traffic. See
`provider-preflight-results.md` for evidence, the Gmail exact-thread refresh
limitation and the next approval boundary.

### Browser notes

The manager signed in through the staging login form; the real connections GET succeeded, returned safe metadata and eligible operators, and showed Gmail/Meta/model as blocked. Browser-only POST doubles verified authorization/inventory rendering, credential clearing, confirmations, bind-paused behavior and no automatic start. All ten tabs could be activated at a 390px phone width; desktop and phone had no page-wide horizontal overflow. This is responsive web evidence, not native iOS/Android evidence.

The displayed first number was initially cleared from component state after authorization, requiring re-selection. The second state reset was removed. Additional review corrected loopback callback generation to use the proxied development domain and added distinct synthetic operator display names. These focused fixes received source/type/build checks; the entire browser walkthrough was not repeated.

A focused follow-up with the same tester verified the new Gmail form at 1440px/390px: real authenticated GET reported platform ready and no linked mailbox; intercepted connect POST included both approvals, exact thread, numeric hours/cap and staff-only consent. Google navigation was blocked before any provider request. Connected/unknown/reply-review states were browser mocks only. No overflow; real-send and revoke confirmations behaved correctly; cleanup left the real server disconnected and signed out. A duplicate blocker-count label found in the mock state was replaced with “Replies blocked”; no second full browser pass was run.

## Exact outstanding inputs and work

### Operator / organization inputs

- The **existing Google Cloud project has been accessed**. With approval, Gmail API was enabled and a separate Clubhouse staging web client created; the existing application client and shared branding were not changed.
- The original new client secret appeared in an automatic browser capture and must not be used. A private replacement-secret handoff completed and the replacement was submitted securely; old-secret rotation/revocation is not independently verified. Never paste passwords, MFA codes or secrets into chat.
- Authorize the location-owned Twilio account through the application and select its approved dedicated staging number. The account previously named by the operator is not proof of authorization.
- Supply a **second distinct approved staff handset** and confirm callback ownership, trial verified-recipient restrictions, messaging registration and the approved contact window/cap.
- Have staff perform the physical inbound/reply/call/missed-call/STOP actions during a supervised rehearsal. The agent cannot manufacture handset evidence.
- The creator chose an **existing Meta developer app** and **their own Anthropic API account**. Meta App ID `1028193016939074` was supplied and saved for development staging; identity/ownership remains unverified. The replacement Anthropic account passed metadata and one synthetic draft check, as detailed below. Clearwater's Page is **metadata only for now**: do not create a replacement Meta app, retrieve leads, subscribe callbacks or route Page traffic to Frisco.

### Engineering work still blocking full-product UAT

- Complete actual Google mailbox consent and real staff synchronization/reply/revocation acceptance. Route wiring, UI, private migration, durable nonce/session/replay controls, encrypted refresh, location/role gates, exact staff threads, local windows, shared SMS/email caps, STOP and unknown reconciliation passed offline checks. Real authorization may expose provider consent/audience/verification requirements that were deliberately not altered in the shared project.
- Identify the existing Meta app and verify approved Page metadata access without lead retrieval or subscriptions. Real lead intake remains unverified and outside the current metadata-only approval. The existing signed test adapter is not real Graph API retrieval or Page OAuth.
- Original-account history: one actual message request used only a hand-authored synthetic fixture; it returned HTTP 400 `invalid_request_error`, no validated model response and no tool execution. Three model-list metadata probes also returned 400 across documented authentication/version variants. Neither key presence nor model documentation proved account access. Automatic generation remains paused with development `CRM_MODEL_STAGING_ENABLED=verification-blocked`. Metadata health checks remain separate from that generation gate.
- Anthropic errors now use fixed, non-sensitive categories for authorization, permissions, billing, workspace selection, version, model availability, rate limits and other request errors; raw provider error bodies and credentials are never exposed. API version is explicitly pinned to documented compatibility version `2023-06-01`; it did **not** resolve the live rejection. Current documentation also describes optional workspace selection for unscoped keys, but no workspace requirement has been established for this account.
- On November 28, secure human sign-in succeeded and read-only Anthropic Console review observed a Console-app HTTP 400 with `organization_on_hold`, an active Default workspace, and a displayed $0.00 balance. This establishes an account-side blocker but does not correlate that Console error with the original staging requests; their exact cause and model availability remain unverified. The account owner should review the hold at https://console.anthropic.com/appeal before further provider verification. No appeal was submitted, account/billing/key settings changed, funds purchased, or additional staging API checks attempted. Generation remains paused.
- The creator subsequently chose another Anthropic account. Secure human account switching was verified against a different organization and workspace; read-only Console review showed $12.75 balance and no visible hold notice. This is not API/model acceptance. The stored CRM key was not changed by browser sign-in, no API calls were retried, and generation remains paused pending secure replacement credentials and provider verification.
- After the alternate-account review, the creator supplied a replacement key through the secure form. One live metadata GET returned HTTP 200 and listed `claude-sonnet-5-5`. One bounded Messages POST through the actual adapter, using only a hand-authored synthetic fixture, returned a validated, nonempty `reply`. The check executed no tools, sent no messages and included no customer context. These establish alternate-key model access and synthetic drafting, not end-to-end autonomous CRM acceptance. The automatic generation gate remained paused throughout.
- Complete all real-provider acceptance rows above, with account/number/handset evidence. Passing local tests is not a substitute.
- Apply reviewed migrations and provision platform-wide worker/encryption configuration only to an explicitly approved release target. The new migration was applied **only to private local rehearsal databases**. Location administrators must not be asked to run SQL, scripts or environment edits.
- Reconcile the detailed reliability-audit artifacts when available in this checkout. The audit task's record was read, but its reported audit directory was absent; this handoff does not claim its full defect register was reviewed.

Payments, production data changes, customer campaigns, number purchases, real role grants, routing cutover and production publication remain outside this delivery.

## Reproducible engineering checks

### Approved Proposed CRM integration

The simplified experience is now enabled for isolated staging only. Production
keeps its previous operating flow until a separate promotion and schema review.
Open the staging CRM and choose **Inbox**. Channel setup is under **Settings →
Text & voice**, Gmail under **Settings → Gmail**, and rehearsal controls and
delivery evidence under **Settings → Test connection & delivery**. Other CRM
modules remain under the primary navigation and **More**.

Contact review records a name and recipient timezone without asserting a
guardian relationship, creating a family, granting consent or unlocking athlete
booking. Approved staff-test phones can be labeled by a manager. SMS permission
remains a separate evidenced action. The existing held reply is not released by
saving contact details: review the retained message and explicitly choose
**Review & send**. STOP, location access, quiet hours, shared contact caps,
designated-operator checks and uncertain-outcome reconciliation remain enforced.

New messages show **Send**, live dispatch/delivery states and actionable
exceptions rather than exposing a queue as the daily workflow. Scheduled sends
are persisted, skipped until due, rechecked at dispatch, and cancellable before
an attempt. Cancellation races are checked again before the provider call.
Email replies use the connected mailbox, exact approved thread and durable
idempotency; drafts survive switching views within the same browser session.
No prototype-generated delivery or connection results are used.

This integration does not constitute new real Twilio acceptance. Real delivered
reply, staff call, missed-call callback, booking, queued-follow-up cancellation
and STOP still require the remaining operator-led rehearsal and evidence.

Tests reset only their named disposable profiles. Never reset `staging`.

```text
node --test portal/tests/crm-connections.test.cjs
node --test portal/tests/crm-contact-experience.test.cjs portal/tests/crm-inbox-render.test.cjs
node --test portal/tests/crm-theme.test.cjs
node --test portal/tests/crm-google-mail.test.cjs portal/tests/crm-gmail.test.cjs portal/tests/crm-anthropic.test.cjs
node --test portal/tests/crm-suite.test.cjs portal/tests/crm-pilot.test.cjs portal/tests/crm-context.test.cjs
CRM_REHEARSAL_PROFILE=regression node --test portal/tests/crm.test.cjs
npm --prefix portal run build
```

Final focused connection checks: 12 passing Node results including its enclosing test. Gmail protocol: five passed. Gmail durable lifecycle: six nested checks and its container passed, including actual native SMS dispatch held by the shared email-attempt cap. Anthropic: five offline checks passed, including sanitized error categories and workspace-header isolation; these are not live provider acceptance. Suite/pilot/context checks and the 18-result legacy journey passed. The new cross-channel test initially assumed send itself dispatched and then lacked explicit disposable-profile pilot setup; those test fixtures were corrected, without changing application behavior to satisfy the assertion. Build output is isolated in `.next-build`, not the active `.next` preview directory.

See `portal/tests/crm-connections.test.cjs` for provider-double provenance and the unchanged earlier suite evidence in `docs/crm-design/overnight-evidence.json`. No external-provider row is inferred from that historical evidence.
