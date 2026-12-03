# Lead calendars and CRM release acceptance

## Release decision

**Calendar-only scope: PASSED in isolated staging.** The user narrowed this
task to the lead-calendar feature after the original combined CRM-release brief.
Calendar-specific automated, database, build and desktop/mobile acceptance
passed; the calendar candidate is ready for the supported task-to-main merge.

The separate, full-CRM/provider release remains **BLOCKED**. Outstanding
Twilio/Gmail/Meta findings below are not dependencies of the calendar booking
feature and are not claimed as passed. Keep them tracked in the existing
self-service/provider work; they must not be used to describe this calendar
implementation as defective.

No production deployment/publication or customer/provider action is authorized
by this calendar-only merge.
No provider route was changed, message sent, number purchased, shared database
migrated, membership charge attempted or application published by this work.

The approved three-screen calendar prototype is the implementation baseline.
Personal calendars book one coach; shared pools select **one** available host.
No additional design approval is assumed for a material departure.

## Candidate and merge arrangement

- Discovery: checkout reported `main`, base commit
  `ec6ab6c3f417974d04503f4dee49816ad1eef67c`.
- Work is a candidate working tree in this task's isolated project copy.
  There is no separate local source branch to merge into `main`. A local
  `git merge` would therefore misrepresent the arrangement.
- The supported task completion/merge process must promote only the reviewed,
  exact candidate after the release gates pass. No merge was performed here.
- The pre-existing generated mockup-component ordering change is not part of
  the calendar implementation.
- Candidate code fingerprint:
  `c3334939fa6024fce91f29f5438720070b6de094a26b3dce9a9ea51be4cd9322`.
  `candidate-manifest.json` records hashes of 27 changed portal, script, test and
  migration files. Documentation, project memory and the unrelated generated
  mockup file are excluded from that code fingerprint. This identifies the
  tested code; it is **not** an approved release checkpoint or a merge claim.
- At the read-only provider preflight, the workspace's current `main` checkpoint
  was `3db1e452274d245d8c1311e84ab7cbc184f73745`. All 27 recorded code hashes
  still matched and no additional changed portal/script/migration files existed
  outside the manifest. The changed checkpoint does not represent a branch
  merge or remove any remaining release gate.
- Runtime: portal on port 5000; private `staging` PostgreSQL profile and
  managed rehearsal worker. Disposable test profiles are separate.
- Build output is `.next-build`; the running preview keeps `.next`.
- Shared Supabase and production are not calendar acceptance targets.

## Implemented calendar scope

Calendar directory and editor are under **CRM → More → Calendars** in staging.
Public lead entry is `/book-lead/<slug>`. These are separate from `/book/<tenant>`
and its authenticated member booking RPCs.

- Managers with an explicit location grant create/edit/deactivate multiple
  Assessment, Reassessment and Custom calendars. Each calendar is bound to its
  location, configured native evaluation service, active instruction resource,
  coach assignment, timezone and unique public link.
- Duration must match the configured evaluation service. Numeric rules are
  required staff input, not borrowed prototype defaults or invented policies.
- Weekly windows and dated overrides support whole-calendar and individual-host
  changes. Empty windows mean closed. Windows cannot overlap. Host overrides
  are calendar-specific; they are not external Google Calendar synchronization
  or global coach leave administration.
- Public slots intersect calendar hours, native coach availability, active
  services/resources, manual location capacity and dated capacity overrides.
  Appointment slots are spaced by the configured duration from each window's
  start. Stored appointments use UTC instants, not browser-local timestamps.
- DST spring gaps do not generate fictitious times. Repeated fall times retain
  distinct UTC identities; an interval whose elapsed duration differs from its
  wall-clock duration is rejected rather than ambiguously spanning a clock
  change. Display timezone changes format the instant, not the reservation.
- Buffers reserve the host and configured cage. The tenant reservation lock and
  common booking trigger apply in both directions to member and lead writes,
  including direct legacy member inserts, concurrent requests and rescheduling.
  Native member credits, rental cage rules and capacity policies stay intact.
