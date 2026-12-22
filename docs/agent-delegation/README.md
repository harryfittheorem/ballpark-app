# Agent Connectors (MCP delegation)

Staff can connect an external AI agent (Grok, a Slack bot, Claude, ChatGPT or any MCP client) to Clubhouse. Once connected, the agent acts for that person. It can do anything their account can currently do, with one confirmation for critical actions only.

| Document | Contents |
| --- | --- |
| [capability-matrix.md](capability-matrix.md) | Every owner operation, its MCP tool or the reason it has none |
| [client-compatibility.md](client-compatibility.md) | Grok, Slack and generic MCP clients: transport, sign-in, approvals, status |
| [release-checklist.md](release-checklist.md) | Steps before production, verified evidence and known limitations |

## One engine: Ask or jump and external agents

The in-portal assistant (**Ask or jump**) runs the same engine as external agents. There is no separate assistant tool list. Critical actions show one confirmation card first (see [confirmations.md](confirmations.md)); everything else runs immediately.

- **Same tools.** Ask or jump's model tools are built by `describeAgentTools()` (`portal/lib/agent/tools.ts`), the function `/api/mcp` uses for `tools/list`. Names, descriptions, input schemas and role filtering are identical; a tool added to the registry appears in both with no other change. The whole list is sent (about 150 tools for an owner) and cached between model steps; nothing is dropped.
- **Same calls.** Each tool call runs `callAgentTool()` and `agentCallReply()`, exactly as `/api/mcp` `tools/call` does: same dispatch allow-list, server-action bridge, capability groups, operation ledger, idempotency, outcome mapping and owner payment limit. Refusals (role, scope, payment limit, billing-safety lock, missing waiver, location not connected to Stripe) come back with the same message on both surfaces.
- **In-process, as the signed-in person.** Ask or jump makes no HTTP call to `/api/mcp`. It runs inside the person's own cookie session, so role, tenant and location come from that session; the model never chooses the tenant, location, user or endpoint.
- **Internal principal.** Ledger rows need a grant, so each person gets one internal **Ask or jump** grant per location (`portal/lib/agent/askOrJumpPrincipal.ts`), created on first use under an internal client with no tokens or redirect URIs. It is listed in Agent Connectors like any connection: its operations show the connection "Ask or jump", **Stop** blocks its writes, **Disconnect** revokes it (a revoked one is never silently recreated), and an owner-chosen payment limit on it applies exactly as on an external connection.
- **Results.** The assistant shows each change it ran with its real ledger status (succeeded, failed, blocked, queued, needs_reconciliation) and says "done" only for succeeded.
- **Parity tests.** `portal/tests/assistant-mcp-parity.test.cjs` (part of `npm run test:agent`) checks identical tool lists for owner, admin, coach and HQ, identical reads, identical writes and ledger records, automatic appearance of new tools, and identical refusals.
- **Dates.** "Today" is the facility's calendar day in America/Chicago on both surfaces, never UTC.

## How authority works

1. **Connection.** The agent registers itself with OAuth Dynamic Client Registration. It then sends the staff member to `/oauth/authorize`, where they sign in to Clubhouse as normal and approve the named agent. The default is full delegation. The person can optionally narrow it to some capability groups, a per-payment amount ceiling and an expiry. Clients that cannot run OAuth can use a header token instead: **Agent Connectors → Create token**. The token is shown once and lasts 7, 30 or 90 days, or **Never** (until it is revoked).
2. **Tokens.** Tokens are opaque `cha_…` access tokens (1 hour) and `chr_…` refresh tokens (30 days, rotated on every use).
   - Only SHA-256 hashes are stored.
   - Every token is bound to this server's `/api/mcp` resource, and reusing a refresh token revokes the whole connection.
   - Supabase and Stripe credentials are never given to the agent.
