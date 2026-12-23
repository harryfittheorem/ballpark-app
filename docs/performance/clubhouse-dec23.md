# Clubhouse · 23 December 2026 performance rehearsal

**Release blocked.** The reported 186-family response including Frisco has not been cleared against the deployed service. No production traffic generator, shared DDL, scheduler change, new credential, outreach, payment, publication or hosting change was used. Do not infer production passes from these results. All SQL in `docs/performance/isolated/` is for private review, **not** an auto-applied migration.

## Page results

Two separate Next 15.5.18 production builds (baseline `7d7794d6`, after in a separate copy), same workspace, loopback HTTP, simulated Supabase origin with 20 ms wait per request. These exercise the actual portal handlers and RSC rendering, not real network, RLS, third-party scripts or browser hydration. Five sequential samples per row: first hit then median of four warm hits. First hit is not an Autoscale cold start. Times in ms: **response headers / last HTML byte**. Headers approximate first byte; neither is network idle. Status 200 unless noted. The after build precedes the final missing-cookie-hint fallback, identity mismatch guard and removal of the workflow-run detail ceiling; these were typechecked and regression-tested separately.

|Role and path|Baseline first|After first|Baseline warm|After warm|Warm header target|Result (local only)|
|---|---:|---:|---:|---:|---:|---|
|HQ /hq/agents|91/176|239/306|36/126|46/114|<500|PASS, slower headers|
|Owner /owner/agents|80/119|93/116|83/124|71/92|<500|PASS|
|Owner /owner/dashboard|81/88|78/88|86/93|69/77|<500|PASS|
|Owner /owner/members|85/111|80/160|81/106|68/121|<500|PASS headers, slower completion|
|Owner /owner/schedule|76/82|76/85|80/83|65/73|<500|PASS|
|Owner /owner/payments|86/112|80/105|84/95|71/85|<800|PASS|
|Owner /owner/crm|84/105|78/110|78/100|63/81|<800|PASS shell only|
|Owner /hq/agents 307 only|31/115|36/102|31/118|35/100|separate|not an HQ load|
|Owner /api/owner/families|94/94|61/61|94/94|53/53|scope|fixture PASS only|

The Dec 23 supplied measurements are a **different environment**, not the control group. Public client in Punjab, India; separate signed-in QA owner browser, no signed-in HQ baseline. Do not subtract local medians from these.

|Deployed metric|Supplied baseline|Deployed after|Target|Result|
|---|---|---|---|---|
|HTML first byte, owner Agents / Members / Payments|~1100 / 1100 / 2600 ms|not measured|500 / 500 / 800 ms|BLOCKED|
|HQ, owner Dashboard, Schedule, CRM first byte|not supplied as comparable signed-in medians|not measured|500 / 500 / 500 / 800 ms|BLOCKED|
|Owner idle: Agents, Dashboard, Members, Calendar, Payments|3.8 / 4.3 / 5.0 / 5.8 / 7.6 s|not measured|warm <2.5 s, cold <4 s|BLOCKED|
|CRM data visible|2–4 s **after** idle|not measured|separate from idle|BLOCKED|
|Owner → HQ redirect|2.2–3.1 s before destination|not measured|separate|BLOCKED|
|LCP, INP, CLS, errors, dashboard RSC prefetch count|burst reported, count unknown|not measured|no burst|UNMEASURED|
|Auth / live origin|Iowa 74 / 77 ms vs Oregon 21 / 24 ms|not measured|<35 ms each|hosting constraint below|
|Ask completed turns (30)|median 7.8 s, p95 17 s|not measured|<4 / <9 s|BLOCKED|
|Plano-only families|Frisco reported|not verified|zero Frisco on all pages, search and export|**BLOCKED**|

## What the checks established

* **Authority.** `portal/instrumentation.ts`, `lib/{performance,requestTiming}.ts`, `lib/supabase/requestAuth.ts`, `lib/owner/{scope,memberPage}.ts`, `lib/ownerAccess.ts`, `lib/agent/accessContext.ts`, owner layout. Each measured page finished with one `getUser` and one caller live lookup (before: one verification, 2 live, 4 on owner Agents including grant lookups). No permission cache across requests. The hint starts work only; verified identity and tenant control use. MCP batch items and later model steps recheck access. The database wait clock sums observed REST request durations to headers; render is residual wall time outside their union, not CPU. The sanitized Node completion record covers full streaming, not later audit callbacks. No query strings, token prefixes, names, IPs, bodies or record IDs. Unrecognized path segments collapse to `:path`. No buffering. Ingress, edge-only redirects and non-Undici traffic may be unobserved.

```text
Server-Timing: auth;dur=21.3, live;dur=21.7, db;dur=99.5;desc="5 queries", render;dur=14.2, total;dur=73.8
{"event":"portal_request","route":"/owner/agents","role":"owner","status":200,"finished":true,"headersMs":73.8,"auth":21.3,"live":21.7,"db":121.5,"render":19.3,"total":94.3,"queries":5,"verifies":1,"lookups":1}
Server-Timing: auth;dur=20.7, live;dur=20.9, db;dur=20.9;desc="1 queries", render;dur=8.3, total;dur=50.9
```

