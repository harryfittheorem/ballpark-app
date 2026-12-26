# Clubhouse performance — 23 December 2026, release evidence

## 24 December 01:00 IST — signed-in recheck of the 00:47 release

Supersedes the initial no-snapshot observation. Two sequential passes with a Plano-only synthetic owner, verified assigned to one site. No bodies retained. 18/18 HTTP 200; temporary owner and HQ sessions revoked. Workspace HTTP client and HQ recent-instance observations are **separate**: no Server-Timing on any response, no request-level pairing, no inferred network residual. Columns are milliseconds, first / second observation (n=2 per route), not cold/warm browser labels.

|Route|Workspace headers|Workspace complete|HQ origin headers|HQ origin complete|
|---|---:|---:|---:|---:|
|Dashboard|986 / 429|1165 / 626|662 / 331|853 / 528|
|Calendar|719 / 578|753 / 589|599 / 475|635 / 495|
|CRM document|948 / 787|1241 / 797|618 / 467|913 / 479|
|Contacts API|1366 / 1085|1479 / 1146|1277 / 948|1279 / 950|
|Pipelines API|738 / 899|800 / 973|—|—|
|Suite API|2810 / 3229|3241 / 3623|2616 / 2935|2631 / 2949|
|Members|774 / 612|1701 / 1399|481 / 313|1410 / 1102|
|Payments|640 / 507|944 / 618|349 / 409|656 / 523|
|Agents|656 / 744|980 / 1089|365 / 447|689 / 790|

Pipelines normalized to a shared path, so no origin attribution. HQ showed one verification per document; Agents had six database calls per document, same account, not a scaling test. Browser sign-in was unavailable in the isolated browser environment. India geography, vitals delivery, hydrated controls and readiness remain unverified. No synthetic vitals submitted.

|Snapshot|Historical supplied ms|Hourly discrete p50 / p95 ms (n=2 each)|Target median|Observed|
|---|---:|---:|---:|---|
|Contacts|~3000|266 / 495|<500|Under|
|Sales|2000–3000|308 / 323|<400|Under|
|Suite|~1000|1241 / 1489|<300|Over|

Small sample, not sustained performance. At 19:30 UTC, the 19:00 UTC hour had 18 groups, 57 observations (12 origin, 12 database, 6 snapshots, 25 jobs, 2 cold). HQ still reported `storage-unavailable`. Isolated reproduction against the queue with one failed save followed by two successful saves returning no alerts left the warning set all three times. Successful no-alert saves return before updating status. This explains how a stale warning can persist, not the cause of the original error. Revision log access remained unavailable. 13 focused performance and history tests passed.

## 24 December IST — published recheck (supersedes the earlier version check)

Public Autoscale build `1f8fd489-2412-4d5c-b792-f29805bdc3f3`, successful 23 December 19:17:38 UTC (00:47:38 IST). Checked 19:20–19:22 UTC. Partial verification, **not a full pass**. Assigned North America `us-central1` unchanged; database previously verified `us-west-2`. All hourly rows said `unobserved` for source region. No evidence of DB egress placement or regional gain.

|Measure|Before|Published observation (ms unless noted)|Target / status|
|---|---|---|---|
|HQ hourly history|404|Signed out 403 JSON (1); synthetic HQ 200 private/no-store (2), same 3 groups and 10 samples, not 20|Access passed; both reads reported `storage-unavailable`. At least one collector error; not proof of continuing outage or successful alert delivery.|
|Cold server + boot|Unavailable|2 `other` responses: 7486 and 8243|Both over 3000 alert threshold. Not cold browser usability.|
|Job duration|Unavailable|Bulk n=4 p50/p95 148/223; workflow n=4 565/1001|Descriptive only; one UTC hour starting 19:00, no continuity claim|
|Agent batch|13 historical failures; later direct 200s|Direct RPC, 1/9/50 absent synthetic IDs, one request each: 200/200/200, complete null maps, 140/85/94 ms from workspace|RPC passed. No batch404 row; no proof of dashboard counts or fallback absence.|
|MCP reads|760–1600 typical, first ~5000, different mix|Plano-only QA cookie `list_features` from workspace, 4 sequential successful replies 622/387/348/381; median 384, nearest-rank p95/max 622|Subset under 600/1200/3000. Separate preliminary 727 ms HTTP 200 excluded: nonempty feature list not established. No delegated comparison.|
|MCP origin|n=49 mixed headers 713/2410 p50/p95|HQ recent instance n=5 HTTP 200, headers 296/585, completion 297/586 p50/p95|Different mix, not paired by route; no speedup inferred|
|Hashed files|Private, identity for br-only|7 JS + 2 CSS all Brotli, 2 fonts identity; all 11 private, immutable, max-age 31536000. One JS gzip fallback confirmed.|Compression passed, public caching failed|
|Login size|~216 KB|One login document + 11 modern dependencies, recompressed gzip plus original fonts 213,713 bytes|Estimate <220,000 passed; not browser wire bytes|
|India TTFB / heavy CRM|900–1200 / 5900|n=0 India navigations; public login and sampled MCP responses lacked Server-Timing|<500 / <800 unverified. No same-navigation origin, network residual, DNS, connection or TLS estimate.|
|Calendar / HQ→owner / CRM / dashboard / payments / members / agents usable|≥5300 / 5100 / 6100 / 1720 / 3090 / 2360 / 1870|n=0 warm and cold readiness samples|<2500 warm / <4000 cold unverified|
|Contacts / sales / suite snapshots|~3000 / 2000–3000 / 1000|No hourly snapshot rows (n=0 each)|Median <500 / 400 / 300 unverified|
|CRM overview / streamed Ask|2700 / completion 7800 median, 17000 p95|n=0 overview, first-text and answered turns|<1000 / completion <4000 median, <9000 p95 unverified|

Revision logs unavailable; used the HQ recent and hourly APIs, not a fleet-wide log. No browser vitals in the returned hour. No customer enumeration, load test, activation or outreach. Temporary test sessions revoked. The full `scripts/portal-performance-samples.mjs` run needs an isolated two-location QA tenant (includes unfiltered family and financial reads), a matched 30-question set and an enforced read-only streaming client. The web stream does not pass the mobile `read_only` flag to `askAssistant`. Use India browser samples with actual readiness assertions; keep missing origin pairs null.

## 24 December IST — serving version check (supersedes the hold status below)

