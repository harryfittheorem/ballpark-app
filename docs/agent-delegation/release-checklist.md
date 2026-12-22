# Release checklist and evidence

Readiness for staging is not authorization for production. None of the production steps below were performed.

## Before production

- [ ] Apply `supabase/migrations/20261206000000_agent_delegation.sql` to production. It is additive: new `agent_*` tables with RLS enabled, and access through the service role only.
- [ ] Confirm the production host (from forwarded host headers) is the intended public origin. Tokens are bound to `<origin>/api/mcp`, and agents must use that exact URL.
- [ ] Confirm the production Supabase Auth `uri_allow_list` includes the portal domain (the login `next` redirect for consent).
- [ ] Decide whether staff other than owners and admins may connect agents. Coaches can today, with their coach authority.
- [ ] Run the no-app UAT script in the README with a test location, test families and Stripe test mode.
- [ ] If Slack is wanted, build and review the Slack bot adapter (see client-compatibility.md).
- [ ] Publish.

## Evidence from this task (development project, 2026-12-04)

Scripted MCP client (not committed) against the running dev portal, as `demo.owner.review@ballpark.test`:

- Discovery metadata. The consent page redirects signed-out users to login. A cross-site consent POST is refused (403). A bad PKCE verifier is refused. `state` and `iss` are returned.
- Token issue. The tool list contains 65 tools. Reads checked: today, revenue, coach hours, Meta (live connected account) and CRM overview.
- CRM workflow save. A repeat with the same key returns `replayed: true`. Agent-reported approval is stored unverified. Publish and retire tested on two UAT workflows.
- Booking create for a demo player. The same key returns the same operation and booking with no duplicate. A crash after commit was simulated by resetting the ledger row to running with an expired lease. The result was `needs_reconciliation`; the retry then returned the same booking, with one live booking. Cancel succeeded.
- Emergency stop blocks writes. Resume works from the portal only. Retrying the same key after resume succeeds.
- Refresh rotation works. Reusing an old refresh token revokes the connection, after which the access token gets 401.
- A read-only grant is refused CRM writes. The $1 ceiling is enforced. Reads still work.
- Header token: created (cross-site creation refused), used and revoked, then 401.
- `npm --prefix portal run test:agent`: 14/14 pass. This includes payment-limit fail-closed, activation and payment-retry outcome mapping, and booking request-id reuse.
- `npm --prefix portal run typecheck`: pass. Production `next build`: pass. Agent and OAuth routes are compiled.
- `npm --prefix portal run test:navigation`: 45 pass, 2 fail. The same 2 fail without these changes (baseline).

Not exercised, by choice:
- Payment retry, membership pause/resume billing effects, emails and CRM texts. These involve real money or real recipients, and no approved sandbox recipient was available.
- Slack and xAI themselves.

Dev data left behind: two retired UAT workflows at Frisco Academy, plus revoked UAT connections. Two cancelled UAT bookings remain in the booking history.

### Team tokens, 2026-12-22

- `20270114000000_agent_team_tokens.sql` was applied to the shared project `exjcwvvglthnxerzpukw` with the owner's approval, by running that file only. It is not in the migration history; running it again is safe. The 49 existing connections were unchanged.
- **Do not send a team token for the published address until this version is published there.** The older version refuses them.
- `20270110000000_agent_never_expiring_connections.sql` is still not applied there, so **Never** fails for every token until it is.
- Preview checks with the `mcp.*@ballpark.test` accounts: Owner and Admin tokens listed the same tools as the real Plano accounts (154 and 117). Front desk listed 25 of 28, without the three coach tools. All argument-free reads and 24 further calls per role returned the same data, apart from timestamps and field order. Frisco and HQ tools were refused. Real accounts were refused team token creation.
- Booking, check-in and undo were run at database level as the issuer and as real front desk staff, in a rolled-back transaction, with the same results.
- Not exercised: charges, emails, texts and CRM writes. All test tokens were revoked.

## Known limitations

- **No Slack adapter.** Slack works only through a third-party agent runtime acting as an MCP client.
- **Not built for agents:**
  - Hosted enrollment payment invitations.
  - Refunds and discretionary charges: no owner service exists.
  - Card-present POS.
  - Bulk CRM enrollment (the agent loops instead).
  - Scheduled report delivery and CSV exports.
- **Existing services without MCP wrappers:** CRM contacts, calendars and lead booking, CRM connection health, promo codes, membership plans, subscription cancellation, waivers, Training Playbook and MRR (see the matrix).
- **Emailed revenue report:** not exposed, because its handler trusts client-supplied totals.
- **Role changes:** can take up to 5 minutes to apply to a connected agent. Revoke and stop are immediate.
- **CRM access:** the agent gets CRM access only for locations where the person has a CRM location assignment (`staff_locations`). This is the same as in the portal.
- **Non-replay-safe commands** (payment retry, pause/resume, emails) that end in `needs_reconciliation` require a read check and `operation_reconcile`. They are never retried automatically.