- Public submissions create a separate CRM prospect thread and opportunity.
  Shared phone endpoints remain separate and require identity review. No
  canonical family/athlete is guessed; guardian verification and marketing
  consent remain false. Booking is neither attendance nor paid membership.
- Booking creation and retry receipts commit with the reservation. Failed
  reservations roll back contact creation. Config edits use revision checks.
  Repeated creates with identical configuration/slug return the saved record.
- Confirmation is on screen. No email or SMS confirmation is sent. Families
  must save their private management link, which supports retrieval,
  cancellation and rescheduling after refresh. Anyone holding it can manage
  that appointment; it does not disclose the private CRM thread or other bookings.
  Its capability is stored hashed; the browser URL fragment is not sent on GET.
- Public link slugs are fixed after creation so previously issued management
  links remain usable. Deactivation stops new bookings, not cancellation.
- Authorized location staff can open appointment threads, reschedule, cancel,
  or record completion/no-show after the appointment start. These actions
  preserve appointment state and audit evidence.
- No lead-booking workflow is emitted to initiate outreach. Existing booking
  observers continue to stop sales nurture and update native appointment state.

## Acceptance matrix

“Passed” below means the named isolated check, not live provider acceptance.
Browser coverage and exact automated results are recorded in the final evidence
section; unexecuted checks are never inferred from source inspection.

| Area / path | Current disposition | Evidence and boundary |
|---|---|---|
| Navigation, sign-in, explicit location/role grants | Passed, isolated automated | Core, context, suite and staging-session tests; authenticated browser coverage tracked below |
| Inquiry intake, retries and duplicate endpoints | Passed, isolated automated | Suite tests; source identities deduplicate, ambiguous endpoints do not merge guardians |
| Contacts, profiles, notes and filters | Passed, isolated automated/database | Contacts UI, contact experience and rollback-only SQL checks |
| Tags, bulk previews, saved Smart Lists | Passed, isolated automated/database | Suite and Smart Lists SQL; existing Contacts filters retained |
| SMS drafts, scheduled sends, notes, STOP and uncertain sends | Passed with synthetic transport | Core/pilot/experience checks; no new real SMS delivery evidence |
| Live Twilio inbound, delivered reply and STOP | **Blocked**, partial saved evidence | Current metadata shows a routed sender, two staff recipients, active pilot and one inbound record; two replies remain held/unattempted. No delivered round trip or STOP acceptance is inferred |
| Calls, outcomes and callbacks | Passed with synthetic transport | Core/pilot checks; physical call legs and missed-call callback remain **blocked** |
| Gmail connection, sync/reply/reconcile controls | Passed offline; historical live staff acceptance | Consent, staff round trip, duplicate sync and reply threading passed in the latest handoff follow-ups; no new email sent |
| Gmail refresh longevity and provider revocation | **Blocked** | These remain outstanding; duplicate-sync and threading acceptance are not being repeated unnecessarily |
| Pipeline, stage edits, opportunities and canonical truth | Passed, isolated automated | Suite prevents fabricated booking, attendance or enrollment evidence |
| Calendar configuration and appointment lifecycle | Passed, isolated database; browser results below | Calendar tests exercise persistence, role/location checks, buffers, conflicts, retries, rescheduling and cancellation |
| Calendar concurrency, shared hosts, DST and resources | Passed, isolated database; final evidence below | Real private PostgreSQL, not the local-only prototype |
| Member booking login, entitlements and shared reservation guards | Passed, complete isolated scheduling contract | Member client/RPC not replaced; resource/credit/waitlist/camp contracts pass; direct authenticated booking writes remain revoked |
| Workflows, triggers, waits, branches, tags and versions | Passed, isolated suite | Side-effect-free simulation, pinned versions, pause/reentry and bounded loops; no live workflow campaign |
| Assistant drafting, manual draft preservation and invalid output | Passed offline; partial historical live model evidence | Prior alternate key metadata + one synthetic adapter response; automatic generation stays paused |
| Reports, cohorts, export and franchise/template controls | Passed, isolated suite | Corporate private-family restrictions and export permissions exercised |
| GHL import, dry-run, replay, rollback and cutover prep | Passed, isolated suite | Synthetic records only; no GHL routing change, real import or cutover |
| Settings and connection wizard | Passed offline | Account/route/reconnect/double tests; existing history preserved, no bindings reset |
| Existing Meta app / Page metadata | **Blocked**, identity/access not verified | Read-only metadata scope only; real lead retrieval, subscriptions and routing remain excluded rather than implicitly authorized |
| Worker recovery, idempotent dispatch and unknown outcomes | Passed offline in pilot/suite scope | No live dispatch acceptance inferred; preserve unknown outcomes rather than resend |
| External busy-calendar synchronization | **Not implemented; out of scope** | Gmail authorization does not authorize Google Calendar |
| Customer campaigns, production rollout and publishing | **Not implemented; explicitly excluded** | Requires separate approval |

