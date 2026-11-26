# Frisco staff pilot: verification records and blockers

This file preserves two separate verification records: the initial pilot check
and an additional read-only snapshot. Neither demonstrates real Twilio delivery.
The later seven-phase **synthetic staging implementation** is documented in
[the staging handoff](overnight-implementation.md); it does not retroactively
change either record or authorize real outreach.

## Initial pilot check

Checked November 25, 2026, America/Chicago (November 26, 01:38 UTC).

## Outcome

**Provider verification is blocked, not complete. No real SMS or call was attempted.**

The disconnected workspace initialization exists. Publishing does not create
the separate pilot configuration, staff operator, phone approvals, or provider
binding. The creator subsequently approved one Frisco location grant for the
nominated operator, as recorded below. No role, provider configuration,
number routing, booking, or shared CRM conversation was changed.

## Current access diagnosis

### Approved access grant and successful API verification

After explicit creator approval, one Frisco staff-location grant was added
for `admin@infinitehitting.com`, guarded by the exact account, tenant,
location and existing canonical owner role. The insert was idempotent.
The account's role and all other location grants were unchanged.

A fresh temporary session then confirmed on both the workspace and published
site:

| Request | Result after approved grant |
|---|---|
| `GET /api/crm?location_id=<Frisco>` | 200; correct location; disconnected; workflow disabled |
| `GET /api/crm/pilot?location_id=<Frisco>` | 200; readiness `disconnected`; unconfigured, inactive and paused |
| Both endpoints with an ungranted location | 403 |
| Both published endpoints without authentication | 403 |

Only the temporary verification session was revoked. No publish or application
code change was required. These are real authenticated HTTP checks, not a new
desktop/phone walkthrough or Twilio rehearsal. The original super-admin login
was not changed; the approved operator must sign in with the nominated account.

The missing location grant is resolved for this operator. Provider setup,
sender, distinct callback handset, contact policy, worker and evaluation
capacity remain pending.

### Earlier follow-up: nominated front-desk operator

The creator subsequently designated `admin@infinitehitting.com` for the
front-desk rehearsal, named **Fit theorem** as the intended Twilio account,
and approved one staff phone (ending **5847**). No sender was identified;
the creator requested help finding it. A distinct second handset is still
needed for the staff-first voice bridge. These inputs were not silently
installed as a complete contact policy or provider configuration.

Read-only canonical permission checks and a fresh, temporary session confirmed:

- The nominated login exists and receives **owner**, not admin, with the
  expected tenant claim. An email's name does not establish its role.
- The login has **no explicit Frisco staff-location grant**.
- Both `/api/crm?location_id=<Frisco>` and `/api/crm/pilot?location_id=<Frisco>`
  returned **403, Location not authorized**, on the workspace and published site.
- Only the temporary verification session was revoked. No grant, role,
  password, or existing session was changed.

This identifies an exact missing grant for the newly nominated operator,
but does not establish which login/session produced the original browser
split. Approval is still needed to add Frisco access while retaining the
account's existing owner role, or to choose a different account with the
intended limited staff permissions.

The connected Twilio account lookup returned **401, code 70004
(Unauthorized)**. The connection recovery check reports an API-key connection
without an inline reconnect flow. Account ownership and number inventory
therefore remain **unverified**; connection status alone is insufficient.
The integration's key/permissions must be checked through Integrations, not
posted in chat. No message or call was attempted.

To find a sender, open the Twilio Console under the intended account and
inspect **Phone Numbers → Manage → Active numbers**. An existing number must
be dedicated to staging and approved for SMS and voice; leave any live
inbox's webhooks and routing unchanged. If none is available, the account
owner can use **Buy a Number**, filter for United States, SMS and Voice,
review charges and regulatory requirements, and separately approve purchase.
US local application-to-person SMS requires A2P 10DLC registration; owning
a number alone does not establish messaging readiness.

