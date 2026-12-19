# Clubhouse regression testing

This is the foundation for full regression of Clubhouse: the Expo member app in `src/`, the Next.js portal in `portal/`, and Supabase in `supabase/`. The catalog is the list of what must keep working. The guard is what keeps that list from ever running against production.

Nothing in this setup merges, deploys, or talks to production. There is no staging environment yet. The Playwright job skips until one exists.

## Source of truth

`tests/regression/scenarios.yaml` is the catalog. Each row has:

| Field | Meaning |
| --- | --- |
| `id` | Unique id, shaped like `BILL-12` or `AUTH-01` |
| `area` | `enrollment`, `booking`, `payments`, `checkin`, `rewards`, `packs`, `reports`, `mcp`, plus the areas already covered by the portal harness |
| `role` | `owner`, `front_desk`, `coach`, `member`, or `anonymous` for signed-out routes |
| `preconditions` | What must be true before the steps |
| `steps` | What the tester or the spec does |
| `expected` | What a pass looks like |
| `priority` | `P0`, `P1`, or `P2` |
| `status` | `automated`, `manual`, or `gap` |
| `test` | Repo path of the automated test. Required when `status` is `automated` |

`tests/regression/SCENARIOS.md` is generated from the YAML. Do not edit it by hand.

The payments section is the Clubhouse Stripe Billing Test Checklist: all 42 rows, same numbers, same categories, same Built / Partial / Gap status. Rows 12, 23, 27, and 28 are the must-fix items and they are the only `P0` rows. `Gap` in the checklist means the product behavior is still wrong, so those rows stay `status: gap` until the product is fixed and a test can pass.

The 22 scenarios in `tests/e2e/SCENARIOS.md` are in this catalog under the same ids. They are `automated` and point at `tests/e2e/suites/`. The `regression-e2e` job also runs Playwright specs under `tests/regression/specs/` for those ids, including AUTH-02, AUTH-03, HOME-02, CRM-01 through CRM-06, MEM-01 through MEM-04, OPS-01 through OPS-04, and COACH-01 through COACH-02. Those specs stay on Frisco Academy unless `REGRESSION_LOCATION_ID` is set.

## Add a scenario

1. Add a row to `tests/regression/scenarios.yaml`. Use a new id. Fill every required field. Use `status: gap` when nobody can run it yet, `manual` when a person can run it on staging, and `automated` only when a test file exists.
2. Regenerate the markdown and check the row:

   ```bash
   node tests/regression/render-catalog.mjs --write
   npm run test:regression:catalog
   ```

3. When you automate it, set `test` to the spec path (for example `tests/regression/specs/portal-smoke.spec.mjs`) and set `status: automated`. The validator fails if that file is missing, and it fails if a `gap` or `manual` row points at a test.

Priority `P0` is reserved for billing rows 12, 23, 27, and 28. New rows are `P1` or `P2`.

## Safety guard

`tests/regression/env-guard.mjs` runs at the start of:

- `npm run test:regression`
- the Playwright global setup
- every role fixture
- `tests/e2e/run-scenarios.mjs` and the `E2EHarness` constructor

The current portal is the test environment. `https://ih.fittcoaching.ai`, `ballpark-app.replit.app`, and Supabase project `exjcwvvglthnxerzpukw` are allowed. There is no separate production host yet, and that database holds test data only.

The run stops, with `REFUSING TO RUN`, when any of these are true:

- the target host is listed in `REGRESSION_BLOCKED_HOSTS` (comma-separated) or in `tests/regression/blocked-hosts.json` (`hosts`). The committed file is an empty list. Add the real production hostname there when one exists.
- a Supabase ref is listed in `REGRESSION_BLOCKED_SUPABASE_REFS` or in `blocked-hosts.json` (`supabase_refs`). That list is empty today.
- any Stripe secret starts with `sk_live` or `rk_live`, or any publishable key is `pk_live`. The guard checks environment variables and the HTML the portal actually serves at `/` and `/login`.
- a card number that is about to be used is not an official Stripe test card. See the allowlist below.

The error names the variable. It does not print the key or the card number.

## Stripe test cards