## Defects and verification corrections

1. The initial shared-host test tried to book a second concurrent lesson at a
   disposable location with a one-lesson capacity. The scheduler correctly
   rejected it. The test now explicitly uses two-slot **synthetic** capacity for
   that scenario; no live operating number was introduced.
2. Native coach windows must be interpreted in the location timezone, even if
   calendar hours use another timezone. The adapter now keeps those conversions
   separate.
3. Anonymous prospect submission must not satisfy the original verified-guardian
   booking guard by setting a false verification flag to true. A private adapter
   reservation reference now authorizes that one reservation, without changing
   identity or member access.
4. The private guard uses a restricted security-definer context so ordinary
   authenticated member inserts do not need access to private capability tables.
5. Calendar names/types are snapshotted on appointments so later configuration
   edits do not rewrite historical appointment labels.
6. Changed public slugs could strand management links. Existing slugs are now
   immutable; deactivation is the supported retirement path.
7. Public management failures were not displayed in the management screen.
   Cancellation/rescheduling errors now remain visible with a refresh action.
8. Public confirmation retries retain a stable intent key; keys survive a page
   refresh without storing contact details in the retry record.
9. Calendar edits now reject stale revisions rather than overwriting another
   staff member's accepted changes.
10. The older core test read the default profile's signing key even under a named
    isolated test profile. It now reads the active profile; it no longer depends
    on unrelated preview files.
11. A historical core assertion expected the old “Guardian unresolved” staff
    dispatch message. The reviewed contact-experience implementation deliberately
    changed that to “Contact details need review.” The assertion was updated;
    production validation was not weakened.
12. Legacy upgrade comparison treated new nullable adapter/scheduled-send columns
    as modified historical records. It now compares the original record shape
    and separately asserts the added columns remain null on legacy rows.
13. The complete member scheduler has a cancellation-policy guard absent from
    the slimmer CRM rehearsal baseline. Lead adapters now enter that existing
    cancellation scope only after capability or staff authorization. Direct
    updates still fail and member cancellation/credits are not bypassed.
14. Native resource consumers, including camp resource holds, must also see the
    lead appointment's buffers, not just its visible appointment interval. The
    existing resource helper is preserved and extended rather than replacing
    its camp logic.
15. A configuration edit committing while a booking waits could otherwise leave
    the booking using an older buffer snapshot. The public adapter now acquires
    the common reservation lock before reading calendar configuration.
16. New-calendar names no longer freeze an auto-generated slug at the first typed
    character. An empty slug is derived from the final name on save.
17. The public page and staging input fields now retain the approved light
    calendar palette. Private management capabilities are not printed on screen;
    Copy link remains available.
18. Browser acceptance found “— minutes” on a reloaded management link. The
    management summary now returns duration from the persisted booking interval;
    the client displays it, with a neutral fallback for older cached receipts.
    The database/API assertion and final isolated build passed after this fix.
19. Browser acceptance noted low contrast in calendar controls and some older
    suite headings/filters. Explicit light-theme tokens and control colors are
    now scoped to staging. A targeted stylesheet assertion passed; the legacy
    production palette is unaffected. These small fixes did not warrant a
    second full browser pass.