The owner confirmed location clearance and reported the updates live. At 00:22–00:23 IST (23 December 18:52–18:53 UTC), the latest successful public Autoscale build was still `eef2b113-ccb9-4a45-bf4d-ce41e0eff0bf`, created 12:49:56 UTC, updated 12:59:40 UTC. The corresponding publication checkpoint `a7609249` lacks both HQ timings and browser vitals routes. The portal monitoring merge `9c723c4c` followed at 18:32:49 UTC. Assigned region: `us-central1`, North America, unchanged from baseline; DB source unobserved. The installed database migrations alone do not establish portal rollout.

|Public check|Before|Serving build, not acceptance|Target / status|
|---|---|---|---|
|HQ hourly history|No deployed history verified|Signed-out GET `/api/hq/timings?hourly=1`, n=1: 404 HTML|Expected 403 JSON signed out, 200 with hourly aggregates for HQ. Route unavailable; no inference about stored rows.|
|Hashed login JS|Private, gzip|One `4bd1b696-bad92808725a934a.js` asset, two 200 GETs: br-only returned identity, gzip returned gzip; both private, max-age=31536000, immutable|Public immutable + Brotli not met on serving build|
|Public login|No Server-Timing|One 200 GET, no Server-Timing|No paired estimate; not an India sample|

Passive log reads were unavailable, not evidence of zero traffic or failures. **Eligible post-merge n=0** for all comparisons below, including India cold/warm readiness, paired origin and network residuals, snapshots, batch, MCP, streamed answers and HQ history. No authenticated benchmark against the earlier build. Resume with a confirmed serving revision containing the portal changes and India QA browser access. No publication, load test or outreach.

**Current gate: Monitoring storage installed; synthetic delivery verified. Published verification outstanding.** Approved live migrations: `20261223090000_agent_live_access_batch`, `20261223090100_crm_snapshot_reads`, `20261223090200_owner_member_window`, `20261223090300_crm_minute_jobs`, `20261223090400_portal_policy_initplans`, `20261223090500_portal_metrics`. No publication, region change, customer outreach, payment or production load test. The Plano/Frisco release hold in [the rehearsal](clubhouse-dec23.md) remains open. Earlier gate entries below are historical; no local time counts as a deployed browser result.

## Plano-only family isolation — release blocked

**24 December 2026 — deployed synthetic QA.** The historical 186-family response remains unresolved. The previous source (`bcc79803^`) returned the entire matching list and relied on the owner wrapper for location scoping. The current `portal/app/api/owner/families/route.ts` also filters primary location before ordering and paging (25 default, 50 maximum). A single 186-row response is incompatible with that limit. This does not establish which build, role, scope or request produced the original report. `portal/lib/owner/memberPage.ts` supplies request-derived locations to `owner_member_window`, intersecting delegated and owner locations when both exist.

Tested the existing `https://ih.fittcoaching.ai` deployment, not a new publication or a verified release SHA. Created a separate QA-only tenant on the same database, **not** an isolated database. `scripts/plano-qa-fixtures.mjs` defines the independent expectations before seeding. Confirmed the family, child and zero-dollar plan IDs and site assignments for all 27 Plano and four Frisco fixtures, then checked the synthetic owner's live role, tenant-wide false, sole Plano assignment and session claims. No customer enumeration, real bookings or charges.

|Deployed check|Result against the manifest|
|---|---|
|Direct families and read-only delegated `list_families`|Both passed: default and explicit empty search agreed; offsets 0/25/50 returned 25/2/0. Exact family IDs and child IDs per family, no duplicates or omissions.|
|Parent and child searches|Direct families, `list_families`, `find_members` and Members each matched the expected Plano fixture for both names and returned zero for each Frisco control search. `find_members` compared child IDs.|
|Members directory and export responses|Exact plan IDs, totals and page sizes: 10/10/7 unfiltered; Hitting 14, Pitching 13; active 18, cancelled 9, paused/pending/at-risk/card-expiring 0 each. Compared every filter and search with its full export response. No Frisco. The SQL clamps out-of-range Members pages to the last page, unlike family offsets.|
|Browser CSV|First Export click reported failure and created no file. Retry showed “Exported 27 plans as CSV”. Parsed the 4,894-byte browser download Blob while allowing the normal download: 14 columns, 27 distinct rows, all 27 expected player and parent keys, zero Frisco. The CSV has no ID columns; the API checks above compared plan IDs. No separate on-disk verification. First failure cause unknown.|

Revoked the read-only grant and signed out the temporary API sessions. Confirmed zero remaining sessions and unrevoked grants for this QA owner after the API checks and again after browser sign-out and rotation of the temporary QA password. Do not lift the release hold without reconciling the historical report with sanitized build, request and effective-scope evidence. Do not replay unfiltered reads against the mixed tenant.

## Deployed baseline, not an after result

Production `portal_request` logs, 08:30–08:39 UTC (14:00–14:09 IST), current build created 08:06 UTC. Filtered by route, owner, finished and status 200; one JSON object per log entry (the log viewer repeats the message on each line). Nearest rank, ms except counts. Samples are not unique users or necessarily documents: the old logger combined actions, RSC and HTML. MCP includes protocol traffic, not just read tools. Small samples make p95 close to the maximum.

|Route|n|Origin headers p50/p95|Origin completion p50/p95|DB calls p50/p95|DB summed ms p50/p95|
|---|---:|---:|---:|---:|---:|
|/owner/calendar|14|221 / 933|934.9 / 1313.6|11 / 13|1328.6 / 1876.4|
|/owner/crm|5|262.8 / 453.5|554.4 / 593.6|4 / 4|438.6 / 599.8|
|/api/crm/suite|3|1865.6 / 1950.3|1972.1 / 1983.8|2 / 2|1172.9 / 1246.5|
|/api/mcp|49|713.2 / 2410.3|714.7 / 2410.9|6 / 24|732 / 2979|
|/owner/members|2|14.2 / 354.9|970.7 / 1143.7|13 / 15|1936.1 / 2735.5|

Inspected fields: event, normalized route, role, status, finished, headersMs, auth, live, db, render, total, queries, verifies, lookups. No raw paths beyond allowed segments, IDs, cookies, tokens or customer fields observed in these records. DB excludes auth and live, sums observed REST durations to upstream headers (overlap can exceed wall time); completion is close, not hydration. No signed-in payments or dashboard sample in this window.

One unauthenticated GET per public path from the workspace, not India, 09:02–09:04 UTC. `/api/health` 200, `/login` 200, `/owner/agents` 307, `/api/mcp` 405. All four lacked Server-Timing via the public proxy. The same window had one matching log per route/status with header durations 4.8, 13.2, 3.1 and 5 ms. No direct deployed origin or correlated header capture, so stripping vs origin omission is **not proven**.