* **Lists.** `app/api/owner/{families,members/directory}`, `app/owner/members`, `lib/supabase/ownerQueries.ts`, `lib/agent/extendedTools.ts`. Baseline already had `ownerRoute`; the fixture did **not** reproduce the deployed leak. Family picker adds explicit primary-location filtering before range, 25 default / 50 maximum, names and child search. Synthetic 24 Plano + 12 Frisco: six 5-row family windows including empty end, child and Frisco searches, three member pages and ordered full export input passed; no browser CSV download verified. Members HTML 146,329 → 132,759 bytes. Page-only payment lifetime and pause detail cost an extra round trip. The server still scans scoped risk/sort evidence for exact counts; test large sites before approving. None of the fixture HTML pages exceeded 200 KB. Real owner/HQ/CRM response inventory remains unmeasured.
* **Agents.** `components/agents`, `app/api/agents/tokens`, `lib/agent/connectors.ts`. Token dashboard at 1/9/50 owners: **5/13/54 → 5/5/5** origin requests including auth, one sample each with simulated batch support. This is flat for one 500-grant page, not constant SQL CPU: `isolated/agent-batch.sql` aggregates canonical live access, service-only, tested active/banned/deleted/missing. Before approval the compatibility fallback still scales by owner. Stable timestamp/id activity cursor: 103 tied rows delivered 50/50/3 without duplicate IDs. Authorized header streams before the lists.
* **Browser.** `app/{globals.css,login,owner/payments}`, `components/{PortalShell,hq/HQShell,navigation,crm,calendar,player-videos}`, `lib/visiblePoll.ts`, check-in, schedule and rosters. Login modern document dependencies (local gzip estimates plus original fonts): 286,331 → **214,219 bytes**, PASS <220,000. JS 176,012 → 113,298, CSS 37,635 → 28,298. Next first-load JS in kB: CRM 390→214, Payments 131→127, Dashboard 125→125, Agents 118→119, Schedule 134→135, Members 145→146. Mixed, not a universal reduction. Favicon 404→200. Hashed JS local `public, max-age=31536000, immutable` both builds; supplied deployed `private` likely needs ingress review. `Accept-Encoding: br` returned identity locally: **FAIL**, require approval for proxy/CDN Brotli and shared cache only for public content-hashed static files. Never cache authenticated HTML, RSC or API replies publicly. No Connect session until workspace expansion. Shell navigation opts out of viewport prefetch. Timer unit test covers hide, immediate return, focus dedup and cleanup. Active call heartbeat remains intentional. Voice, video, QR and document waterfall coverage, both themes and hidden network counts require browser verification.

## Private database

`bash scripts/check-portal-snapshots.sh` runs a private synthetic profile, guards the data directory, compares JSONB including array order in one transaction, then rolls back. `isolated/{check,sample,roles,snapshots}.sql`: 163 contacts, five interleaved EXPLAIN ANALYZE BUFFERS executions per function before and after. No added index justified by these plans.

|RPC|Supplied deployed median|Local baseline ms (shared hits)|Local after ms (shared hits)|Target ms|Result|
|---|---:|---:|---:|---:|---|
|contacts|3300|5294.3 (380560)|29.34 (1549)|<500|PASS private|
|sales|2100|4928.68 (362966)|27.38 (1256)|<400|PASS private|
|suite|1000|4.60 (695)|4.07 (534)|<300|PASS private; not representative of live complexity|

Grouped joins and staff eligibility, pipeline backfill plus insert trigger instead of read-time writes. Two installs passed; compared manager output, front desk, corporate and other-site access/refusals. Verify empty and archived-only pipelines, ambiguous ties, every optional annotation and differing deployed definitions before adoption. `isolated/policies.sql` inventories the installed subset and rehearses simple invariant expressions only. Family SELECT and tenant-pinned UPDATE parity checked under six role claims on private Postgres, not all deployed policies. **205 warnings / 65 overlaps are supplied counts, not a verified catalog**; no broad merge or production policy clearance. `isolated/idle.sql` tests pending SMS/email and bulk claims including stale work, empty lanes and second claims; marketing lease, cooldown and retry checks and simulated dispatch tests passed. No scheduling alteration; global workflow advance and actual duty-cycle savings unmeasured.

## Connector and Ask or jump

`lib/agent/{grants,delegatedSession,scopedExecution,tools,toolKit}.ts`, `app/api/{mcp,assistant}`, `lib/assistant/{context,agent,answerStream}.ts`, navigation palette and task handling. Joined token lookup, isolated per-mint setup, fresh grant restrictions and live authority; successful MCP read audit uses Next post-response work with explicit failure logging, not a durable queue. Writes remain synchronous. Compact detail pages retain workflow steps and runs beyond row 100. Exact authorized navigation bypasses model. Four-second eligible read reuse **within one turn only**, never cross-request; guards and audit remain. NDJSON progress and reconciled read answer precede verified links and history completion. Raw provider tokens are not exposed because denials, uncertain writes and booking receipts can supersede model text. First text vs completion with a provider remains unmeasured.

