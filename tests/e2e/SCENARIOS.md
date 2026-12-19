# Ballpark Automated E2E Scenario Catalog

These 22 scenarios are folded into the regression catalog at `tests/regression/scenarios.yaml`, which is the source of truth for ids, priority, and automation status. This file stays the narrative for the harness in `tests/e2e/`. The GitHub `regression-e2e` job executes the same ids through Playwright specs in `tests/regression/specs/` against Frisco Academy.
Every scenario below has an automated implementation under `tests/e2e/suites/` and can be executed by an agent or developer with one command:

```bash
# Run all scenarios against the running dev portal (port 5000)
npm run test:e2e

# Run a single suite (auth, home, crm, members, ops, coach)
npm run test:e2e -- --suite=crm

# Run a specific scenario ID
npm run test:e2e -- --id=CRM-06

# Run against a production build on port 5100
npm run test:e2e -- --base=http://127.0.0.1:5100

# List all registered scenarios
npm run test:e2e -- --list
```

Reports (JSON + Markdown + failure screenshots) are written to `generated-artifacts/e2e-reports/`.

---

## Global Passing Criteria (enforced automatically on every scenario)

Unless a scenario explicitly tests an expected error response, **every scenario fails automatically if**:
1. Any uncaught browser exception (`pageerror`) occurs.
2. Any HTTP `5xx` response is returned by the portal or its APIs.
3. Any React hydration/render error or Next.js error overlay appears.
4. Expected visible UI content does not render within the timeout.
5. Any temporary `[QA]` data created during the scenario fails to clean up.

## Safety & Data Isolation Rules

- **Never sign in as a human customer/owner account.** Automated runs authenticate only dev fixture accounts (`demo.owner.review@ballpark.test`, `staff.trainer.test@ballpark.test`) via temporary Supabase magic-link sessions that are revoked in `finally`.
- **Never send live SMS/emails to real prospects.** Outbound messaging tests use dry-run/UI assertions or `[QA]` test records that are deleted after the run.
- **Every created record is prefixed `[QA]`** and deleted/archived in a `finally` block so Plano Training Center stays clean.

---

## Suite 1: Auth, Roles & Single-Location Isolation (`auth`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `AUTH-01` | Unauthenticated route protection | Anonymous | Visit `/owner`, `/owner/crm`, `/admin`, `/coach/sessions` without cookies. | Each route redirects to `/login` (with `reason=unauthenticated`), returns zero 5xx responses, and never exposes portal content. |
| `AUTH-02` | Owner sign-in & single-location pilot lock | Owner | Sign in as owner fixture, load `/owner`. | Returns 200, renders Dashboard with zero 5xx/pageerrors, and hides the multi-location switcher because Plano Training Center is the sole active location. |
| `AUTH-03` | Coach role boundary enforcement | Coach | Sign in as coach fixture, visit `/owner` and `/admin`. | Coach is redirected away from owner/admin routes and never sees owner dashboard or billing UI. |
| `AUTH-04` | Public health & legal pages | Anonymous | Visit `/api/health`, `/privacy`, `/support`. | `/api/health` returns `{"ok":true}` (200); `/privacy` and `/support` render with HTTP 200 and zero errors. |

---

## Suite 2: Owner Home & Operational Dashboards (`home`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `HOME-01` | Owner Dashboard KPIs & layout | Owner | Open `/owner`, wait for KPI cards and sidebar navigation. | Page renders without `NaN`/`undefined` text, zero 5xx responses, zero `pageerror`, sidebar sections are interactive. |
| `HOME-02` | Today & Follow-Up Hub | Owner | Navigate to `/owner/today` and `/owner/follow-up`. | Both pages return 200, render headings/cards cleanly, and report zero 5xx/pageerrors. |

---

