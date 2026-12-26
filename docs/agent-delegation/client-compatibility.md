# Client compatibility (Grok, Slack, generic MCP)

The "Verified" column records what this task actually exercised. Nothing below was tested against a live xAI or Slack account, because this workspace has no credentials for either.

| Client | Transport | Sign-in / authorization | Approval conversation | Status delivery | Verified |
| --- | --- | --- | --- | --- | --- |
| Generic MCP client (Claude, ChatGPT connectors, MCP Inspector) | Streamable HTTP, JSON-RPC POST to `/api/mcp`, protocol `2025-06-18` / `2025-03-26` / `2024-11-05` | OAuth 2.1: discovery through `WWW-Authenticate` → protected-resource metadata → authorization-server metadata, dynamic registration, PKCE S256, `resource` audience check, refresh rotation | Client-side, if any | `operation_status` / `operation_list` polling; results returned inline | Yes: a scripted client performed discovery, registration, consent, PKCE, tokens, refresh, revoke and tool calls against dev |
| Grok through the xAI API (remote MCP tool) | Same endpoint; xAI calls the server URL | Fixed `Authorization` header → **Agent Connectors → Create token** (shown once, 7, 30 or 90 days or never expiring, revocable) | Grok's own conversation; may pass `approvalContext` | Inline results, then `operation_status` | Header-token path verified with a scripted client. xAI itself not verified |
| Grok consumer app connectors | Unknown | OAuth if supported, otherwise not usable | n/a | n/a | Not verified; check xAI's current connector support before UAT |
| Slack | Slack is a channel, not an MCP transport. A Slack bot (agent runtime) is the MCP client | The bot connects as a named agent through OAuth or a header token, once per staff member. Slack workspace membership alone grants nothing | Runs in Slack threads. The bot may report the approver, channel and thread link in `approvalContext`; this is stored as agent-reported and unverified | Bot posts operation status; use ephemeral or private replies for family data | No Slack adapter is built or tested (no Slack app credentials). See limitations |

## Identity

- **Human identity.** The Supabase user who approved the connection. It is re-checked on every call, using their role, tenant and locations at that moment. A session is reused for up to 5 minutes, so a role change applies within 5 minutes. Revoke and stop apply immediately.
- **Client identity.** The registered client name and the grant label. Both are shown in `connection_info`, in Agent Connectors, and in every operation's `authorized_by`.
- **Agent-reported approval.** Free-form context recorded for audit, labelled `agent_reported` and `verified_by_clubhouse: false`. It never substitutes for the delegation.

## Slack adapter requirements (when built)

- Verify Slack request signatures and timestamps (replay window). Map each Slack user to a Clubhouse connection explicitly; never match by display name or channel membership.
- One Clubhouse delegation per staff member. The bot must not share one owner's token across users.
- Show family data only in DMs or ephemeral messages.