|Read|Supplied connector median ms|Mock baseline → after ms|Target ms|Live result|
|---|---:|---:|---:|---|
|connection_info|1172|0.60 → 0.61|600|BLOCKED|
|location overview Plano / Frisco|1662 / 2444|5.68 → 6.03 / 4.81 → 5.28|600|BLOCKED|
|today / schedule|1277 / 1223|2.52 → 2.53 / 1.47 → 1.55|600|BLOCKED|
|families / find members|1356 / 1475|0.50 → 0.55 / 1.68 → 2.06|600|BLOCKED|
|failed payments / revenue|1424 / 1230|1.37 → 1.54 / 1.04 → 1.15|600|BLOCKED|
|retention follow-up / billing|1472 / 1725|3.75 → 1.59 / 4.46 → 9.77|600|BLOCKED|
|crm_overview|3422, 178896 chars|0.57 → 0.66|1000 and <50 KB|BLOCKED|

Four sequential in-process samples each on both source snapshots, empty mock reads, no network or external auth. Independent 112-workflow fixture: **1,708 bytes** compact, full detail checked. Synthetic test operation IDs `c1106487-5510-4706-a84e-e1e2f54fa2e2`, `f3a174b0-890f-4cb2-9583-56327c642203`, `26a5d233-feaa-41cf-bdd9-f980e9ccf987`, `b36cb6d6-9504-42aa-be13-0b556360eb26` (not live ledger entries). Same 30 scripted single-read turns before/after, middle sample / p95 6.72/11.40 → 8.14/24.20 **ms**, an overhead regression in the mock run, not evidence of provider acceleration. Do not count these against real connector or answer targets.

## Hosting, reproduction and decision gates

Deployment metadata (not inferred from ingress) reports Autoscale `us-central1`, North America. Database Oregon per supplied brief. [Geography](https://docs.replit.com/features/publishing/project-geography) does not guarantee a selectable Oregon region on this existing deployment. [Deployment types](https://docs.replit.com/features/publishing/deployment-types) allow scale-to-zero; no verified Autoscale minimum-one control. [Pricing](https://docs.replit.com/billing/deployment-pricing): listed Autoscale $2/month base plus $0.60/million compute units and $0.40/million requests; always-on shared Reserved VM starts around $15/month, not a region guarantee. Confirm current quote and placement first. Regional gain **not measured**. Obtain separate approval for a US West canary with confirmed placement and cost; compare identical release and fixture from the same client to both origins, keep original serving and revert traffic to it on regressions. No signing-key or database move.

1. Copy `portal` and shared sources to disposable trees with the same dependencies; never replace preview `.next`. Build and start each with synthetic Supabase URL `http://127.0.0.1:5198` and dummy fixture keys only, Next bound to loopback 5192 (baseline) or 5193 (after). Run `node scripts/portal-speed-fixture.mjs PORT` separately, `node scripts/measure-portal-assets.mjs http://127.0.0.1:PORT`. The fake origin is a filter simulator, not PostgREST. Never point these builds at live data.
2. With approved isolated QA sessions, use `scripts/measure-portal-speed.mjs` only for the demo accounts; `scripts/portal-performance-samples.mjs` exports browser observers and sequential connector/answer sampling. Use a real browser runner to collect idle and standard Web Vitals separately from the observer proxies, assert actual names/actions after hydration, clear browser cache between cold sets, inspect errors, redirects, hidden calls and `_rsc` without recording customer text. Recheck HQ, tenant and restricted owners, admin, staff, instructor, matching and lower-role grants, forbidden and unavailable cases. Exercise Plano-only family and child search, empty and every offset, direct API, member filters, downloaded CSV and connector; Frisco must be absent throughout. Stop release on any discrepancy.
3. Require separate review of actual deployed function definitions, policies, optional data, locks and rollback before any DDL. Preserve original functions/ACLs and policy definitions for transactional restore; remove trigger before disabling seed helpers. Do not drop populated boards. Roll back app separately; missing batch RPC falls back to canonical individual checks. No SQL here is approval to activate it.

### Local verification record

`npm --prefix portal run typecheck` passed. `cd portal && node --test tests/{agent-delegation,assistant-mcp-parity,assistant-history,owner-scope,member-risk,member-invite,owner-figures,performance,marketing-sync-sql,marketing-sync,crm-phase1-workflow-engine,crm-phase2-workflow-engine,crm-bulk-messaging}.test.cjs` passed 219/219. Includes role and grant checks, simulated providers, denials, confirmation, unavailable paths, history, timer and streaming regressions. Owner identity mismatch and redirect checks also passed. The broader navigation, theme-tokens and members-billing runs are **not green**: four navigation failures (two UI import fixtures and two copy expectations), two typography checks (portal/mobile) and the Baseball/Softball URL test also failed against unchanged source. No mobile edits. No signed-in browser verification in this run.