`portal/instrumentation.ts` installs `portal/lib/requestTiming.ts` on Node. New hooks cover write, flushHeaders and end as well as writeHead without buffering. New kind field separates API, action, RSC, HTML and other. `portal/lib/performance.ts` retains only sanitized records and the exact precommit snapshot, not the memo or credentials. `/api/hq/timings` (`portal/app/api/hq/timings/route.ts`) requires verified cookie identity, matching HQ role and fresh live super admin; no delegated access. Private no-store JSON, last 512 closes or 15 minutes on that instance only. This fallback is not durable or fleet-wide. Do not pair by matching route alone.

## India comparison (ms)

|Location / cache|Browser TTFB before|Browser after|DNS|Connect excl TLS|TLS|Origin headers|Estimated network/proxy|Origin completion|Target / result|
|---|---:|---|---|---|---|---|---|---|---|
|India QA owner, cache unspecified|900–1200|—|—|—|—|—|—|—|<500, heavy <800 / blocked|
|India CRM second load|5900|—|—|—|—|—|—|—|<800 / blocked|
|India cold / warm separately|—|—|—|—|—|—|—|—|unmeasured|

Dashes mean unavailable, never zero. `scripts/portal-performance-samples.mjs` accepts measurement location and temperature in `browserSample`. Use fresh navigations and explicit readiness assertions. Estimate = responseStart − requestStart − same navigation's Server-Timing total; excludes DNS, connect, TLS and pre-request delay, includes transit, proxy buffering and first-byte delivery. Redirects, service workers, cache hits or absent/ambiguous timing leave it null. Browser responseEnd is not origin completion. No India browser session here.

## Placement and original pre-migration gates

