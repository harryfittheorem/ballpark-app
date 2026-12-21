# Agent Connectors and Ask or jump — acceptance, 2026-12-21 UTC

**Release status: blocked.** No shared changes, rollout, real outreach, financial actions or live fixture writes. The SQL in `isolated/location-scope.sql` is manual, not in the migration queue. Do not release the portal independently: access depends on the new RPC and fails closed without it.

## Read-only preflight

Compared the local Supabase link and configured portal target with `exjcwvvglthnxerzpukw`. History: 301 installed entries through 20270106000000, including coach_locations (20260521000001), phase2_staff_locations (20260601000000), and agent_delegation (20261206000000). Inspected installed catalog columns, FKs, authorization hook, booking, debit, check-in and history definitions, not customer data. Existing grants already have location_ids. The JWT hook prioritizes super_admins, family role, active coach, then staff metadata and tenant slug. Require verified identity, matching claim and current hook result. A coach needs an active row; primary and junction sites count, staff also use staff_locations. Owners require persisted mode. Before rollout verify the owner roster independently: the existing hook's metadata fallback is not an independent staff directory. A missing mode is not grandfathering authority.

**Inventory:** 164 unique delegated names after mapping 25 legacy `propose_` actions to execution names; no duplicates. Use the explicit name sets in `portal/lib/agent/policy.ts`, not the printed subtotals: HQ 9, owner 37, admin 90, front desk 17, coaching 3 and common 8. Only coaches get `get_my_sessions`. Unknown names fail closed. Both paths share the named policy and schema generation; legacy MCP still only prepares proposals. The separate supervised-call registry is unchanged.

**Handler boundaries:** `dispatch.ts` and `actionBridge.ts` retain their closed route and action lists. Actor sessions stay intact. Site IDs are resolved before execution, each local batch gets the real tenant, and reads use scoped PostgREST predicates. Family home is authoritative for kids and memberships; bookings and POS orders carry a site, payments also reference families, memberships or POS orders. CRM sales rows carry a location but not always a tenant column; sites resolve the tenant. Coach and staff IDs require assignments. The retention history table has no kid FK for automatic embedding, so the isolated migration includes a service-only joined view. Site-less catalogs can be read as shared definitions; changes affecting a whole tenant and unpartitioned history are refused without broad authority. Reconciliation issues without a site are not returned as zero. Unsupported references fail closed. Live RLS, provider configuration, role-specific handler checks, readiness, DND and billing limits still apply; discovery does not assert a provider is enabled.

## Section E evidence

From project root: `npm --prefix portal run typecheck` PASS; `cd portal && node --test tests/{agent-delegation,assistant-mcp-parity,assistant-history}.test.cjs` **83 passed, 0 failed**. `git diff --check` PASS. Private PostgreSQL used a Unix socket, synthetic rows and a minimal schema. API, model, provider and dispatch doubles are not a live browser or a real payment. A and B are siblings, C belongs to another tenant. PASS applies only to the stated layer. Published column requires separate approvals in every row.

| Case | Isolated result and evidence | Published |
|---|---|---|
| HQ discovery including overview, settings, booking and refund | PASS — five-role exact registry test; narrowed HQ lost network tools | BLOCKED |
| HQ A, B, omitted and other tenant | PASS — explicit and automatic batches delivered A/B/C and correct tenant IDs to the report recorder | BLOCKED |
| Owner/admin discovery; admin executive exclusions | PASS — full tier name and schema comparison | BLOCKED |
| Omitted overview, members, schedule | PASS — actual Supabase query builders with fixture transport; asserted A predicates on each source before pagination, returned Plano and one active athlete | BLOCKED |
| Explicit sibling or foreign location; sibling kid, membership, booking, nested family | PASS — 403 location_scope_denied, non-transient; no dispatch. Missing target same response | BLOCKED |
| Staff inclusion/exclusion; forbidden delete, refund, CRM send | PASS — exact name list and both call sources, 403 forbidden, blocked audit | BLOCKED |
| Read-only token, direct booking and mutating controls | PASS — no writes listed, direct calls refused, connection_info reports effective scope | BLOCKED |
| Revocation from admin/HQ and next call | PASS — management authority, stop/resume and immediate token resolver 401 in fixtures. Actual sign-in → button → HTTP loop BLOCKED | BLOCKED |
| Assignment removal, downgrade, parent, disabled and inactive | PASS — SQL tests for staff to instructor, inactive coach, banned owner, parent, admin lacking an active site; next-call live removal in registry harness | BLOCKED |
| Last owner assignment and legacy unrestricted grant | PASS — grandfathered A+B → A → none across database restart and migration rerun → B only. Unknown new owner denied. Null grant follows live sites; explicit grant cannot recover an excluded site | BLOCKED |
| Header and OAuth | PASS — prefix and no raw token persisted in fixture, code exchange, refresh rotation, explicit and legacy null bounds. Real client consent round trip BLOCKED | BLOCKED |
| Activity fields, operation ownership and redaction | PASS — recorder verifies actor, source, prefix, live role and site, plus ledger and replay tests | BLOCKED |
| Four shell pages | PASS — shared component in jsdom with five role fixtures, single-site lock, 7/30/90, create/hide, team tab and audit filter. Signed-in rendering, layout redirects and clipboard in real browsers BLOCKED | BLOCKED |
| MCP vs model definitions | PASS — compare every name and input schema for all five roles; model-only final_answer excluded | BLOCKED |
| Owner/admin questions about A vs B | PASS — scoped report and member tools, location labels and refusal tested. Unscripted language model answers BLOCKED | BLOCKED |
| Staff asks to delete, refund and book now | PASS — scripted Ask refused first two, recorded blocked, dispatched one booking without confirmation. Separate private SQL test used simplified entitlement fixture and installed debit body, credits 3 → 2 with one debit after replay. Full provider/auth/booking integration BLOCKED | BLOCKED |
| HQ questions about two sites and network | PASS — routing and discovery; real network totals and unscripted model BLOCKED | BLOCKED |
| Jump member isolation and role-specific pages | PASS — family search and navigation fixtures across five roles; no Dallas hits from Plano, no staff/admin owner or HQ destinations, HQ site entries | BLOCKED |
| Header, immediate execution footer, context reset and Ask source | PASS — palette component/keyboard tests, source and scope fields, per-user history, assignment/role switch and stale-response checks. Signed-in visual inspection BLOCKED | BLOCKED |

## Release gates

1. Independently check that grandfathered owners are legitimate, confirm the target and latest installed function definitions again and obtain specific approval for the shared migration. Never add the manual file to automated promotion. Verify grants, owner modes and RPC availability before enabling new code.
2. Obtain separate approval for publication and a named synthetic test roster. Repeat every blocked check against the published routes, including real HTTP status codes, login/redirects, authorization changes without restarting the web server, consent, session reuse, restricted reports, links, coach actions and all four shells. Verify provider-dependent handlers only in an approved isolated environment; do not run real payments or send messages.
3. Record dated evidence for each result before sign-off. The registry tests do not certify every downstream provider/RLS combination or every installed business trigger.