20. A subsequent provider-scope reconciliation found that the handoff's later
    Gmail follow-ups already passed duplicate sync and reply threading. Those
    are now credited above. The creator also already approved the FITT Coaching
    Twilio account; dedicated sender/handsets and actual SMS/voice acceptance,
    not that account-name decision, remain outstanding.

## State coverage and intentional limitations

| Surface | Lifecycle / negative-path coverage |
|---|---|
| Calendars | Create, duplicate retry, edit, stale revision, deactivate/reactivate, immutable slug, invalid numbers/windows/timezones/services/hosts, empty availability, foreign location and front-desk configuration denial |
| Appointments | Create, replay, changed replay payload rejection, refresh, concurrent final-slot requests, shared-host selection, member conflict both ways, buffer/resource holds, valid/failed reschedule, cancellation replay, wrong capability, past/outside horizon, dated exceptions, DST, authorized staff change, premature outcome rejection |
| Contacts / Smart Lists | Create without athlete, edit failure retains inputs, sibling-specific membership predicates, existing filters, advanced dates, private/shared list rename/delete, tags single/bulk, corporate denial; no new permanent contact-deletion UI is claimed |
| Workflows / pipeline / tags | Draft/edit/publish/version constraints, stage transitions, waits/unknown conditions, loop bounds, reentry/pause, manual tag add/remove/archive with history; no silent deletion of audit history |
| Connections / messages | Double-submit, unsupported/routing failures, uncertain-send non-retry, STOP/consent/private contact checks and credential scope/tamper tests use offline adapters; live prerequisites remain blocked |

Hard deletion of calendars and appointments is intentionally unavailable;
deactivation and cancellation preserve history. There is no account-based
management-link recovery, automatic email/SMS confirmation, calendar invite,
cross-calendar busy synchronization or prospect login. Losing the private link
requires authorized staff help. The public transport limiter is process-local,
not a distributed production abuse-protection claim. Public and staff calendar
APIs explicitly reject a non-isolated runtime; this is not a deployed public
booking service.

## Reproducible evidence

Run `python scripts/crm-release-check.py` from the workspace root. Logs and
machine-readable results are written to ignored
`generated-artifacts/crm-release/`. The command uses disposable named profiles,
not a staging reset. Offline provider tests use doubles.

The final calendar suite includes staff rescheduling, stale-edit/create retries,
configuration-save/booking concurrency and the private guard's compatibility
with authenticated member reservations. The separate complete scheduler suite
then installs the CRM adapter over the latest member schema, including direct
write revocation, cancellation-policy and camp guards.

### Automated and database evidence

| Check | Result / evidence |
|---|---|
| Contacts UI | 14 reported tests passed; `contacts-ui.log` |
| Contact experience / Smart List UI | 21 passed; `experience.log` |
| Connections, offline | 14 passed; `connections-offline.log` |
| Email/model, offline | 22 passed; `email-model-offline.log` |
| Suite, workflow, reports, import and context | 20 passed; `suite.log` |
| Pilot/recovery, offline | 11 passed; `pilot-offline.log` |
| Legacy core | 18 passed after corrected assertion; `core-retest.log` |
| Upgrade preservation | Passed after additive-column comparison fix, including final migrations; `upgrade-final.log` |
| Contacts / Smart Lists database | Both rollback-only SQL checks passed; `contacts-db.log`, `smart-lists-db.log` |
| Calendar integration and scoped styling | 15 reported tests passed; `calendars-final.log` |
| Complete scheduling contract | Passed; `scheduling-final.log` |
| TypeScript | Passed; `types-final.log`; also part of isolated build |
| Isolated production build | Passed with separate `.next-build`; `build-final.log` |
| Whitespace / patch integrity | `git diff --check` passed |

Counts are Node's reported test results, including enclosing test containers;
they are not claimed to be that many independent end-to-end journeys. All log
paths above are beneath `generated-artifacts/crm-release/` and are intentionally
excluded from Git/deployment. The original full-run summary retains its two
initial failures; the named retest logs, not a rewritten old result, establish
the correction.