Current successful public Autoscale deployment: North America, **us-central1** per build metadata. Database target supplied as `exjcwvvglthnxerzpukw`, us-west-2. The local CLI link names that project but does not prove the live region, installed schema or privileges. [Publishing geography](https://docs.replit.com/features/publishing/project-geography) does not offer an exact Oregon pin. Assigned compute can change within geography; no evidence isolating instance count, egress routing or a maintenance event as the cause. Google ingress is not DB egress. Neither the supplied background marketing observations nor request latency identify portal DB origin. Hourly DB-origin history is not available yet.

|Metric|Historical supplied before|Live after|Target|Status|
|---|---|---|---|---|
|Agents batch|13 failures|—|200, flat counts|blocked|
|Contacts / sales / suite RPC medians|~3 / 2–3 / 1 s|—|<500 / 400 / 300 ms|blocked|
|Calendar / owner via HQ / CRM usable|≥5.3 / 5.1 / 6.1 s|—|<2.5 warm, <4 cold|blocked|
|Dashboard / Payments / Members / Agents usable|1.72 / 3.09 / 2.36 / 1.87 s|—|same|blocked|
|MCP reads / overview / first|0.76–1.6 / 2.7 / 5 s|—|median <600 ms, p95 <1.2 s, max ≤3 s, overview <1 s|blocked|
|Ask completion median / p95 (older release)|7.8 / 17 s|—|<4 / 9 s|blocked|
|Hashed assets|gzip, private|Brotli; public immutable with the host cookie, private without (24 Dec)|Brotli, public immutable|met for returning requests; [host limitation](#hashed-asset-caching-the-public-host-sets-private)|

`bash scripts/check-portal-batch.sh` creates a disposable socket-only cluster, loads only the local canonical function from `docs/agent-delegation/isolated/location-scope.sql` with a simulated claims hook, installs `docs/performance/isolated/agent-batch.sql` twice, checks service-only execution, six roles/scopes, banned/deleted/missing, duplicate and empty inputs, scope removal and transaction rollback. Passed. Inactive IDs map to JSON null: `portal/lib/agent/connectors.ts` checks key completeness before applying authority; missing keys cause fallback. The existing dashboard still pages grants in windows of 500. No guarantee of constant total requests across grant pages.

Before proceeding: obtain authorized read access to the Supabase project, verify project region, installed signatures, bodies, ACLs, dependencies and migration history; compare canonical and batch with test identities in isolated staging. Require separate approval of the exact migration and rollback, then verify service-only API behavior and counts. No blanket push. No P3–P11 changes or acceptance implied. `PORTAL_ALERT_EMAIL` absent from listed secrets and project configuration; delivery untested.

## Isolated origin evidence only

Disposable Next 15.5.18 production build with `supabase/functions/_shared` and loopback synthetic adapter (20 ms simulated upstream wait). Build and type check passed with billing export warnings; no payment exercise. `node scripts/portal-speed-fixture.mjs 5193 --timings` exercised five requests per page, one MCP initialize, one dashboard request per owner count. Samples below are last responses, **not** India, real RLS, browser usability or production gains.

```text
/owner/agents         Server-Timing: auth;dur=20.4, live;dur=21.5, db;dur=91.6;desc="5 queries", render;dur=17.7, total;dur=69.5
/api/owner/families   Server-Timing: auth;dur=20.3, live;dur=21.2, db;dur=20.7;desc="1 queries", render;dur=9.4, total;dur=52.7
/api/mcp initialize   Server-Timing: auth;dur=20.7, live;dur=20.9, db;dur=0;desc="0 queries", render;dur=15.7, total;dur=57.3
```

MCP origin completion 57.7 ms. HQ fallback returned 200 for active HQ, 403 for owner and 403 immediately after simulated revocation. Dashboard 1/9/50 owners: 200, five upstream requests including one simulated batch each. Scoped family/member paging and full export input, activity cursor passed. `portal/tests/{performance,agent-delegation,assistant-mcp-parity}.test.cjs`: 103 passes. No signed-in production browser verification. `docs/performance/isolated/batch-inventory.sql` is a read-only catalog query for the next gate, not a migration or proof of installation.

## Read-only gate update — supersedes the access limitation above

Supabase Management API confirmed `exjcwvvglthnxerzpukw`, `us-west-2`, ACTIVE_HEALTHY. The read-only catalog showed only `agent_live_access(uuid)` of the two functions. Its trimmed body exactly matched the isolated reference, STABLE SECURITY DEFINER with the same search path, owner and service_role execution only. Matching migration history: `20261206000000 agent_delegation`; no batch definition. Isolated parity and rollback passed again. Proposed **only** `20261223090000_agent_live_access_batch` after explicit permission, no blanket push. Rollback removes only the new `public.agent_live_access_batch(uuid[])` and refreshes PostgREST; the existing compatibility path remains. No live change yet.

## Approved P2 installation — supersedes the earlier no-migration status

**Applied live: `20261223090000_agent_live_access_batch` only** (`supabase/migrations/20261223090000_agent_live_access_batch.sql`). Confirmed active healthy `exjcwvvglthnxerzpukw` in us-west-2 immediately before applying. A single transaction checked canonical function drift and absence of overloads, created the batch, restricted execution, validated empty input, recorded the migration and notified PostgREST. No blanket push or portal publication. Other release gates unchanged.

* Read-back confirmed migration name/version, exact batch body, STABLE SECURITY DEFINER, `pg_catalog,public,pg_temp` search path, only postgres and service_role execute. Read-only management role denied. A read-only transaction compared batch to individual results for seven existing synthetic MCP accounts and one missing identity; all equal, no account data logged. Private PostgreSQL checks separately cover bans, deletion, scope removal and rollback.
* Actual portal service client → live REST: 1, 9, 50 unique synthetic absent identities, one call per size, **HTTP 200 / 200 / 200**, complete keyed null results. No live grant creation. Dashboard mock 5/5/5 is distinct from these API checks. Sustained absence of fallback and end-to-end signed-in live dashboard counts remain unmeasured. Production service role never sent to a browser.
* Rollback requires fresh authorization: drop only `public.agent_live_access_batch(uuid[])`, reconcile only this migration history entry and notify PostgREST in the same transaction. Existing caller falls back to individual reads. No role logic, location scope, manager controls or token display code changed.

## P3 preflight (not approved for live installation)

The installed source bodies for the six proposed replacements matched the repository: `20261126000003_crm_suite_reports.sql`, `20261129000001_crm_contact_smart_lists.sql` and `20261210000300_crm_configurable_pipelines.sql`. Confirmed live sales was volatile. Compared the base, custom, workspace and operator helpers too. No name collision found for new helpers/triggers. `isolated/restore-snapshots.sql` saves the existing six definitions for transactional restoration after drift review. Preserve previously created boards and data on rollback. No approval for CRM activation, channels, provider work or scheduling is implied.

`bash scripts/check-portal-snapshots.sh` passed serially. 163 synthetic contacts; five interleaved EXPLAIN ANALYZE BUFFERS runs per function per variant. No new indexes justified. The two transactional scripts must run sequentially, since both replace the same functions.

|Snapshot|Private before median ms (hits)|Private after median ms (hits)|Target ms|Private / live|
|---|---:|---:|---:|---|
|Contacts|5152.905 (411883)|28.792 (1549)|<500|PASS / unmeasured|
|Sales|4974.451 (396154)|29.428 (1259)|<400|PASS / unmeasured|
|Suite|4.593 (699)|4.307 (546)|<300|PASS / unmeasured; much smaller than live|

`isolated/{check,roles,snapshot-parity}.sql` compared JSONB with array order within a transaction, including manager, front desk, corporate and other-location outcomes, profiles, custom values and standalone sales contacts. Repeated installation, stable reads, preserved privileges, archive and archived-only non-default board initialization, actual restore script output and savepoint rollback checked. For ambiguous memberships the candidate retains the old unordered LIMIT 1 choice per grouped athlete; that choice has no deterministic ordering guarantee. Existing conflicting archived defaults would abort initialization (unique default guard); never delete or overwrite them. Proposed `20261223090100_crm_snapshot_reads` would replace six functions, add three restricted helpers and two triggers, and initialize empty boards transactionally. Not installed.

## Approved P3 installation and portal work — supersedes proposed status

Applied **`20261223090100_crm_snapshot_reads`** only at this gate. Verified healthy Oregon target, all six pre-commit fingerprints and ACLs, missing helper/trigger names and migration version. The transaction checked restrictions and refused an unauthorized synthetic location before commit. After commit the catalog matched all nine bodies, six stable replacements, three restricted helpers, two enabled triggers and history. Live PostgREST calls to contacts, sales and suite with a nonexistent test location each returned 400 `Location not authorized` as expected. These are denial tests, not speed samples. No isolated live CRM dataset identified: authorized JSON and timings are private rehearsal results only. No channel activation, publication or other database phase.

* `portal/components/crm/{CRMWorkspace,CRMInboxExperience,CRMEntry,CRMContactCalling,CRMCustomDataShared,CRMSuitePanel,suitePrefetch}`: the hidden Contacts and Inbox workspaces used to mount together before either had been opened. Defer their first mount; preserve drafts on later switches. Overview no longer starts manager suite prefetch; calls provider runs alongside the main state request. Read timeouts only, no mutation retry change. AI contact control uses the server flag. No historical per-request trace to establish the precise cause of the 17.1 s / 8.2 s outliers.
* `portal/lib/supabase/ownerQueries.ts`: installed `orders` lacks `failure_reason`; removed it from the failed-card select. `portal/app/owner/schedule/actions.ts`: catalog confirms authenticated has no SELECT on `crm_lead_appointments`; removed the unauthorized optional enrichment rather than using elevated access. Booking lead IDs, CRM prospect and separately authorized calendar API remain. No mutation changed.
* P4: public JWKS advertised ES256. Retained `getUser()` because public keys alone cannot confirm current session validity or preserve the unreachable-auth response. HQ skips speculative superadmin lookup for owner hints and `app/hq/agents/page.tsx` skips dashboard work before layout redirect. Coach layout joins the tenant setting. Admin, staff CRM and owner use the existing request verifier. No all-role live browser counts yet.
* P5: `CalendarHub.tsx` used Next action POST `fetchCheckInInstructors` (read-only RPC) and `fetchScheduleRange` (reads) plus GET calendars. Owner/admin now stream instructors from the server, drop the preliminary server-today read and fetch the actual browser range. Location checks retained; range no longer loads form-only data; bookings and waitlist start together. Focus link `BookedDay` uses `fetchBookedDay` (reads); `setPortalLocation` is a user-triggered cookie write, unchanged. No live state/POST comparison yet. `DashboardWidgets`, `PaymentsContent` use `IntentLink` instead of default viewport prefetch. `DashboardContent` suspends secondary revenue panels separately.
* P6: `lib/agent/{grants,scopedExecution,delegatedSession}.ts`, `lib/assistant/context.ts`, `app/api/mcp/route.ts`. Reuse only the current token lookup's one-use grant for single reads. Writes, batches and assistant steps retain independent grant checks. Reuse immutable bearer client only per minted session; mutable cookie copies and verified user/live checks remain separate. `portal/tests/portal-latency.test.cjs` tests concurrency, cookie isolation and rotation. No changes to critical actions, 409 handling or issuance. End-to-end cold/warm speed unmeasured.
* Local checks: 160 passing across calendar-hub, crm-context, owner-scope, owner-figures, performance, agent-delegation, assistant-mcp-parity, portal-latency and member-risk. Separately `crm-inbox-render` had four failures after resolving an alias import: staff contact, live STOP, setup readiness and disconnected SMS text expectations. No signed-in browser verification or deployment.

## P7 isolated only

`bash scripts/check-member-window.sh` exercised `isolated/member-window.sql` in a temporary socket-only PostgreSQL cluster. Checked 40 families across two tenants and two locations, 24 scoped athletes, a two-plan athlete, failed payment, expiry, search, duplicate scope, counts, role privileges and rollback. Three page windows matched full ordered IDs for eight sorts in both directions. Confirmed live input column types, ICU collation, available signature and version by metadata only. Proposed `20261223090200_owner_member_window` is a stable service-only read returning scoped plan IDs, program list, counts and up to three duplicate IDs. No caller installed yet. Rollback before app adoption: drop just `public.owner_member_window(uuid,uuid[],jsonb,timestamptz)` and reconcile its migration record. Real payment hydration and CSV parity still require app integration and verification.

## P7 installed, P8–P9 portal changes unpublished

* Approved **`20261223090200_owner_member_window`** installed on the healthy Oregon target after a second socket-only rehearsal and catalog checks. Verified exact body, STABLE INVOKER, service execution, denial to anon/authenticated, history, and a portal service PostgREST call (synthetic tenant, zero sites, HTTP 200, zero groups). `portal/lib/owner/memberPage.ts` derives scope exclusively from request context, intersects delegated IDs and hydrates just the selected group plans and duplicate matches. `ownerQueries.ts` reuses paged evidence rather than repeating two tenant-wide risk scans. Export requests all matching IDs and hydrates in 60-plan batches. Remaining inventory: owner dashboard still needs aggregate risk evidence across the tenant; owner family search and agent activity have bounded windows, while CRM snapshots still return location-wide collections and HQ location lists need volume measurements.
* Isolated Next production build, 20 ms synthetic adapter, `scripts/portal-speed-fixture.mjs 5193 --timings`: three windows of 10/10/4 athletes matched export IDs; no Frisco matches. Agents sizes 1/9/50: 200 and five upstream requests (one batch) each. HQ timing access, owner denial and revoked HQ denial passed. Owner to HQ 307, no HQ lookups. Five local HTTP samples each, first headers/completion then warm pairs in ms: Members 78/163, 58/137, 60/131, 60/131, 61/134; CRM 74/111, 60/84, 57/80, 58/81, 62/85; Payments 76/91, 64/77, 66/77, 68/74, 63/76. These do not measure interactivity, browser TTFB, Calendar POSTs or real CRM reads.
* `portal/lib/scheduleReferences.ts` five-second in-process reference cache. Verified tenant/session-type RLS and location rule predicate against installed policies. Role and location checks stay live, no shared delegated reads. Capacity and location edits invalidate the local cache; other instances expire within five seconds. `portal/scripts/{start,static-assets}.cjs`: isolated hashed JS 173802 identity, 44969 br, 46359 gzip, all 200 Vary Accept-Encoding and public one-year immutable. Login gzip-equivalent 213890 bytes PASS (<220000). Public host after release unmeasured. Ask thread and POS form lazy; Connect and kiosk payment already lazy. Browser waterfall/visual checks outstanding.
* `portal/lib/assistant/{modelStream,agent,answerStream}.ts` consumes provider deltas for structured confident no-notice answers only. Other tool arguments, hidden text, links and writes are not previewed. Existing NDJSON progress and final saved turn remain authoritative. Synthetic split-frame test observed `Hel` then `Hello` before stream completion; no notice or tool payload leaked. Server `portal_answer` distinguishes first text from completion; no real model or browser timing claim.
* Targeted 13-suite run: 202 passed, including simulated worker sends, history, confirmation, member risk, scope, calendar and delivery. Separate navigation run: four failures also reproduced against the earlier published source (two unresolved UI imports and two text expectations); four inbox render issues above remain. Portal typecheck passed. No production speed signoff.

## P10 minute jobs — isolated only

Verified all three live jobs enabled `* * * * *`: suite SQL, workflow HTTP, bulk HTTP. `docs/performance/isolated/minute-jobs.sql` targets only suite advancement across locations, pending SMS/email and bulk claims. The installed bulk body matches Dec 13, **not** the later Phase 2 file. All four catalog fingerprints matched source in `bash scripts/check-minute-jobs.sh`. This is separate from `idle.sql`; no marketing changes. Fixture verified idle, future and due runs, pending count, location limits, claim retry exclusions, stale recovery, attempted recipient protection, failure rethrow/logs and rollback including function ACLs. Provider-free stub for per-site advancement. Synthetic 2000-record idle probe EXPLAIN ANALYZE BUFFERS: sequential 0.226 ms / 28 hits vs partial status/location index 0.049 ms / 3 hits + 3 reads. No bulk index proposed. Live suite heap 1,556,480 bytes at check; normal index creation can briefly block writes. Use a short lock timeout and transactional rollback on drift. Post-commit rollback would restore the four exact original definitions identified in the harness and remove `crm_minute_runs_idx` and its history entry only. HTTP duration and failure logging is in the two corresponding portal job routes, not yet released. No live job invoked.

## P10 CRM minute jobs installed — supersedes rehearsal status

After specific approval, installed **`20261223090300_crm_minute_jobs`** in a transaction with a one-second lock timeout on the healthy Oregon target. Rechecked four full definition fingerprints against the socket rehearsal, owner/service-only ACLs, valid `crm_minute_runs_idx`, recorded version/name, all three active one-minute schedules before commit and again after commit. Four service-role calls in a read-only transaction used a random absent location, asserted absent in locations, suite and bulk. Suite returned two zero counts; SMS, email and bulk returned empty arrays. No real queue or dispatch invoked. No release of the portal code.

## P10 database growth — pending separate approval

* Management performance advisor: 205 auth initplan findings matched 205 distinct installed policy predicates on 74 tables (stable `auth.uid`, `auth.jwt`, two constant request settings). 65 permissive findings matched their public table, policy names, command and roles in `isolated/rls/groups.tsv`. 36 advisor rows cover uniform sets, 29 involve mixed roles or commands. The advisor expands ALL and PUBLIC and can report one policy set for several commands/roles. Candidate groups only identical `(table,authenticated,command,permissive)` sets including matching subsets of mixed findings. No combining ALL with SELECT, no widening to PUBLIC. 38 groups collapse; 261 public policies become 184. Original USING and effective WITH CHECK predicates are OR'd separately, including implicit check fallback. No table grants, custom functions or RLS flags changed. Future changes targeting old policy names must account for the merged names.
* `bash scripts/check-portal-policies.sh` is an offline PG16 socket rehearsal against catalog-derived policy DDL, with synthetic rows, policy-referenced columns and opaque helper doubles (both outcomes). Fingerprint of all 261 original definitions exactly matches the PG17 catalog. Same read/write results across 105 tables × 8 profiles (HQ, owner, admin, staff, coach, parent, anonymous, service) × 2 helper/identity outcomes × 6 probes: 10,080 comparisons. Includes two sites, different tenant, no site, home/other inserts, updates, moves and deletes. `session_types` plan shows InitPlan. Explicit reconstruction and transaction rollback both restored exact policy metadata. Same 48 `staff_locations` write probes failed with recursion on **both** sides in the fixture. This is not a production write test; isolated roles have broad table privileges to exercise policies and no trigger/constraint side effects. Live policy approval and post-install checks are outstanding. The proposed migration fails closed on changed policy definitions.
* `bash scripts/check-portal-growth.sh` synthetic scoped `EXPLAIN (ANALYZE,BUFFERS)` (one execution per size; not medians). 163 → 1630 contacts: contacts 38.549 → 991.719 ms, sales 42.754 → 1050.408 ms, suite 11.982 → 26.749 ms. Contacts/sales exceed budgets at 10×; suite within. Advisor lists 220 uncovered FKs. The scoped thread/family/kid join was 0.158 → 0.603 ms, returning nearly every thread; no evidence for another index on this path. No blanket FK indexing. This does not establish the cost of every FK or a live speedup.

## Approved P10 policy installation — supersedes pending status

Applied only `20261223090400_portal_policy_initplans` on the verified healthy Oregon target in one transaction with a one-second lock timeout. Pre-state 261 public policies. The 184 post-state definitions, role sets, commands and flags matched the isolated digest exactly, before commit and again afterwards. Table grant/RLS flag fingerprint unchanged, version recorded. Authenticated synthetic owner reads for the nonexistent tenant returned no rows (locations, session types) both before commit and in a separate read-only transaction. No production user writes. Fresh management advisor: **205 → 0** auth initplan, **65 → 29** permissive findings (remaining separate commands/roles), **220 → 220** uncovered FKs.

## P11 isolated monitoring and concurrency rehearsal

* `bash scripts/check-portal-metrics.sh`: isolated service-only write and aggregate-read functions, protected schema and table, constrained fields, minute timestamp, 30-day reporting window and incremental expiry. Tested all thresholds, no TTFB alert after only 14 minutes, heavy-route budget, failure from simulated cron history, role restrictions, invalid area rejection, hourly percentiles and rollback. Live target has the cron history relation and no conflicting function, schema or version. Candidate `20261223090500_portal_metrics` is not installed. Rollback before use removes only its two functions, table, private schema and migration history; after adoption preserve history before removal. No new schedule. No email test yet. No documented per-instance region variable in the platform geography guidance: do not equate assigned compute with observed DB origin. Use `unobserved` when unavailable.
* `scripts/check-portal-concurrency.sh` prepares a fresh production-mode build without credentials. Fixed loopback targets, synthetic sessions, no redirects; preflight must reach the same mock auth, live and family services. Using the earlier isolated production build with the new `scripts/portal-speed-fixture.mjs 5193 --concurrency` mode: each request checked the scoped five-row response. One burst per size, HTTP completion p50/p95: 10 = 207/234 ms, 25 = 202/308 ms, 50 = 294/498 ms. Not a real-database saturation or browser test. No pooling changes.

## Approved P11 installation and portal monitoring — supersedes rehearsal status

Applied **`20261223090500_portal_metrics`** with the target, schema, function names, history slot and cron read privilege checked. Confirmed the exact two function bodies, service-only execution, table RLS and no direct anon, authenticated or service-table access. Service-role synthetic LCP write and hourly read succeeded within a savepoint, and again in a separate rolled-back transaction. Zero retained samples. Portal service client → both live REST RPCs returned 200 (empty batch and empty history). Verified all six approved names in migration history. No scheduler, email recipient, region, signing key or pooling change.

* Unpublished `portal/lib/requestTiming.ts` + `lib/monitoring/{areas,queue,alerts}.ts` report origin header time separately from browser TTFB. Database samples are cumulative per document, not one sample per RPC. Region defaults to `unobserved`: the runtime does not expose a documented per-instance compute placement. **us-central1** is the recorded deployment assignment, not a measured DB source. Oregon is the database target. Neither is used to manufacture region samples. Cold is the first non-static request plus measured process boot time; excludes time before process startup, ingress and network. Snapshot latency is upstream time to headers. Browser samples use document navigation area, never full URLs, names, query strings or record identifiers. `components/PortalVitals.tsx` and `app/api/performance/vitals/route.ts` collect LCP, INP, CLS and TTFB only in the deployed portal and require verified, live staff access. No production RUM samples yet.
* HQ Settings → Portal performance → Load history, backed by `app/api/hq/timings/route.ts?hourly=1` (URL `/api/hq/timings?hourly=1`), shows UTC hour, count, median, p95 and max. Service-only aggregate read after fresh HQ authorization; no delegation. The default endpoint still returns recent sanitized request samples on the current instance. `tests/performance-history.test.cjs` covers the visible table, missing recipient and denial on refresh in a DOM fixture, not a signed-in browser.
* Monitoring batches flush every 15 seconds and immediately for batch 404 or job failure. Short-lived instances can lose buffered samples. Storage failures are logged, not blindly replayed. Alert evaluation happens at ingestion, not via an independent uptime service. Job HTTP handlers record exceptions and failed items; recent pg_cron failures include the direct suite job. Deduplication uses a 15-minute reason/area bucket and provider idempotency. No sample means no proof of healthy operation. Delivery status shown in HQ is per instance; provider acceptance is not proof of inbox receipt.
* HQ configured `PORTAL_ALERT_EMAIL` for production. After separate approval, `portal/scripts/test-performance-alert.cjs --send-to-test-sink` sent **one** synthetic cold-response alert through the existing service. Resend accepted it and returned `last_event=delivered` for that same message. No message went to HQ or a customer. This proves simulator delivery, not actual HQ inbox receipt or operation of the unpublished collector. Mock tests also covered missing configuration, failed delivery, retry and deduplication.

## Acceptance checkpoint — portal not published

Isolated Next production build and `scripts/portal-speed-fixture.mjs 5193 --timings` passed. Synthetic roles: HQ `/hq/agents`, tenant-wide owner `/owner/dashboard`, Plano-only owner `/owner/calendar`, admin `/admin/calendar`, staff `/staff/crm` and instructor `/coach/inbox`: HTTP 200, one identity verification each. HQ, both owners and admin each made one live-access RPC; staff and instructor used their existing separate grant/capability paths, not that RPC. HQ hourly access 200, owner and revoked HQ 403; no history read after denial. Not a browser readiness or real-account signoff. `npm --prefix portal run typecheck` passed. 247 tests passed across 17 targeted suites (including Ask UI, confirmations, immediate actions, history, performance and HQ history). Separate previously reported navigation and inbox failures are not included.

|Measure|Before (historical deployed)|After / environment|Target|Result|
|---|---|---|---|---|
|Agents|13 batch failures|Live RPC 200 for 1/9/50; isolated portal 5 calls each|200, flat|RPC pass, published portal pending|
|Contacts / Sales / Suite|~3000 / 2000–3000 / 1000 ms|Private medians 28.792 / 29.428 / 4.307 ms (n=5 each)|<500 / 400 / 300 ms|Private pass; 10× single-run Contacts & Sales over; live unmeasured|
|India document / heavy|900–1200 / CRM 5900 ms|No paired release sample|<500 / <800 ms|Blocked; see India columns above|
|Calendar / owner via HQ / CRM usable|≥5300 / 5100 / 6100 ms|No release sample|<2500 warm, <4000 cold|Blocked|
|MCP read median / p95 / max|760–1600 typical, first ~5000 ms|Isolated cookie reads 82 / 130 / 137 ms, n=20|<600 / <1200 / ≤3000 ms|Private subset pass; delegated live unmeasured|
|MCP CRM overview|2700 ms|No comparable sample|<1000 ms|Unmeasured|
|Ask answered median / p95|7800 / 17000 ms|Incremental fixture only; no live first-text or completion samples|<4000 / <9000 ms|Unmeasured|
|Members|All scoped plans fetched|Private 10/10/4; all 24 ordered export IDs|One page, full export|Fixture pass; actual browser CSV unverified|
|Hashed JS / login|Identity for br, private / 216 KB|Isolated br + gzip, immutable / 213890 bytes|br + public immutable / <220 KB|Hashed JS public pass with a [host limitation](#hashed-asset-caching-the-public-host-sets-private); login bytes private pass|
|Auth initplans / overlapping policy findings|205 / 65|Live 0 / 29|Only demonstrated equivalent rewrites|Pass for reviewed groups|
|Alerting|Not operational|Production recipient saved; simulator delivered (n=1)|Verified test delivery|Test passed; deployed alerting unverified|

MCP samples (ms): `list_features` 59/54/53/53/51, `get_today` 82/82/80/83/82, `get_schedule` 80/75/75/137/103, `find_members` 130/126/128/125/123. Latest synthetic concurrency (10/25/50): completion p50/p95 135/154, 180/279, 318/561 ms. Server-Timing on local `/owner/crm`: `auth;dur=22, live;dur=22.1, db;dur=68.7;desc="4 queries", render;dur=58.4, total;dur=118`. This is server time to headers, not browser TTFB or full completion. All six migrations are recorded in the live history; no other production changes were made.

### Approved deployed Plano-only read-only QA — existing release

Verified live access for the existing synthetic owner: role owner, tenant-wide false, one assigned site (Plano). Used one temporary QA session and revoked only that session. Four GETs to `https://ih.fittcoaching.ai/api/owner/families` with exact test-record search terms, offset 0, limit 25. All returned HTTP 200. Plano parent and child searches each returned the expected one family; Frisco parent and child searches each returned zero. No known Frisco fixture in any result. This passes those four searches on the existing deployment only. No customer identifiers or response bodies retained.

The tenant contains families not confirmed as test fixtures. Unfiltered enumeration and full exports are outside the test-only boundary. The historical 186-family result is therefore **not cleared**. Use a verified test-only tenant with both sites for all-offset, empty search, Members CSV and connector parity checks. Published performance acceptance of the new build remains blocked.

### Task app follow-up — isolated scope and export

No additional tenant needed for local verification. Reused the task's disposable production build with `scripts/portal-speed-fixture.mjs 5193 --timings` (24 Plano and 12 Frisco synthetic families). Six five-row offsets including the terminal empty page yielded 24 distinct Plano families. Members returned 10/10/4, and the export matched their ordered IDs. `portal/scripts/check-member-export.cjs` mounted Members in a simulated DOM with the first and export responses, clicked Export, and verified the generated CSV blob, filename and success message: 24 distinct plans and zero Frisco. MCP `find_members` returned only Plano matches for permitted parent/child searches and zero for Frisco parent/child searches. Separate `bash scripts/check-member-window.sh` passed on private PostgreSQL, including multi-plan, scope, sort/page/export parity and rollback. These checks do not verify the deployed unfiltered list, a browser download or live delegated tokens.

### Isolated monitoring integration

On the disposable task build with loopback fixture credentials only, set `REPLIT_DEPLOYMENT=1` on the test server and run `node scripts/portal-speed-fixture.mjs 5193 --monitor`. Passed: a synthetic Members submission (TTFB, LCP, INP, CLS) returned 204 and the fixture received exactly four measurements once, with only area, metric, timestamp and value. Extra fields, raw paths, negative values, oversize, cross-site, signed-out and revoked submissions were rejected. Hourly history read once for live HQ, denied to owner and revoked HQ. The isolated server had no recipient or email credentials. Private SQL monitoring checks and all 12 focused tests passed. This exercises the HTTP ingestion and buffering path, not actual browser timing or public-host delivery.

### Pre-release measurement integrity

`node --test portal/tests/{performance,assistant-mcp-parity}.test.cjs`: 63 passed. `scripts/portal-performance-samples.mjs` reports count, median, p95 and max across 48 sequential read samples and separates first-text coverage from completed turns. A missing preview now stays null instead of copying completion time. Non-confident answers, notices, missing details, confirmations and writes are excluded by failing the read-only run. The four mock CRM overview calls (0.74, 0.67, 0.54, 0.72 ms) and 30 scripted turns (middle sample 6.39 ms, p95 9.46 ms) measure in-process fixtures only, not deployed MCP, provider or browser performance. Neither is a live pass.

### Implementation handoff

Live acceptance was explicitly separated from implementation. After syncing the calendar time-zone work from main, portal typecheck and 42 Calendar Hub, scope and performance tests passed. The appointment panel, CRM calendar connections and calendar form suites passed another 12 checks. Two additional isolated CRM calendar assertions failed (`portal/tests/crm-calendars.test.cjs:145,257`): synthetic public booking expected 200 but got 409; completing a future booking expected 409 but got 200. The tested CRM calendar handlers and test file match main. These failures remain open; no 409 behavior was changed. Keep the release hold in place.

## India browser and streamed Ask verification — 24 December 2026: blocked

**Neither acceptance measurement was taken. Keep the release hold.** No browser sign-in, QA session, grant, Ask question, load test or production change was made.

### Release inspected (about 08:15 UTC)

`https://ih.fittcoaching.ai`: public Autoscale deployment, North America, us-central1. The deployment service reports a successful current build. The source commit of that build was **not** established; do not assume it equals the repository head.

### Blockers

1. **No verified India browser.** The workspace egress is Oregon, US. No India browser or device service was found in the environment, and the location of the Agent's test browser is undocumented. Simulated geography is not accepted.
2. **Web Ask has no enforceable read-only mode.** In `portal/app/api/assistant/route.ts`, only `client: 'mobile'` honours `read_only`, and that path returns plain JSON without streaming. Both web NDJSON paths call `askAssistant` without `readOnly`, so a `read_only` field is ignored. A synthetic-sounding question is not an enforced guarantee. This is from the repository source. `scripts/portal-performance-samples.mjs` passes `readOnly` to a caller-supplied `ask`; it does not enforce it on the server. Mobile completion times are not a substitute.
3. **Origin timing cannot be paired through the public host.** The `/login` response carried no `Server-Timing` header (one request). Unless an India session shows otherwise, origin and network estimates stay unavailable.

### Results against targets

|Measure|Samples|Result|Target|Status|
|---|---:|---|---|---|
|India first byte, cold / warm, per screen|0|unavailable|<500 ms (heavy <800 ms)|blocked|
|India usable, cold / warm, per screen|0|unavailable|<4 s cold, <2.5 s warm|blocked|
|Origin headers and network/proxy estimate|0|unavailable|—|blocked|
|Ask first-text coverage|0 of 0|unavailable|report with timings|blocked|
|Ask completion median / p95|0|unavailable|<4 s / <9 s|blocked|

Controls on Dashboard, Calendar, CRM Contacts and Opportunities, Members, Payments and Agents were **not** exercised.

### Vitals delivery to HQ storage

A read-only aggregate query (`portal_metric_history()`, the source of HQ's history view) shows the live collector is storing samples, between the 23 December 19:00 and 24 December 07:00 UTC hour buckets:

|Area|TTFB|LCP|INP|CLS|
|---|---:|---:|---:|---:|
|owner|6|7|9|11|
|crm|7|3|1|3|
|hq|2|2|0|1|

All have region `unobserved`. They cannot be attributed to India, to cold or warm, or to a test browser, so their values are not reported as acceptance results. Delivery from a specific browser session to HQ was not compared, and the signed-in HQ screen was not opened.

No `portal_answer` log lines were returned for the currently serving build (36-hour query), so there is no observational Ask timing either.

### Other public observation

One hashed script from `/login` returned Brotli with `Cache-Control: private, max-age=31536000, immutable`. The target is **public** immutable: compression passes for this file, public caching does not.

### Hashed asset caching: the public host sets private

24 December 2026, `https://ih.fittcoaching.ai`, unauthenticated requests from the workspace. No publication or code change.

|Request for a hashed file|`Cache-Control`|`Set-Cookie`|
|---|---|---|
|No cookie (first request from a client)|`private, max-age=31536000, immutable`|`GAESA`|
|Same script again, sending that cookie (3 of 3)|`public, max-age=31536000, immutable`|none|
|All 12 files named by `/login` (8 JS, 2 CSS, 2 fonts), sending the cookie from that page|`public, max-age=31536000, immutable`; JS and CSS Brotli|none|

**The public host sets `private`, not the app.** `portal/scripts/static-assets.cjs` sends `public, max-age=31536000, immutable` with and without a cookie when run directly, and nothing in the repository sets `GAESA`. The host adds that cookie (responses show `server: Google Frontend`) and the same responses arrive as `private`. That the cookie causes the rewrite is an inference from this correlation; the cookie looks like Google session affinity. No app setting for it was found, and the Replit documentation search showed custom response headers for Static Deployments only.

**Limitation accepted and documented:** a request without the cookie gets `private`. A browser that loaded a portal page first normally holds the cookie, so its later file requests should match the `public` rows; this was replayed with curl, not observed in a browser. A one-off header check without a cookie will always read `private`. Either way the visitor's own browser may keep the file for a year.

**Nearby caching is not established.** `public` only permits a shared cache to store a file. No `Age` header or other sign of an edge cache was seen, and the documentation search found none for Autoscale. Serving these files from locations near visitors would need a CDN, which is a separate hosting decision.

**Sign-in and account data:** with the cookie, `/login` and `/` stayed `private, no-store`, `/api/hq/timings` (403) `private, no-store`. `/api/health`, `/api/owner/families` (401) and the `/owner/members` and `/hq` redirects carried no `Cache-Control`; none became `public`. Signed-in responses were not requested. Because the host no longer rewrites once the cookie is present, privacy there rests on the app's own headers: the only `public` values found in the app are the hashed files and `/embed/*`. Keep it that way.

Recheck: `curl -c jar -o /dev/null https://ih.fittcoaching.ai/login`, then `curl -b jar -D - -o /dev/null -H 'Accept-Encoding: br' <hashed file URL>`.

### To unblock

* A real browser or device in India, with its location confirmed at test time.
* A published, server-enforced read-only option on web Ask streaming.
* Temporary sign-in to the synthetic two-site QA tenant (`scripts/plano-qa-fixtures.mjs`); revoke only the sessions issued for the run.