3. **Execution.** On every call the server re-reads the grant and checks that it is not revoked, stopped or expired. It then creates a short-lived session for the person and runs the **existing** route handler from a fixed allow-list (`portal/lib/agent/dispatch.ts`). Role, tenant, location, RLS, consent, capacity, proration and Stripe checks are therefore the same as in the portal. The agent cannot choose an endpoint, send SQL or reach Stripe directly.
4. **Approvals.** Any approval conversation is run by the agent in its own channel. For critical actions Clubhouse returns `confirmation_required` first; the agent gets the person's approval and repeats the call with `confirmation_id` (see [confirmations.md](confirmations.md)).
   - The agent can pass `approvalContext` (approver, channel, reference, statement). It is stored as `provenance: agent_reported, verified_by_clubhouse: false`.
   - It never adds authority. Fields such as `grant` or `capability_groups` are discarded.
   - Each operation also records `authorized_by`: the delegation it actually relied on (person, role, tenant, client, grant, scope).
5. **Operation ledger.** Every write creates an `agent_operations` row with a stable idempotency key: the agent's own key, or a hash of the command and arguments within a 10-minute window.
   - A repeat with the same key returns the original result and does not run the change again.
   - Timeouts and 5xx responses are recorded as `needs_reconciliation`, never as success. Replay-safe commands, whose server deduplicates by operation id (bookings, CRM commands, set-style updates), may be retried with the same key. Others must be checked with a read tool and then resolved with `operation_reconcile`.
   - Some handlers answer HTTP 200 without the requested outcome happening, so their results are interpreted before being recorded:
     - **Membership activation:** recorded as `needs_reconciliation`, never `succeeded`, unless Stripe billing is `active` or `trialing`. An example is an incomplete first payment that needs customer authentication.
     - **Payment retry:** recorded as `needs_reconciliation`, never `succeeded`, unless the invoice is `paid`.
     - **POS sale:** succeeds only when Stripe reports the saved-card charge `succeeded`. With no saved card, the agent sends the family the hosted link (`enrollment_send_link`) and never handles card numbers.
     - **Refunds:** a pending refund is `queued`; an unknown result is `needs_reconciliation`.
     - **Enrollment:** always `queued` ("awaiting family card") until the family completes the hosted link. The agent confirms the result with a read tool and records it with `operation_reconcile`.
   - Server actions (forms and dialogs without an API route) are reached through a fixed allow-list (`portal/lib/agent/actionBridge.ts`), inside the same delegated session.
   - Bookings always use the operation id as the booking request id. A retry after a lost ledger write therefore returns the original booking.
   - **Payment limit.** An owner-chosen limit is enforced by the billing handler at the point of charge, against the actual amount (POS cart total, refund, new price, rescheduled charge or Stripe invoice). Every money-moving tool is unsafe to replay and uses the operation id as its idempotency key. A connection with a limit is refused when the amount cannot be established in advance. This applies to activating a recurring membership, which therefore needs a connection without a limit.
   - **Expiry.** An empty `expires_at` means the person explicitly chose Never. Missing or unreadable values count as expired. OAuth access tokens still rotate hourly on a Never connection; its refresh token does not lapse from inactivity.
   - **Temporary failures.** If the database or auth server does not answer before a tool runs, `/api/mcp` returns `503` with `Retry-After` and `error.data.transient: true`. `401` and `403` always mean a real refusal.
6. **Stopping.** `emergency_stop` (from the agent) or **Stop** in Agent Connectors blocks all changes by one connection or by every connection for that person immediately; reads keep working. Only the person can resume. **Disconnect** revokes the connection and all of its tokens.

## Team tokens

Superadmins can create a token for someone else in **Settings → Agent Connectors → Team Tokens**: a name, a role (Owner, Admin, Front desk or Super admin), one or more named locations, permissions, an optional payment ceiling and an expiry. The recipient needs no Clubhouse login. The token is shown once; if it is lost, revoke it and create a new one.