## Suite 3: Front Desk / CRM Workspace (`crm`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `CRM-01` | Front Desk workspace bootstrap | Owner | Open `/owner/crm`, wait for workspace hydration. | Workspace loads cleanly for Plano Training Center, `/api/crm` and `/api/crm/suite` return 200, zero 5xx/pageerrors. |
| `CRM-02` | Contacts tab & search | Owner | Switch to Contacts tab in `/owner/crm`, verify contact list renders and search input filters cleanly. | Contacts view renders without error; `/api/crm/contacts` returns 200; zero 5xx/pageerrors. |
| `CRM-03` | Conversations & rapid tab switching | Owner | Switch across Conversations → Contacts → Calendar → Reviews → Settings in `/owner/crm`. | Every tab renders cleanly with zero 5xx responses, zero uncaught exceptions, and no stuck loading states. |
| `CRM-04` | Reviews tab health (post-fix verification) | Owner | Open Reviews tab in `/owner/crm`. | `/api/crm/reviews` returns 200 (no 500 error), reviews panel renders cleanly without error crash. |
| `CRM-05` | Channels / Settings tab health | Owner | Open Settings tab in `/owner/crm`. | Gmail & Twilio connection status panels render cleanly with zero 5xx responses and no leaked secret tokens. |
| `CRM-06` | Public Lead Booking page (`/book-lead/test` or active calendar) | Anonymous | Open public lead booking page, verify it auto-advances to a day with available time slots, verify honeypot is hidden & empty. | Page returns 200, shows bookable date/time slots (or clean empty state if no public calendar is active), honeypot input is empty and hidden, zero 5xx/pageerrors. |

---

## Suite 4: Members, Players & Billing (`members`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `MEM-01` | Members directory & player detail drill-down | Owner | Open `/owner/members`, verify list loads, open first member's `/owner/players/[id]` profile (if present). | Both pages return 200, render member info cleanly, zero 5xx/pageerrors. |
| `MEM-02` | Billing, Payments & Revenue Reports | Owner | Visit `/owner/billing`, `/owner/payments`, `/owner/failed-payments`, `/owner/revenue-reports`. | All 4 routes return 200, render structured tables/cards without `NaN`, zero 5xx/pageerrors. |
| `MEM-03` | Retention & Member Health queues | Owner | Visit `/owner/at-risk`, `/owner/expiring-packs`, `/owner/cancellations`, `/owner/retention`. | All 4 routes return 200, render cleanly with zero 5xx/pageerrors. |
| `MEM-04` | Enrollment Kiosk initial screen | Owner | Visit `/owner/enroll`. | Returns 200, renders enrollment form step 1 cleanly with zero 5xx/pageerrors. |

---

## Suite 5: Scheduling, Marketing & Training Ops (`ops`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `OPS-01` | Calendar Hub & Schedule | Owner | Visit `/owner/calendar` and `/owner/schedule`. | Both routes return 200, render schedule/calendar UI cleanly with zero 5xx/pageerrors. |
| `OPS-02` | Facility Settings (Cages, Capacity, Coaches) | Owner | Visit `/owner/coaches`, `/owner/settings`, `/owner/settings/cages`, `/owner/settings/capacity`. | All 4 routes return 200 and render cleanly with zero 5xx/pageerrors. |
| `OPS-03` | Marketing & Ad Reporting | Owner | Visit `/owner/marketing`. | Returns 200, renders marketing reporting tabs cleanly with zero 5xx/pageerrors. |
| `OPS-04` | Training Playbook | Owner | Visit `/training`. | Returns 200, `/api/training` succeeds, training overview renders cleanly with zero 5xx/pageerrors. |

---

## Suite 6: Coach Portal (`coach`)

| ID | Scenario | Role | Steps | Passing Criteria |
| --- | --- | --- | --- | --- |
| `COACH-01` | Coach Sessions, Schedule & Inbox | Coach | Sign in as coach fixture, visit `/coach/sessions`, `/coach/schedule`, `/coach/inbox`. | All 3 routes return 200, render coach UI cleanly with zero 5xx/pageerrors. |
| `COACH-02` | Coach Assignments, Families & Redemptions | Coach | Visit `/coach/assignments`, `/coach/families`, `/coach/redemptions`. | All 3 routes return 200, render cleanly with zero 5xx/pageerrors. |

---

## Adding New Scenarios

1. Document the scenario in this file with a unique ID (`AREA-NN`), role, steps, and clear passing criteria.
2. Add the automated test function to the matching file in `tests/e2e/suites/`.
3. Register it in `tests/e2e/run-scenarios.mjs`.
4. Run `npm run test:e2e -- --id=YOUR-ID` to verify it passes cleanly and leaves no leftover data.
