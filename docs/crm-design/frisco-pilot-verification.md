# Frisco staff pilot: verification and blockers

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