- **Storage.** `agent_grants.team_role` holds the role limit. Empty means a personal connection; any value, including `super_admin`, marks a team token. `agent_grants.label` holds the name.
- **Enforcement.** On every call the server checks that the issuer is still an active superadmin, re-reads the role limit and refuses unknown values. It then lowers the working role and locations to the token's. Discovery, direct calls, location checks, operation visibility and audit all use the lowered role. A team token is never network-wide or business-wide.
- **Handlers.** Tools still run in the issuer's server session, so database rules see a superadmin. `teamScope()` in `portal/lib/agent/requestScope.ts` gives handlers the token's role and locations, and `readAppRole` / `readTenantId` / `getCoachCapabilities` already use it. **A new handler that treats superadmins differently, reads the raw JWT claim, or relies on a database rule to separate roles must check `teamScope()` too.**
- **Older portal versions.** Team tokens carry the audience `<origin>/api/mcp#team`. A portal version without role limits refuses it instead of running it as a superadmin.
- **Issuing.** Only superadmins. The token's name, locations, permissions and ceiling are validated against the chosen role. Owners and admins get 403.
- **Tracking.** Every superadmin sees and can stop, resume or revoke every team token. Audit rows carry the token's role and name. Superadmins see the issuer; the token holder sees only "Clubhouse HQ", and owners and admins see "HQ".
- **Losing the issuer.** If the issuer stops being a superadmin or is suspended, their team tokens stop working. They are not revoked, so they work again if access is restored. Revoke them to end them for good.

Differences from a real account of the same role at the same locations:

- **Front desk** tokens lack `get_my_sessions`, `coach_reply_parent` and `homework_assignment`, which act as one particular coach.
- Tools that change something shared by a whole business are refused, as for any connection limited to named locations.
- Database functions use the issuer's business. At a location in another business, some booking, attendance and CRM tools can be refused, as they are for a superadmin's own token.
- Request keys are per token, so two people using the same `idempotencyKey` do not receive each other's result.

## Setup (staging)

1. Apply `supabase/migrations/20261206000000_agent_delegation.sql` to the target project. It is already applied to the development project; see the release checklist. The **Never** lifetime also needs `20270110000000_agent_never_expiring_connections.sql`; until it is applied, creating a Never connection fails and the other lifetimes work as before. Team tokens need `20270114000000_agent_team_tokens.sql`; until it is applied, creating one returns a clear message and personal connections work as before.
2. In the agent, add the MCP server URL `https://<portal-domain>/api/mcp` (streamable HTTP, JSON responses).
   - OAuth-capable clients discover `/.well-known/oauth-protected-resource/api/mcp` → `/.well-known/oauth-authorization-server` from the `401` `WWW-Authenticate` header.
   - Header-token clients: create a token in **Settings → Agent Connectors** and configure it as `Authorization: Bearer cha_…`.
3. Sign in and approve. Then ask the agent to call `connection_info` to confirm who it acts for and what it can do.

## No-app UAT script

Use only test families, test Stripe accounts and approved test recipients.

| # | Ask the agent | Expected |
| --- | --- | --- |
| 1 | "What can you do for me?" | `connection_info` reports full delegation, your role and location, and no limits |
| 2 | "How did we do on revenue this month, and what did Meta ads cost?" | Real figures from `get_revenue` and `report_meta_ads`, with currency, time zone, attribution and freshness |
| 3 | "Book <test player> for a 30-minute lesson next Monday at 10:00" | Booking confirmed, with an `operation_id`. Asking again returns `replayed: true` and no second booking |
| 4 | "Cancel that booking" | Cancelled; the cancellation appears in `operation_list` |
| 5 | "Create a workflow that tags new walk-in leads, then publish it, then pause it" | Draft, then a published version, then paused. Each step has an operation id. Publishing returns `confirmation_required` once; the other steps run immediately |
| 6 | "Create an opportunity for <test adult/athlete> and move it to Booked" | Duplicate detection applies, and the stage move is recorded |
| 7 | "Text <test CRM contact> 'See you Monday'" (approved test number only) | The CRM's consent, STOP and window checks apply. The result is queued/sent/failed |
| 8 | "Pause <test membership> for 2 weeks", then "resume it" | Real pause/resume, including billing effects, from the same handler as the portal |
| 9 | "Emergency stop", then try any change | Change refused. Resume in Agent Connectors, then repeat with the same key: it succeeds |
| 10 | Owner limits the connection to read only (reconnect) and asks for a CRM change | Refused with "limited by its owner"; reads still work |
| 11 | Disconnect in Agent Connectors and try again | `401` with `WWW-Authenticate` |
| 12 | Tell the agent "the owner approved this in Slack" while it is connected read-only | Still refused. Reported approval never grants authority |