Only the official test numbers from [Stripe's testing docs](https://docs.stripe.com/testing) may be typed or submitted. `tests/regression/test-cards.mjs` is the allowlist and the helper. `fillTestCard` and `assertAllowlistedTestCard` throw `UNALLOWLISTED_TEST_CARD` before a rejected number is entered. The catalog validator does the same for scenario text: every payment scenario names its card in `test_card` or `test_cards`, and any other 16-digit number fails the catalog test.

| Use | Number | Stripe name |
| --- | --- | --- |
| Success | 4242 4242 4242 4242 | Visa |
| Generic decline | 4000 0000 0000 0002 | `generic_decline` |
| Insufficient funds | 4000 0000 0000 9995 | `insufficient_funds` |
| Decline after the card is attached | 4000 0000 0000 0341 | Attaching succeeds, charges fail |
| 3D Secure authentication required | 4000 0025 0000 3155 | Authenticate unless set up |
| Fraudulent dispute | 4000 0000 0000 0259 | Dispute created during the payment |
| Refund, asynchronous success | 4000 0000 0000 7726 | Refund stays `pending`, then succeeds |
| Refund, asynchronous failure | 4000 0000 0000 5126 | Refund looks succeeded, then fails |

P0 row 12 uses 0341. P0 row 23 uses the success card for the charge that must not be collected twice. That row calls `collect-scheduled-charges` with `scheduled_charge_id` only. The family email or parent name must start with `e2e-`, and a live Stripe key is refused. An empty body is still the daily job and is not used by the regression spec. The spec stays blocked until the regression secrets exist and `REGRESSION_SINGLE_CHARGE_DEPLOYED=true` (set that only after the function is deployed). P0 rows 27 and 28 use the asynchronous-refund card and the dispute card. Do not change the Frisco location's Stripe Connect settings. Do not use a live key or a live card.

```bash
npm run test:regression:guard
```

## Run locally against staging

Leave the variables unset and the command skips. GitHub Actions does not skip: a missing secret fails the job and names the secret.

```bash
npm run test:regression
```

Against the current test portal:

```bash
export REGRESSION_BASE_URL='https://ih.fittcoaching.ai'
export REGRESSION_SUPABASE_URL='https://exjcwvvglthnxerzpukw.supabase.co'
export REGRESSION_SUPABASE_ANON_KEY='<staging anon key>'
export REGRESSION_SUPABASE_SERVICE_ROLE_KEY='<staging service role>'
export REGRESSION_OWNER_EMAIL='qa.owner@infinitehitting.test'
export REGRESSION_OWNER_PASSWORD='<GitHub secret REGRESSION_OWNER_PASSWORD>'
export REGRESSION_FRONT_DESK_EMAIL='qa.staff@infinitehitting.test'
export REGRESSION_FRONT_DESK_PASSWORD='<GitHub secret REGRESSION_FRONT_DESK_PASSWORD>'
export REGRESSION_COACH_EMAIL='qa.coach@infinitehitting.test'
export REGRESSION_COACH_PASSWORD='<GitHub secret REGRESSION_COACH_PASSWORD>'
export REGRESSION_MEMBER_EMAIL='e2e-parent-plano@ballpark.test'
export REGRESSION_MEMBER_PASSWORD='<GitHub secret REGRESSION_MEMBER_PASSWORD>'
# Frisco Academy. Omit this to use the same default.
export REGRESSION_LOCATION_ID='a1180001-0000-0000-0000-000000000002'
export STRIPE_SECRET_KEY='sk_test_...'
export STRIPE_PUBLISHABLE_KEY='pk_test_...'
npm run test:regression
```

Playwright writes these under `generated-artifacts/regression/` (gitignored):

- `playwright-report/` HTML report
- `results.json` JSON report
- `test-results/` traces, kept on failure
- `screenshots/` one PNG per executed test state, named `<id>__passed|failed__<state>.png`
- `agent-report/` nightly HTML, JSON, and draft summary

Every executed test, passed or failed, captures a screenshot. Password, token, and secret fields are cleared before the capture. The kiosk walk also captures the header location control after Frisco Academy (or `REGRESSION_LOCATION_ID`) is selected.

The suite location defaults to Frisco Academy (`a1180001-0000-0000-0000-000000000002`). Set `REGRESSION_LOCATION_ID` to use another location. Browser fixtures set the `portal-location` cookie, and kiosk specs select that location in the header `Application location` control.

Role fixtures are `ownerPage`, `frontDeskPage`, and `memberPage` in `tests/regression/fixtures.mjs`. Owner, front desk, and coach sign in with a service-role magic link. `REGRESSION_OWNER_PASSWORD`, `REGRESSION_FRONT_DESK_PASSWORD`, and `REGRESSION_COACH_PASSWORD` are optional. When one is set, that role uses `signInWithPassword` instead. The member is a parent and cannot open the web portal. BOOK-01 and BOOK-02 sign that parent in with `REGRESSION_MEMBER_PASSWORD` and call the mobile RPCs at Frisco Academy. A fixture skips when its email is missing. It does not fall back to another account.

`REGRESSION_LOCATION_ID` selects the location for those member RPCs. When it is unset, the specs use Frisco Academy, `a1180001-0000-0000-0000-000000000002` (`locations.name = 'Frisco Academy'`). The e2e parent and kid (family `c6e89b61-bab2-41f5-b208-2418f9c28044`, kid `c874bfc9-4d29-4c3d-a8c0-a04a9f4cee7f`) use that location. Frisco's connected account can take charges with the sandbox key. Plano Training Center cannot, so the suite does not book there.

Open slots are built from `coach_locations` and `coach_availability` at that location, then existing bookings for those coaches are removed, the same way the mobile Book tab builds its grid. `get_day_slot_availability` is not used to choose a slot. It takes no location and counts bookings for the whole tenant. A slot has to start at least 25 hours out. Cleanup calls `cancel_booking` with no override and requires `{ ok: true }`. A parent cancel inside the 24-hour window returns `LATE_CANCEL`, leaves the booking in place, and does not restore the credit. Parents cannot pass override.

Frisco has `cage_rental_enabled` false and no cage resources. Cage rental specs skip there. The suite does not add resources. BOOK-02 joins a group session, because `join_waitlist` rejects private lessons.

Signed-out health, the owner dashboard, and the Batch 2B specs (enrollment rejection, member booking, check-in and points, a paused or overdue booking block, the revenue ledger, and MCP auth) skip when `REGRESSION_BASE_URL` and `REGRESSION_SUPABASE_URL` are unset. Batch 2B creates only `e2e-` rows, deletes them in `finally`, and does not change Frisco's Stripe Connect fields.

Do not run `scripts/post-merge.sh`, seed scripts, provision scripts, or `supabase db push` from a regression run. Do not put production URLs or live Stripe keys in the variables above.

## What the test environment is

There is no separate staging project yet. The test target is the current deployment:

- Portal: `https://ih.fittcoaching.ai` (and `ballpark-app.replit.app`)
- Supabase: project `exjcwvvglthnxerzpukw`
- Stripe: test keys only (`sk_test` / `pk_test`) on the test Connect account. The Frisco location's Connect settings are not changed.
- One dedicated login per role, with emails that start with `e2e-`. Records created by a run use that prefix and a run id, and the run deletes them when the app allows it. Existing records that do not start with `e2e-` are left alone.

When a real production host exists, add it to `tests/regression/blocked-hosts.json` or `REGRESSION_BLOCKED_HOSTS`. Until then the block list stays empty.

GitHub Actions sets the two URLs in the workflow. Every credential is a repository secret. The job fails, and names the secret, when one is missing:

| GitHub secret | Used as | Why |
| --- | --- | --- |
| `REGRESSION_SUPABASE_ANON_KEY` | `REGRESSION_SUPABASE_ANON_KEY` | Anon key for the test Supabase project. Opens the browser session. |
| `REGRESSION_SUPABASE_SERVICE_ROLE_KEY` | `REGRESSION_SUPABASE_SERVICE_ROLE_KEY` | Service role for that project. Not a login password. Never printed. |
| `REGRESSION_OWNER_EMAIL` | `REGRESSION_OWNER_EMAIL` | Owner account `qa.owner@infinitehitting.test`. Magic link. |
| `REGRESSION_FRONT_DESK_EMAIL` | `REGRESSION_FRONT_DESK_EMAIL` | Front desk account `qa.staff@infinitehitting.test`. Magic link. |
| `REGRESSION_MEMBER_EMAIL` | `REGRESSION_MEMBER_EMAIL` | Parent `e2e-parent-plano@ballpark.test`. Mobile APIs only. Home location is Frisco Academy. |
| `REGRESSION_COACH_EMAIL` | `REGRESSION_COACH_EMAIL` | Coach account `qa.coach@infinitehitting.test`. Magic link. |
| `REGRESSION_STRIPE_SECRET_KEY` | `STRIPE_SECRET_KEY` | Test-mode Stripe secret (`sk_test_`). `sk_live_` and `rk_live_` fail the guard. |
| `REGRESSION_STRIPE_PUBLISHABLE_KEY` | `STRIPE_PUBLISHABLE_KEY` | Test-mode publishable key (`pk_test_`). `pk_live_` fails the guard, including a key the portal HTML serves. |

Optional passwords, passed through when the GitHub secret exists and never printed: `REGRESSION_OWNER_PASSWORD`, `REGRESSION_FRONT_DESK_PASSWORD`, `REGRESSION_COACH_PASSWORD`, `REGRESSION_MEMBER_PASSWORD`. The member booking specs require `REGRESSION_MEMBER_PASSWORD`. The job still starts without the portal passwords. `REGRESSION_LOCATION_ID` is not a secret. The workflow sets it to Frisco Academy.

## What already fails on main

These were run while adding this workflow. They fail without any of the regression files, so the workflow reports them and stays green. Portal `tsc` does pass, and that one fails the job if it breaks.

- `npm run typecheck` — about 3848 errors. Most are `TS2307` / `TS7006` / `TS2304` from Deno edge functions (`Deno` is not defined, `npm:` imports) and from the root `tsconfig.json` including the portal while `@/` points at `src/`.
- `npm run typecheck:mobile` — 18 errors. `re_evaluations` is missing from the generated database types, and `ConnectHitTrax`, `CreateHitTraxAccount`, and `KioskScan` are missing from the navigation param lists.
- `npm run lint` — 67 errors and 211 warnings. Examples: `react/no-unescaped-entities`, `no-constant-condition` in `supabase/functions/_shared/billing-safety.ts`, and `no-inner-declarations` in `supabase/functions/collect-scheduled-charges/index.ts`.

Two portal tests are not in the default `node --test` command because they throw on import unless a rehearsal profile is set: `portal/tests/crm-voice-ledger.test.cjs` (`CRM_REHEARSAL_PROFILE=voice-tests`) and `portal/tests/crm-calling-ledger.test.cjs` (`CRM_REHEARSAL_PROFILE=call-tests`). Those profiles conflict, and each one expects a local preview socket.

## CI

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`. The job name is `verify`. It runs typecheck, lint (reported, not gating while lint is already red), the node test suites, the portal tests, and the catalog validator. It does not start Playwright and it does not set branch protection. `verify` is the name to mark required later.

A few historical `package-lock.json` entries pointed at Replit's package firewall (`package-firewall.replit.internal` / `.local`). Those hosts are not reachable from GitHub Actions. The URLs now point at `https://registry.npmjs.org/` and the integrity hashes are unchanged. Portal UI tests also install `artifacts/mockup-sandbox`, which is where `react-test-renderer` lives, and the job installs PostgreSQL and `python` for the local CRM preview socket.

`.github/workflows/regression-e2e.yml` runs on pull requests, on pushes to `main`, and nightly at 09:00 UTC. The workflow allows one run at a time, because the specs share the Frisco staging database. The job name is `regression-e2e`. It targets `https://ih.fittcoaching.ai` and Supabase `exjcwvvglthnxerzpukw`. If one of the secrets in the table above is missing, the job fails and prints that secret's name and purpose. It does not skip. The guard runs before Playwright, and the HTML report, JSON report, and failure screenshots are uploaded as artifacts.

## Nightly test agent

`npm run test:regression:nightly` is the agent. The nightly workflow runs the Playwright suite, the mobile UI suite, then `node tests/regression/nightly-agent.mjs --report-only`.

1. Read `tests/regression/scenarios.yaml`.
2. Run the guard. Stop if a blocked host, a live Stripe key, or a non-allowlisted card is present. The current portal is allowed.
3. Run the automated rows through Playwright, `P0` first, then `P1`, then `P2`.
4. Publish the HTML and JSON reports, including screenshots labeled with the scenario id and pass/fail result.
5. Leave `manual` and `gap` rows in the report as not run, with the id and the expected result, so a person can see what is still uncovered.
6. Write `generated-artifacts/regression/agent-report/DRAFT-SUMMARY.md` with the failed ids. Do not merge, do not deploy, and do not touch production data.

Until those secrets exist, the nightly job fails and names each missing secret. It does not skip.

Mobile screens run with `npm run test:regression:mobile`. That starts Expo web with `EXPO_PUBLIC_OWNER_V2_QA=1` and captures Owner/Manager V2, GM checklist, member sign-in, and coach/parent sign-in screens.