Across the eight Node groups, the current results total **135 reported tests
passed**, including container results. The complete scheduling checks, two
rollback-only database checks, upgrade check, type check and production build
are additional checks, not included in that number.

### Authenticated desktop/mobile acceptance

One consolidated browser pass completed on the isolated staging candidate,
using manager and front-desk fixture accounts. Full evidence:
`generated-artifacts/crm-release/browser-acceptance.md`.

- Manager created a synthetic calendar with the existing 60-minute evaluation
  service, Evaluation cage, First Coach and Thursday 17:00–21:00 hours. Synthetic
  rules were explicitly entered as buffers 0/0, notice 0 and horizon 45.
  Save/reload persistence, edit/save, directory search no-match and Clear filters
  passed. The description was saved but not reread after refresh in the browser.
- A separate no-cookie context opened the public link, navigated to December 10,
  booked a valid slot and verified New York display conversion from Chicago
  without changing the selected instant.
- A fresh context reloaded the private management link, rescheduled to December
  17 at 18:00 Chicago, cancelled, then reloaded again. The final state was
  cancelled with change controls removed. A native confirmation must be accepted
  for cancellation; dismissing it correctly performs no mutation.
- Staff refresh showed the same cancelled appointment and First Coach. Open
  thread selected the correct new contact, with no guardian verification or
  consent and disabled SMS Send/Schedule controls.
- Read-only PostgreSQL confirmed the canonical booking's final state and start,
  linked appointment, false verification/consent and **zero outbox rows** for
  that synthetic contact. The calendar was deactivated after testing; cancelled
  records were retained for audit.
- Inbox, Contacts, Pipeline, Workflows, Settings, Overview, Calendars, Journey
  builder, Tags & audiences, Reports, Recovery and Rollout rendered at desktop
  1440 and mobile 390 with no page errors or page-wide overflow. These existing
  non-calendar screens received navigation/render checks, **not** a second
  operation-by-operation end-to-end pass; the automated suites supply detailed
  functional coverage.
- Calendar editor and public management view also fit the mobile viewport.
- Front desk could read calendars and appointments but had no create/edit
  configuration controls. Its other-location API request returned 403; its own
  location returned 200. Sign-out returned to login.
- No provider connection, mailbox synchronization, send, schedule-send, call or
  shared Supabase action was performed.

The thread's current booking projection uses the rescheduled instant; its older
creation event remains a historical entry, not a separate reschedule-history
line. No attendance is inferred from that event.

`public-calendar-desktop.jpg` records the public light-theme surface. The portal
was restarted once after the final application changes: startup was clean and
the proxied staging login returned HTTP 200. Historical results in
`self-service-uat-handoff.md` remain context, not a substitute for this
candidate's checks.

## Separate full-CRM/provider follow-up — not calendar merge gates

1. Finish mandatory real-provider acceptance from the existing self-service work
   (owned by the existing self-service delivery task, not a parallel rebuild)
   with current explicit staff-only authorization and contact window, preserving
   the existing FITT Coaching sender and two-handset setup rather than rebuilding
   it. The fresh preflight found an already active pilot, not the older
   disconnected state. Both saved windows are 09:00–18:00; text/voice has cap 5
   and Gmail cap 3. Neither was changed. Separate approval is
   required for grant revocation because it may affect the same mailbox at
   other locations using this application.
2. Review the final report and candidate through the supported task merge flow.
   No calendar schema or route should be promoted to a shared target on the basis
   of this staging implementation alone.

The exact proposed next steps and approval boundaries are in
`staff-only-provider-test-scope.md`. Meta remains limited to existing app/Page
identity and metadata verification; real lead retrieval, subscriptions and
routing are not part of this proposal or a claimed acceptance result.
The authorized read-only preflight's findings and active-pilot stopping guard
are recorded in `provider-preflight-results.md`. After inspecting the existing
adapter's behavior, two enforced GET-only Twilio requests passed without
changing pilot state. Neither inventoried number's combined SMS/voice callback
configuration matches this workspace's expected callback. The intended target
must be reviewed; this is not permission to reroute the existing sender.
