# Self-service CRM staging handoff

**Status: partial staging delivery, not final UAT-ready or production-ready.**

The native seven-phase staging functionality remains available. This delivery adds a location-scoped Twilio connection wizard and connects its encrypted credential store to the existing staff-only worker and signed callback handler. It does **not** turn test adapters into real Gmail, Meta or model integrations.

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

## Seven-phase implementation and evidence

| Area | Available staging functionality | Evidence level | Not certified |
|---|---|---|---|
| 1. Staff phone / inbox | Inbox, reviews, callbacks, call queue, operator policy, UI account/number binding, signed receipt handling, STOP suppression | Private PostgreSQL/application tests; Twilio requests and callbacks doubled | Real account connection, inbound SMS, actual delivered reply, both physical call legs and missed-call callback |
| 2. Leads and opportunities | Manual intake, source deduplication, private contacts, stage changes and native lifecycle reconciliation | Isolated application/database integration; UI modules rendered | Real Meta page/form retrieval and authorization |
| 3. Tags and audiences | Entity-scoped tags, previewed bulk changes, manual assignment/removal, consent-safe audiences | Isolated integration | Live campaign outreach is not approved |
| 4. Workflow runtime | Versioned publication, simulation, waits, pause/reentry protections and cancellation gates | Isolated integration; no provider campaign dispatched | Unattended real outreach and equivalence with every GoHighLevel workflow feature |
| 5. Booking and lifecycle | Native final-slot race, booking reconciliation, no-show/rebooking, stopped stale sales follow-up, internal reevaluation rules | Isolated PostgreSQL integration | Physical staff/provider booking walkthrough against real phones |
| 6. Business / corporate | Cohorts, counts, permissioned exports, location-scoped corporate proposals | Isolated integration | Production reporting completeness or an approved retention-policy change |
| 7. Recovery / import / email | GHL dry-run/apply/replay/rollback and bounded mailbox test adapter | Isolated integration | Actual Google authorization, Gmail synchronization/reply, provider revocation and real email threading |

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
| Gmail provider choice | Google Workspace / Gmail selected; Cloud access checked, Gmail API enabled and separate Clubhouse staging web client created | Secure replacement-secret provisioning, Google consent/scopes, application integration and real mailbox acceptance remain **incomplete/unverified** |
| Meta provider | Signed local adapter only | Real page/form authorization and retrieval remain blocked |
| Real model | Manual/deterministic fallback retained, no invented booking/price | Model authorization and real-model acceptance remain blocked |

**Real Twilio provider acceptance rows passed in this delivery: none.** The passing transport tests used controlled HTTP doubles; no real SMS, call, email, account grant, number purchase or external routing change was made.

### Browser notes

The manager signed in through the staging login form; the real connections GET succeeded, returned safe metadata and eligible operators, and showed Gmail/Meta/model as blocked. Browser-only POST doubles verified authorization/inventory rendering, credential clearing, confirmations, bind-paused behavior and no automatic start. All ten tabs could be activated at a 390px phone width; desktop and phone had no page-wide horizontal overflow. This is responsive web evidence, not native iOS/Android evidence.

The displayed first number was initially cleared from component state after authorization, requiring re-selection. The second state reset was removed. Additional review corrected loopback callback generation to use the proxied development domain and added distinct synthetic operator display names. These focused fixes received source/type/build checks; the entire browser walkthrough was not repeated.

## Exact outstanding inputs and work

### Operator / organization inputs

- The **existing Google Cloud project has been accessed**. With approval, Gmail API was enabled and a separate Clubhouse staging web client created; the existing application client and shared branding were not changed.
- The new unused client secret appeared in an automatic browser capture and must not be used. A private replacement-secret handoff was completed, but handback alone does not verify rotation/revocation. Secure replacement-secret provisioning is pending. Never paste passwords, MFA codes or secrets into chat.
- Authorize the location-owned Twilio account through the application and select its approved dedicated staging number. The account previously named by the operator is not proof of authorization.
- Supply a **second distinct approved staff handset** and confirm callback ownership, trial verified-recipient restrictions, messaging registration and the approved contact window/cap.
- Have staff perform the physical inbound/reply/call/missed-call/STOP actions during a supervised rehearsal. The agent cannot manufacture handset evidence.
- Real Meta and model authorization, and any operating policies still requiring approval, must be resolved separately before activating those capabilities.

### Engineering work still blocking full-product UAT

- Complete Google OAuth consent/scope approval and secure platform-credential provisioning. Gmail protocol helpers, a staging handler and a new Gmail panel have been drafted; five offline protocol tests, focused typecheck and lint passed. These are not yet a linked, transaction-tested application journey. Wire the routes/panel, apply only the private staging migration, and verify nonce replay/session binding, role isolation, refresh/revocation, exact staff threads, contact windows/caps, STOP, persistence and unknown-send reconciliation before real mailbox acceptance. The currently exposed mailbox remains **only a test adapter**.
- Complete actual Meta authorization/retrieval and real-model acceptance; their present UI states correctly remain blocked.
- Complete all real-provider acceptance rows above, with account/number/handset evidence. Passing local tests is not a substitute.
- Apply reviewed migrations and provision platform-wide worker/encryption configuration only to an explicitly approved release target. The new migration was applied **only to private local rehearsal databases**. Location administrators must not be asked to run SQL, scripts or environment edits.
- Reconcile the detailed reliability-audit artifacts when available in this checkout. The audit task's record was read, but its reported audit directory was absent; this handoff does not claim its full defect register was reviewed.

Payments, production data changes, customer campaigns, number purchases, real role grants, routing cutover and production publication remain outside this delivery.

## Reproducible engineering checks

Tests reset only their named disposable profiles. Never reset `staging`.

```text
node --test portal/tests/crm-connections.test.cjs
node --test portal/tests/crm-suite.test.cjs portal/tests/crm-pilot.test.cjs portal/tests/crm-context.test.cjs
CRM_REHEARSAL_PROFILE=regression node --test portal/tests/crm.test.cjs
npm --prefix portal run build
```

Final focused connection checks: 12 passing Node test results, including the enclosing test. The unchanged suite/pilot/context tests and legacy journey also passed during this delivery. Build output is isolated in `.next-build`, not the active `.next` preview directory.

See `portal/tests/crm-connections.test.cjs` for provider-double provenance and the unchanged earlier suite evidence in `docs/crm-design/overnight-evidence.json`. No external-provider row is inferred from that historical evidence.
