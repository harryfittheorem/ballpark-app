# CRM implementation — staging handoff

**Scope:** the seven phases in the supplied overnight implementation brief, approved for implementation. This replaces the earlier audit-only assignment for this work. It does **not** approve production rollout or real outreach.

**Current result:** the native CRM is available for synthetic staff testing. The front-desk intake-to-booking journey passed in a signed-in browser at desktop and 390px. Core integration checks, legacy-row upgrade and pilot transport doubles passed. **No real Twilio, Meta Graph, live mailbox, real-model or production verification is claimed.**

## Open the working portal

[Open the CRM staging sign-in](https://4799229d-16d5-4596-8bee-aa8967d74d38-00-jk387h4icuwo-qz6h0ov4.riker.replit.dev/crm-staging/login)

- Sign in through the email/password form. The private, generated fixture credentials are in `generated-artifacts/crm-staging/staging-access.json` in the workspace. **Do not paste that file into chat, commit it, attach it to this report, or use a customer password.**
- Supported fixture roles: Frisco front desk, Frisco manager, second-location front desk, corporate template distributor.
- These are isolated fixture logins, not newly provisioned Supabase accounts. The actual Frisco staff login/grant still needs an authorized administrator’s confirmation.
- The portal and scheduled rehearsal worker use `CRM_REHEARSAL_PROFILE=staging`. Data lives in a private Unix-socket PostgreSQL cluster, not shared Supabase. Location time is `America/Chicago`.
- The `Synthetic staging` banner must remain visible. Provider setup is initially paused. Synthetic numbers and the all-hours test policy are **not** approvals for Frisco’s real sender, staff phones or contact policy.
- Do not reset this profile. Ordinary workflow restarts preserve it. Destructive regression resets are restricted by their commands to other named fixture profiles.

## Seven-phase status

| Phase | Implemented | Verification obtained | Still blocked / next action |
|---|---|---|---|
| 1. Frisco pilot access | Explicit CRM capabilities plus existing location grants; front desk uses canonical coach identity, not owner escalation. Separate readiness/permission/configuration states. Sender, designated operator, test identities, callback handset and callback address are inspectable. | Actual isolated staff sign-in; tenant/location and manager/export denial; paused pilot displays without authorization error. Existing signed SMS/call transport-double tests passed. | **Twilio not verified.** Frisco administrator must verify the real staff login/grant, reconnect the facility-owned credential and approve sender, handset, recipient identities and policy. Physical operator then performs receipt/call/STOP checks. |
| 2. Unified intake | Manual intake, public native form, signed Meta adapter, page/form mapping, durable receipt/replay, source IDs, identity review for shared phones, internal next action without inferred consent. | Signed synthetic Meta HTTP submission replayed twice → one sourced opportunity. SQL tests cover source replay, held-event recovery, separate guardians and consent remaining false. Browser walk-in persisted. | Real Meta test-lead retrieval requires approved page/form, secure credentials and allowlisted test lead. No ad was published and Graph API was not called. |
| 3. Full pipeline | Seven canonical lifecycle stages with configurable display aliases; list/board, owner, source, program, next action, overdue evidence, reasoned backward/lost moves. Native booking, no-show, completion and enrollment observers. | Browser booking persisted after refresh. SQL tested final-slot race, no-show/rebooking, sales-intent cancellation, attendance→decision→canonical enrollment, source drilldown and display-stage fraud rejection. A stale confirmed/no-show projection found during the walkthrough was fixed and regression-tested. | Actual shared-development/native-calendar and payment-backed enrollment acceptance require separately approved fixtures. The isolated schema tests native scheduling rules, not the complete live billing stack. |
| 4. Configurable workflows and tags | Typed builder/library, source/program/stage filters, branches with unknown path, waits, reply/timeout, tasks, opportunity tags, drafts, gated SMS, exit; immutable run snapshots, policy snapshots, version history, reentry, bounded loops, pause distinctions, run recovery. Entity-scoped manual/bulk tags and include/exclude audience preview. Three editable staging templates. Existing internal reevaluation engine retained. | SQL tested pinned v1 after v2 publication, delay state, pause, source filtering, graph simulation/loop bounds, tag bulk preview/removal and consent-safe exclusions. Original pilot tests cover uncertain sends and transport replay. | Policy snapshots document provenance; **they are not business-policy approval**. Unsupported triggers/channels are rejected. Real autonomous texting remains gated; autonomous voice is not this release. |
| 5. Native assistant | Existing engine with native tools, safe handoff, draft default, authorized knowledge version, private-note exclusion, structured optional staging model adapter, separate suggestions when a human draft exists, retained browser drafts and stable ambiguous-response command retries. | Deterministic invented-price/booking denials; existing bounded tool tests; browser manual work/draft retention. Actual native booking, not model text, supplies booking truth. | Actual model execution requires approved synthetic-only configuration (`CRM_MODEL_KEY`, `CRM_MODEL_STAGING_ENABLED=synthetic-only`). No model network request was made. Free-form replies remain drafts; delegated actions still pass native authority and dispatch policy. |
| 6. Reports and franchise controls | Defined source cohorts, response-intent timing, queue age, native booking/attendance/no-show/enrollment, conversion/loss, outbox outcomes and run metrics; drilldowns; separately authorized server export; corporate proposal/adoption with version diffs; recovery evidence. | SQL reconciled source-row totals and enrollment evidence; verified corporate receives no private opportunities/reports/threads. Corporate proposals did not change published local workflows. Browser front-desk export and manager-write attempts were denied. | Historical creation unknowns remain excluded. First-response metric measures recorded **manual SMS intent**, not proof a human reached a recipient. Provider acceptance/delivery are separate. Production-data reconciliation is not certified. |
| 7. Mailbox and cutover preparation | Scoped test mailbox/thread/reply interface; provider-ID dedup, revocation; normalized GHL dry-run/apply/replay/rollback; retained raw export, relationships, source/stage provenance, owner review, historical messages/notes, due tasks, tags and external appointment references. | SQL mailbox replay/thread isolation/revocation and staff reply passed. Import repeated without duplicate opportunities; STOP survived rollback. Upgrade preserved old thread payloads, native booking, uncertain outbox and action ledger. | No mailbox/provider choice, authorized real GHL export, route inventory or switching approval. Real OAuth/resync and cutover remain blocked. External references never fabricate a native booking, relationship, attendance or membership. |

**Labels:** “implemented” describes code, “staging verified” describes the specific local evidence above, “provider verified” requires actual provider evidence, and “live” requires named-location rollout approval. **No capability here is marked live.**

## Why an owner shell could open while CRM said “Location not authorized”

Opening a portal menu/page is not authorization to its data. The CRM independently checks canonical token identity, tenant, role/capability and the exact location grant. Pilot readiness additionally checks a designated eligible operator and its location binding.

The earlier [Frisco verification report](frisco-pilot-verification.md) recorded a mismatch between the apparent owner account and fresh canonical claims/grants, no established eligible front-desk pilot setup, and failed provider access. Those are **historical read-only observations**, not new successful provider tests. This implementation adds the ordinary-staff capability path and clearer readiness separation; it does not silently turn that real account into an owner or add a real grant.

Normal portal entries remain `/owner/crm`, `/admin/crm` and `/staff/crm`. Corporate distribution gets a template-only workspace. Shared Supabase migrations and real capability provisioning were **not executed**.

**Precise authorized setup, not performed:** after the release administrator approves the target and migrations, verify the actual employee through the existing staff-onboarding process and canonical token hook. Confirm the matching `staff_locations` row. Provision only that employee/location in `crm_operators` with matching `tenant_id`, `access_role='front_desk'`, `can_export=false`, then select that same eligible employee in the pilot binding. A CRM capability does not rewrite a parent, wrong-tenant or super-admin identity. Do not invent an owner JWT or a fake coaching profile to bypass onboarding.

## Morning walkthrough

1. **Front desk → Contacts → New inquiry.** Use one clearly synthetic guardian/athlete, age, `Evaluation`, source `walk-in`, a fresh source ID (the form generates one), and fixture timezone. Use a fixed synthetic test endpoint only. The existing browser-tested endpoint ending `0120` is reserved for the STOP/restart rehearsal; ending `0122` is available for a fresh walk-in. Do not enter a real phone.
2. **Open conversation → callback.** Record a reason. Switch threads and return. Refresh at phone width. Owner, callback due time, source and unsent draft must persist.
3. **Context → guardian verification → openings.** Explicitly verify the synthetic prospect; canonical family/athlete UUIDs are optional for a prospect. Find Thursday after 5 in facility time, select the displayed opening and book once. Refresh; retain the same native booking ID. A display-stage change cannot create attendance/enrollment.
4. **Replay the signed Meta fixture twice** from the workspace: `node scripts/crm-staging-scenario.cjs meta`. Expected output is one sourced opportunity both times. This exercises the local HTTP signature/mapping/intake path; it is **not Meta provider retrieval**. Create a different guardian with the same endpoint only to check identity-review behavior, never auto-merge.
5. **Manager → Journey builder.** Inspect/edit a template, simulate, publish v1 and enroll a synthetic thread. Edit the wait/wording and publish v2. The older run retains its snapshot. This passed in the browser: v1 retained 30 minutes/old wording after v2 published 45 minutes/new wording. Use explicit reasons for cancel/resume; STOP cannot be cleared this way. Cancellation is recorded as an `exited` run with its reason/history, not deletion or native-booking cancellation. Hold evaluation is asynchronous; a newly enrolled run may show active until the next worker check. Pause both new entries and queued outreach when finished.
6. **Native outcome fixtures, when needed:** `node scripts/crm-staging-scenario.cjs no-show <synthetic-thread-id>` updates the private canonical booking; `... enroll <synthetic-thread-id>` creates explicitly synthetic canonical identity/membership fixtures and exercises the enrollment observer. These are **not real enrollment, authentication provisioning or payment tests**. Inspect the next action and enrollment drilldown.
7. **Manager → Audiences / Reports.** Preview an entity-scoped camp audience. Confirm exclusions for consent/identity/hold, counts and source-list totals. A second-location staff login must be denied Frisco data. Front desk must be denied server export and workflow publication.
8. **Manager → Rollout.** Paste `scripts/fixtures/crm-ghl-sample.json`, choose a unique batch key, dry-run, inspect mappings/conflicts, then apply the isolated import. Repeat the identical batch: no duplicate opportunity. Roll it back: history, native bookings and STOP remain. Imported source stage/relationship references are retained as provenance, not accepted as native truth.
9. **Test mailbox only.** Manager enables the isolated adapter, ingests one synthetic provider-ID message and repeats it. Use the exact thread/reference to persist a staff test reply. Revoke the adapter: further ingest/reply is denied. No actual mailbox or email delivery exists.
10. **Operator-only provider acceptance:** approved handset sends inbound SMS; staff replies; inspect actual delivered receipt; make answered and unanswered staff calls; verify exactly one missed-call callback; book and cancel pending sales follow-up; send STOP; verify a subsequent reply never clears it. Record actual provider IDs privately. Do not mark these passed from synthetic receipts.

### Real-location cutover — not performed

For **each** location, the responsible administrator records inventory, authorized export snapshot/time, pending deals/tasks/appointments, integrations/forms, sender ownership, opt-outs, current email use and owner of every route/journey.

1. Migration operator dry-runs the authorized snapshot and delta; reconciles location counts and exceptions; preserves unexportable-history gaps.
2. Frisco administrator and phone operator sign off the real pilot.
3. Location’s GHL operator pauses **only its** old outbound jobs and records who/time.
4. Migration operator reconciles final delta, in-flight sends/receipts and canonical bookings; administrator confirms one inbound-route owner and one outbound-journey owner.
5. Authorized administrator deliberately switches the location’s lead/messaging routes, then staff smoke-tests intake, booking and actual delivery. Enable only approved journeys.
6. **Rollback:** pause new Clubhouse dispatch first; reconcile uncertain/in-flight sends and committed bookings; check for duplicates; only then restore the single prior route. Keep confirmed opt-outs and all historical evidence. Never restart both senders.

No production switch, GHL shutdown, sender reroute, real-family import or outbound activation was performed.

## Evidence and reproducibility

- Inspected starting revision: `92077ef462bdd459564720d9df73400c5a2fb763`; implementation is the working-tree changes accompanying this report. No production revision was deployed by this work.
- Synced with the main project and revalidated at `1fdbd766e00f981412e2e9f9c562c0f1b2e79ce3`, through **2026-11-26 04:04:50 UTC**. CRM source was byte-identical to the browser-tested source. Incoming portal fixes were retained. Both historical pilot reports were preserved; generated asset metadata used the incoming version rather than a hand merge.
- Execution date: **2026-11-26 UTC**, beginning **02:24:45**, with native-outcome/restart checks recorded through **03:51:49**. Command-specific workspace logs retain timestamps. Browser data is explicitly synthetic.
- Inspected working-tree source fingerprint: SHA-256 `fec5f319b8f5bf9e0de170d080d1a19bdf5a96f49ccb695564c97f7a2d0c09c2` across 50 changed/new files under `portal`, `scripts` and `supabase` (sorted path + SHA-256 per file, excluding ignored outputs). Documentation is not part of that fingerprint.
- Post-sync fingerprint: `3cbe860f637dcab241044e6cab54a9ae464a4d69c9b11f8de928cad719fef39d` across 123 existing source files changed from the original starting revision; one deleted path was excluded. This includes incoming work, not just this CRM implementation.
- Portal: Next.js 15.5.18 development server, port 5000, `.next`; attempted production build uses separate `.next-build`. PostgreSQL uses Unix sockets with TCP disabled.
- Stable fixture profile: `staging`; independent destructive test profiles: `acceptance`, `pilot-acceptance`, `regression`, `upgrade-check`. No shared database URLs/credentials are used by the fixture tools.
- New migrations: `20261126000000` through `20261126000006`; applied only to private fixture databases. The last adds a current-booking status projection without changing stages or resurrecting historical bookings.
- Source: `portal/lib/crm/{context,http,suite,staging,ingress,engine,model}.ts`, `portal/components/crm/`, CRM API routes, `scripts/crm-preview.py`, `scripts/crm-worker.py`, the seven migrations and focused acceptance tests.
- Working-tree exception outside CRM: corrected invalid JavaScript quote delimiters in `portal/components/owner/ui.tsx` to unblock parsing; no copy or business rule changed.

| Check / exact command | Result | Evidence level / limit |
|---|---|---|
| `node --test portal/tests/crm-suite.test.cjs` | **17 passed, 0 failed** (16 scenarios plus parent) | Actual isolated PostgreSQL + real handlers; external I/O simulated |
| `CRM_REHEARSAL_PROFILE=pilot-acceptance node --test portal/tests/crm-pilot.test.cjs portal/tests/crm-context.test.cjs` | **14 passed, 0 failed** | Signed provider doubles, staff/recipient leg handling, replay/role guards; not real Twilio |
| `python scripts/crm-upgrade-rehearsal.py` | **Passed** | Existing payload/history/booking/uncertain outbox/action ledger unchanged; native replay did not duplicate booking |
| `node scripts/crm-staging-scenario.cjs meta` twice | **Passed: one opportunity** | Signed local HTTP adapter; no Meta Graph request |
| `node scripts/crm-stop-restart-check.cjs before`, restart **CRM isolated rehearsal**, then `... after` | **Passed** | A queued/held intent became one suppressed row, no provider SID, original booking preserved; later reply did not clear STOP |
| `node scripts/crm-staging-scenario.cjs no-show <fixture-id>` / `... enroll <fixture-id>` | **Passed after harness/projection corrections** | Explicit native outcome injection in private fixtures, not real staff attendance/payment acceptance; enrollment replay created no duplicate membership |
| `npm run test:staff-enrollment` | **34 passed** | Offline integration; no real Stripe/Resend/Supabase |
| `python scripts/test-scheduling.py` | **Passed** | Disposable PostgreSQL permissions, resources, credits and concurrency checks |
| `python scripts/test-coaching.py` | **Passed** | Disposable PostgreSQL author/family/location boundaries, persistence and attribution |
| Trainual tests via existing TypeScript CommonJS loader | **7 passed** | Offline tests; first `--import tsx` attempt could not run because `tsx` is not installed; no dependency was added |
| `cd portal && ./node_modules/.bin/tsc --noEmit -p tsconfig.crm.json` | **Passed** | CRM-focused static check, not runtime acceptance |
| `cd portal && ./node_modules/.bin/next lint --dir components/crm --dir lib/crm --dir app/api/crm --dir app/crm-staging --dir app/inquire --dir app/staff/crm` | **Passed without warnings** | CRM-focused lint |
| `CRM_REHEARSAL_PROFILE=regression npm --prefix portal run test:crm` | **Failed: 15 pass / 3 reported failures** | Same two substantive failures as pre-change baseline, plus failed parent: call timing/cap and provider-acceptance assertion. The `&&` chain stopped; pilot/context were run separately above |
| `npm --prefix portal run test:navigation` | **27 pass / 2 fail** | Existing payments wording assertion; client-side package navigation reads undefined `.length` |
| `npm --prefix portal run test:retention` | **22 pass / 1 fail** | Existing rendered-surface assertion expects `High School` |
| `npm --prefix portal run typecheck` | **Passed after sync** | Main-project changes resolved the earlier semantic errors; original failures remain in `pre-sync-portal-types.log` |
| `npm --prefix portal run lint` | **Passed with existing warnings after sync** | Run separately; CRM-focused lint remains clean. Original failure retained in `pre-sync-lint.log` |
| `npm --prefix portal run build` | **Passed after sync** | Isolated `.next-build`, including standalone output. Incoming main configuration skips lint during build; the separate lint command above was still run and passed. Type checking was not disabled |
| Authenticated browser, desktop + 390px | **Front-desk and manager journeys passed** | Real staging form login, callback/draft/booking persistence, v1/v2 pinning, cancel/pauses, manager export 200 versus front-desk 403, location and manager-write denials, all-tab loading; provider/device acceptance excluded |

Desktop screenshots include the requested **1440×900** capture and narrow screenshots are **390×844**. The narrow check found and fixed Context close-focus return, Escape and five sub-44px fields; a targeted recheck passed all three behaviors and all 18 visible drawer targets. Visible focus and reduced-motion styling passed. Inputs have accessible names; a full WCAG/contrast/screen-reader audit and input-level error association were **not certified**.

A public sign-in screenshot after sync is `generated-artifacts/crm-rollout/login-after-sync.jpg`. The page returned 200 and rendered the form; the capture logged one unidentified resource 404, not a failed sign-in attempt. No all-resources-clean claim is made for that capture.

The staff-only pilot intentionally blocks autonomous transport. An SMS node must have pinned workflow approval/delegation **and** pass the existing location authority and dispatch gates; publishing a graph is not live-automation approval.

The initial baseline’s full portal typecheck stopped on the invalid quote delimiters. After that minimal syntax correction, existing semantic errors became visible. Navigation/retention failures are outside the changed CRM surfaces; they are **not represented as passing baseline tests**.

The post-sync rerun again passed **17 CRM checks and 34 staff-enrollment checks**. Navigation remained **27/29** and retention **22/23**. The newer main-project changes fixed the portal type/lint/build blockers; they are no longer reported as current failures. Scheduling/coaching and pilot/context results predate the sync; their tested source was unchanged.

Workspace logs and screenshots are under [`generated-artifacts/crm-rollout/`](../../generated-artifacts/crm-rollout/), excluded from Git/deployment. The versioned [evidence index](overnight-evidence.json) records sanitized outcomes. Do not attach the credential file, signing key, cookies or private sessions to evidence.

**Cleanup:** no shared/customer records were changed or deleted. Accepted staging records, opt-outs, workflow history and test evidence were retained. An optional stop attempt for six disposable test servers did not report success; their data was left intact. The accepted staging and original preview profiles were excluded from that cleanup. See `generated-artifacts/crm-rollout/cleanup.json`.

## Outstanding acceptance owners

| Owner | Exact input / remaining check |
|---|---|
| Frisco administrator | Confirm actual staff identity, canonical role/capability and exact location grant without owner escalation; approve any real setup changes separately |
| Frisco Twilio administrator | Reauthorize working facility-owned access; confirm account/sender/callback configuration, separate staff handset, approved staff recipient identities and business-approved contact policy |
| Physical phone operator | Perform inbound/delivered reply, answered/unanswered calls, missed-call callback and real STOP; retain provider evidence privately |
| Meta page administrator | Authorize page/form, secure app/page credentials and allowlisted test lead; compare retrieved lead ID to one native opportunity without publishing an ad |
| AI administrator | Approve synthetic-only model configuration and a bounded real-model test; then repeat unapproved offer, coach request, timeout and stale-slot scenarios |
| Location owner | Decide actual mailbox/provider and confirm everyday email scope; authorize OAuth/resync requirements before live two-way email is certified |
| Migration operator | Supply authorized GHL snapshot/delta, mappings and history limitations; reconcile real counts and route ownership before any proposed cutover |
| Release maintainer | Review the remaining legacy CRM, navigation and retention failures; disposition lint warnings. Portal typecheck, separate lint and production build now pass |

**Readiness:** suitable for reviewing the named synthetic staging evidence. **Not certified for real Frisco outreach, shared-data cutover or production release.**
