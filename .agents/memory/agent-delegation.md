---
name: Agent delegation (MCP) rules
description: Durable authorization and correctness rules for externally connected agents acting for staff
---

Delegated agents act with the person's CURRENT authority by re-running existing allow-listed handlers; no risk-based exclusions; critical actions need one bound confirmation (see assistant-mcp-policy.md), everything else runs at once. Owner-chosen limits are optional narrowing only.
**Why:** the user asked that agents can do everything the owner can; agent-reported approval is audit-only, never authority.
**How to apply:** expose new capabilities as wrappers over existing handlers, never as new direct DB/Stripe paths.

An HTTP 2xx from an existing handler is not proof the requested outcome happened (e.g. billing created but first payment unconfirmed). Map domain outcomes before recording success, and never retry non-replay-safe money actions automatically.
**Why:** a review caught activation reported as succeeded while the membership stayed inactive.

Downstream dedupe keys must come from the durable operation id, never from values regenerated per call (proposal builders create random request ids).
**Why:** a retry after a lost ledger write would otherwise double-book.

Owner payment limits must be checked at the billing boundary against the provider's actual amount, failing closed when unknown; the membership's base price is not the charge amount.

Safe testing: use the demo owner review account in the dev project, never accounts belonging to real people; avoid real charges and live family messages.

Server actions reached by agents must go through the fixed bridge allow-list; their outcomes come in several shapes, and form actions signal results by throwing a NEXT_REDIRECT whose digest carries `?error=`/`?ok=` (a bounce to /login or /logout means "role not allowed"). Never treat a caught redirect as a crash or as success without parsing it.
**Why:** plan/waiver/settings actions report validation failures only via redirect, so naive try/catch mislabels them.

Delegated sessions must be minted single-flight per grant, and a replaced session must stay valid for a short grace period before sign-out.
**Why:** parallel tool calls each generated a magic link for the same person; the newer link invalidated the older token, and immediate sign-out broke in-flight requests ("Could not start a delegated session", intermittent HTTP 500).
**How to apply:** never mint or revoke a delegated session per request; unexpected auth errors map to a 503 DelegationError.

Non-2xx responses from non-replay-safe handlers become `needs_reconciliation` unless the body carries an explicit "nothing was done" flag (`rateLimited: true` or `notPerformed: true`); only then are they `failed`. Never infer "nothing happened" from status code alone.
**Why:** billing-lock 503s and rate-limit 429s were shown as uncertain in the acceptance run, but a bare 5xx/429 can still follow a partial provider effect.
**How to apply:** when a handler refuses before any side effect with a 5xx, add `notPerformed: true` to its JSON.

Preserve tenant-wide access for verified existing unassigned owners only. A previously restricted owner remains blocked after the last assignment is removed until reassigned.
**Why:** the user explicitly distinguished a removed assignment from an owner who was never restricted.
**How to apply:** keep the distinction per user and tenant across restarts and migrations. Never infer broad access from an empty lookup or error.

Connection expiry: only an explicit empty value means "Never"; missing or malformed is expired. A backend failure must surface as a retryable 503 and release any single-use code or refresh token already claimed.
**Why:** agents discard a connection on 401/invalid_grant, and retrying a burned refresh token looks like theft and revokes the connection, which is fatal for one meant to last forever.
**How to apply:** never collapse a query error into "not found" on an authorization path, and never invite a retry after a change has already run.