References: [Twilio number search and purchase](https://help.twilio.com/articles/223135247-How-to-search-for-phone-numbers),
[Twilio error 70004](https://www.twilio.com/docs/api/errors/70004).

### Original owner-login check

Fresh temporary authentication for the previously approved owner login issued
`app_role=super_admin` and **no tenant claim**. Both the workspace and published
site returned:

| Request | Result |
|---|---|
| `GET /api/crm` | 403, `Staff sign-in required` |
| `GET /api/crm/pilot?location_id=<Frisco>` | 403, `Staff sign-in required` |

Only the temporary verification session was revoked afterward; existing user
sessions were not reset.

The canonical access-token hook gives super-admin status precedence over
tenant owner/admin status. CRM's cookie context requires a tenant-scoped
owner/admin, and its database permission function also requires that role,
matching tenant, and an explicit location grant. A global role alone is not
an approved tenant CRM operator.

Consequently, **the reported split between an open workspace and a readiness
authorization error was not reproduced with a fresh session**. A previously
rendered screen is not proof of current API access. The exact cause of that
earlier browser response remains unconfirmed without its request/session
context. Do not label this as a confirmed deployment or cache defect.

A read-only, rolled-back SQL diagnostic supplied the historical tenant-owner
claims to the existing permission functions. Both `crm_snapshot` and
`crm_pilot_status` succeeded for Frisco; pilot status returned:

- `configured=false`, `connection=missing`
- `active=false`, `paused=true`
- no designated operator, approved identities, or staff handset
- next action: owner must approve the pilot operator and staff-only identities.

This diagnostic was **not a real owner login**, was not used to call a provider,
and does not establish usable front-desk access. It demonstrates that missing
pilot setup alone does not currently produce a permission exception when
tenant-owner claims and the grant match.

## Front-desk access at initial verification

At initial verification there was exactly one Frisco staff-location grant, belonging to the previously
approved owner login. Its current canonical role is global super-admin.
No distinct front-desk login is designated in the pilot configuration (there
is no configuration row). Neither the previous owner walkthrough nor a
synthetic admin test establishes this acceptance requirement.

Required decision: identify the existing approved front-desk login and its
permitted tenant-scoped role, then verify or separately authorize its exact
Frisco grant. Do not remove super-admin access from the current account,
silently add admin privileges, or broaden CRM access.

## Provider and scheduling readiness

Read-only checks of the linked shared development Supabase backend found:

| Item | Current evidence |
|---|---|
| Disconnected Frisco workspace | Present |
| Pilot configuration | Absent |
| Sender / account / credential reference | Absent |
| Approved staff phone allowlist / callback handset | Absent |
| Webhook URL / dispatch contact policy | Absent |
| Provider attempts / events | 0 / 0 |
| CRM threads | 0 |
| CRM evaluation openings | 0 |
| Production rehearsal enablement / worker secret | Not provisioned |

The Replit Twilio connector is marked ready. That does **not** identify it as
Frisco's independently owned account or bind it to the application. Its
documented integration supports message inspection, not sending messages.
No different account, fixture number, or shared credential was substituted.

## Exercise-by-exercise evidence

`npm --prefix portal run test:crm` passed **32 tests**: 18 application/PostgreSQL
checks, 11 pilot checks, and 3 context checks. These use an isolated PostgreSQL
fixture, signed synthetic callbacks, and transport doubles—not the real
Frisco provider or front-desk login.

| Requested exercise | Isolated regression evidence | Real Frisco / Twilio |
|---|---|---|
| Inbound SMS | Signed inbound deduplicated; unknown origin rejected | Not attempted; sender, approved staff endpoint, binding, and callback required |
| Delivered reply | Acceptance kept separate from delivery; signed receipts reconciled | Not attempted; actual message SID and delivered receipt required |
| Staff call | Both endpoints checked; staff bridge completion not treated as recipient answer | Not attempted; distinct approved handset and real voice evidence required |
| Missed-call callback | Replayed no-answer event created exactly one due callback | Not attempted; real inbound call/no-answer and callback state required |
| Booking | One canonical booking won a last-slot race; repeated intent did not duplicate | Not attempted in Frisco; authorized operator, synthetic prospect, and eligible staging opening required |
| Cancel queued follow-up | Canonical online booking stopped sales nurture; cancellation did not restart sales | Not demonstrated in Frisco; queue and canonical booking evidence required |
| STOP | Suppression survived later inbound, disconnect/restore, and database restart | Not attempted with Twilio; staff-originated STOP and subsequent blocked-send evidence required |
| Location isolation | Existing role/location and unapproved-origin tests passed | No real front-desk session available to exercise Frisco and a second-location denial |
| Desktop / phone | Prior walkthrough remains historical owner/isolated evidence | No new authenticated Frisco walkthrough; blocked by current role and missing designated login |

There were **zero Twilio-verified steps** in this run. No new application code
was changed, so no new build, workflow restart, or publish was used as a
substitute for these missing verifications.

## Exact operator inputs and next verification

1. Sign in with the nominated operator account whose Frisco grant is now
   approved and verified. Its existing owner role was retained; this is not
   evidence for a separate limited staff role or a new browser walkthrough.
2. Verify the nominated Fit theorem Twilio account after resolving the
   account-lookup authorization error. Identify a dedicated staging sender
   and a distinct callback handset in addition to the one approved staff
   phone. These approvals are not yet installed in a pilot configuration.
3. Approve the staging callback URL and routing. Do not repoint a live inbox.
   Provision the location-owned provider credential securely; never paste it
   into a document or chat.
4. Record staff identity/consent evidence, facility and recipient contact
   windows/timezones, and contact cap. Provision protected worker credentials
   and confirm its heartbeat in the approved staging runtime.
5. Identify eligible Frisco staging evaluation capacity and synthetic
   guardian/athlete records; do not consume a real family's appointment.
6. Have the designated operator explicitly initiate the staff-only run.
   A human staff handset must originate real inbound SMS, missed-call and STOP
   exercises. Record real provider SIDs/statuses with phones redacted, canonical
   booking identity, cancelled queue evidence, and second-location denial.

Payments, customer outreach, number purchases, production routing changes, and
production rollout remain outside this verification.
---

## Additional read-only verification snapshot

**Status: BLOCKED — real-provider verification is not complete.**  
Recorded November 26, 2026 UTC, against revision `e53c0c679ce4248407c4bde128e61324e7cc21b2`.  
Target: existing shared **development** Supabase project `exjcwvvglthnxerzpukw`, the local private CRM rehearsal and the available Twilio integration. No production inspection or rollout.

This is fresh evidence. It does not inherit the older handoff's owner-role assertion or count simulated delivery as Twilio delivery. Structured results: [verification record](frisco-pilot-verification.json).

## Access diagnosis

1. The existing ignored approval binding still identifies Frisco and an existing confirmed account. That account has **one Frisco grant and zero other-location grants**.
2. The **current deployed canonical token hook** resolves that account to **`super_admin` without a tenant claim**, not `owner` or `admin`. The one account granted Frisco currently resolves to that same role. There is **no designated front-desk pilot configuration**.
3. Read-only calls to the deployed `crm_can_access` and `crm_pilot_operator_allowed` functions, using the hook-derived claims, both return **false** for that identity. These are SQL authorization probes, **not a successful browser login**.
4. Opening a portal route/navigation shell is not proof of CRM data access. `crmContext` independently requires a tenant-scoped owner/admin and explicit location access; `/api/crm/pilot` also requires its requested location to be in that context.
5. Both the main CRM API and pilot endpoint use that context. If the **full inbox actually loads** while only readiness fails, the exact current authenticated requests still need inspection for the same actor, `location_id`, `preview` flag and runtime. That split was **not reproduced** with a current browser session. An earlier screenshot/owner label does not prove the actor's current canonical role.

**Conclusion:** the old binding no longer identifies an eligible staff operator, despite its preserved location grant. The permission denial is supported by current backend evidence. It is not safe to “fix” it by accepting an Owner badge, granting Super Admin access implicitly, changing the account's role or substituting a service-role caller.

Missing Twilio setup is a **separate** issue. An absent credential/policy should produce readiness blockers; it does not by itself explain a location-authorization rejection.

## Provider setup found in this target

| Check | Fresh result |
|---|---|
| Frisco location | Exists and active |
| CRM location binding | One row; tenant matches the real location |
| Connection mode | `missing` |
| Sender / account / credential reference | Not configured |
| Approved HTTPS callback | Not configured |
| Approved contact policy | Not configured |
| Frisco pilot configuration | Zero rows |
| Approved test-phone allowlist / callback handset | Not configured |
| Provider attempts recorded for Frisco | Zero |
| Server provider enablement / protected worker settings | Required settings not present in the inspected workspace environment |
| Available Twilio connection | Read-only account inspection returned **401**, provider error code **70004** |

The Twilio integration was already authorized for attachment and was attached for inspection. The account request did not establish account ownership or working message/call access. Its reconnect context does not offer an automatic reconnect. No message or call was sent. The integration's documented read path is not a substitute for the application's required location-owned transport credential.

“Not configured” means **not present in this inspected development target**, not that no approval or account can exist elsewhere. An operator must point to the actual approved staging setup before it can be used.

## Requested outcome record

| Requested step | Passed with Twilio? | Status and required operator input |
|---|---|---|
| Designated front-desk login and location grant | No | **Blocked.** Identify the designated existing front-desk account. It must have an approved tenant-scoped staff role and Frisco grant. Existing owner/historical walkthroughs do not prove this path. |
| Inbound SMS | No | **Not run.** Restore verified Frisco staging setup, then an operator sends a uniquely labeled test SMS from the approved receiving handset to the staging sender. Require actual Twilio inbound SID plus persisted matching thread, not a synthetic webhook. |
| Delivered reply | No | **Not run.** Designated staff reviews/sends the reply through the pilot. Require real Message SID, signed matching delivered callback/provider status and persisted reviewed wording. Accepted/queued alone is insufficient. |
| Staff call | No | **Not run.** Operator starts the call, answers the approved callback handset and the other staff handset. Require separate real staff and recipient leg evidence; staff-leg completion alone is not a recipient answer. |
| Missed-call callback | No | **Not run.** Operator deliberately leaves the recipient leg unanswered. Require real no-answer/busy evidence and exactly one due callback; inspect/replay receipt without duplicate callback work. |
| Booking | No | **Not run.** With the approved test inquiry and native capacity/resources available, designated staff books an evaluation, refreshes/reopens it and verifies one canonical booking. Do not use an unrelated customer's inquiry. |
| Cancellation of queued follow-up | No | **Not run.** Identify a queued sales follow-up before the staff-test booking; verify booking cancels it, preserves the distinct intended reminder and prevents a later send. No customer queue was modified. |
| STOP | No | **Not run.** Operator sends STOP from the approved test handset. Require real Twilio inbound evidence, durable suppression and cancellation/blocking of queued outbound work. Do not send a real follow-up merely to prove suppression, and do not opt a real customer back in. |

**Twilio-verified requested flow steps: 0.** None is labeled passed from source code, mocks, old walkthroughs or the private rehearsal.

## Work completed independently

- Confirmed shared development target and approval-binding provenance without displaying account identifiers, credentials or phone numbers.
- Read current grant, canonical-role, binding/configuration and provider-attempt facts without changing shared records.
- Ran `node --test portal/tests/crm-context.test.cjs`: **3 passed**, with mocked identity/database I/O. This is current code-contract evidence only.
- Public browser inspection of `/owner/crm` reached sign-in without exposing CRM data. This is an unauthenticated guard check, not front-desk login proof.
- Diagnosed the failed **CRM isolated rehearsal** workflow. `pg_ctl status` reported a PID as running, but that PID belonged to `libuv-worker`, not PostgreSQL, and the Unix socket was absent.
- After checking the PID, absence of an owning PostgreSQL process and absence of the socket, removed **only the stale `postmaster.pid` marker**. Did not reset, delete or replace the database.
- Restarted the existing managed rehearsal workflow. A subsequent tool call confirmed it running, with a private worker heartbeat at **2026-11-26T01:37:27.710398Z** and `paused=true`. This is **simulated/local recovery**, not an enabled Frisco provider worker.
- Did not run reset-based CRM test suites, create users/sessions, change roles/grants, activate a pilot, send outreach, change provider routing, run migrations or make bookings.

No product source was changed. Existing customer records and pre-existing user sessions were not changed. No raw account/phone/message data or authentication material was copied into this report.

**Separate code prerequisite:** the existing `portal-types` workflow currently reports
53 diagnostics caused by invalid quote delimiters in
`portal/components/owner/ui.tsx:39`; the source line was inspected. This workflow
failure is not a newly executed test or proof of a CRM-specific runtime failure.
It must be resolved before claiming a clean current portal validation. The public
sign-in screenshot does not validate compilation of the protected owner pages.

## What the operator must provide or confirm

1. **The existing designated front-desk account**, without a password. If a role/grant change is needed, it requires a specific access decision; verification is not authority to elevate an account.
2. **The existing Frisco staging approval/configuration record:** account identity, dedicated sender, allowed receiving staff handset, a distinct callback handset, approved callback origin, contact windows/cap and staff consent. If stored in another staging environment, identify it; do not point a live inbox at preview or substitute another Twilio account.
3. **Working secure location credential and protected provider-worker setup** in the approved non-production target. Credentials go through the secure configuration flow, never ordinary chat or documentation.
4. **An available operator with the two approved handsets** for inbound SMS, answering/declining calls and STOP. These physical actions cannot be honestly replaced by signed synthetic callbacks.

Once those are supplied, execute the table above in order, recording UTC timestamps, masked participant labels, actual provider SIDs/statuses, persisted native IDs, replay behavior and final paused/suppressed state. Preserve STOP and booking history; do not delete business records as cleanup.

## Reproduction references

- Source authority checks: `portal/lib/crm/context.ts`, `portal/lib/ownerAccess.ts`, `portal/app/api/crm/pilot/route.ts`, `portal/lib/crm/pilot.ts`.
- Dispatch/receipt boundaries: `portal/lib/crm/provider.ts`, `portal/lib/crm/pilotTransport.ts`, `scripts/crm-worker.py`.
- Existing approval binding: ignored `generated-artifacts/crm-pilot/approved-scope.json`; identifiers were bound privately, not printed here.
- Metadata queries: `npx --no-install supabase db query --linked --output json -- "<BEGIN READ ONLY; ...; COMMIT;>"`. Query templates and sanitized returned facts are in the JSON record.
- Local heartbeat query: `psql -XqAt -h /tmp/clubhouse-crm-pg -p 15439 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "<BEGIN READ ONLY; ...; COMMIT;>"`.
- Provider inspection: attached Twilio integration, `GET /2010-04-01/Accounts.json?PageSize=10`; status 401. No create/send endpoint called.

**The requested pilot verification is not complete.** The next step is operator identification and the actual approved staging setup—not another simulated “delivery pass.”
