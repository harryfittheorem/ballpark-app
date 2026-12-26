---
name: Ask or jump MCP assistant policy
description: User-approved boundaries for the portal AI assistant (Ask or jump) and its MCP tool layer; one shared engine since 2026-12-16.
---
**Selective confirmation (owner, 2026-12-22, narrows the no-confirmation rule):** a short list of critical actions (money taken/returned/given up, membership cancel, whole-class cancel, bulk sends, going live, permanent deletes, live prices, Stripe disconnect, legal text) needs one tap in Ask or jump / mobile, or a second bound call from an external agent. Everything else still runs immediately; a single booking cancel asks only when it costs the family a credit or fee.

**Why:** Harry wants near-everything immediate but no silent charges, refunds or cancellations; the old blanket "nothing runs until you confirm" banner must not come back.

**How to apply:** the policy lives in the shared MCP write path only; a new write tool must be classified (test-enforced). A typed "yes" or a model call never confirms. The server cannot prove a human approved an external agent's second call; say so. Statements below that forbid per-action confirmations are superseded for this list only.

**Storage:** the confirmation table is installed by hand outside normal migrations (owner approved, 2026-12-22); a new environment needs it or critical actions are refused.

**Server key is not all-powerful:** some tables revoke even service_role (for example booking credit debits). In-memory stubs hide that, so run new lookups against the real database with limit 0 before calling them working.

**User-facing text:** every error/refusal uses the shared catalog; "what changed" comes from the ledger, an uncertain write is "unknown" (never failed, never "try again"), and raw handler/provider text never reaches the browser.

**Shared engine (owner decision, 2026-12-16):** every capability must work the same way through Ask or jump and through external MCP agents. Ask or jump uses the MCP registry, dispatch, ledger, scopes, idempotency, outcome mapping and owner payment limit in-process as the signed-in person, under an internal "Ask or jump" grant. There is no blanket propose-then-confirm layer and no payment exclusion in the portal any more; payments, enrolment and packs run like any other tool.

**Why:** the assistant was refusing things MCP could do (marketing spend, lead counts, selling a pack) because it had its own narrower engine.

**How to apply:** add capabilities only to the MCP registry, never to a separate assistant list; any confirmation, lock or limit must live in the MCP layer so both surfaces behave identically. The assistant says "done" only for ledger status succeeded. Everything below dated 2026-12-04 that says the portal proposes, confirms, or excludes payments is superseded.

The user approved (2026-12-04) upgrading Ask or jump into an MCP-based assistant that knows all portal functionality and answers questions, while keeping existing search/jump behavior.

**Revised implementation direction (user, 2026-12-04):** staff using an external agent will not log into Clubhouse; MCP work must not require extra app steps. "I don't want to limit the functionality due to the risk." Authenticate the owner and agent, delegate the owner's authority, and allow the agent to perform what that owner can perform; the agent manages any approval conversation in Slack or other channels without extra Clubhouse owner steps.

**Why:** the user repeatedly rejected both a portal-confirmation dependency and risk-based capability limits in the proposed MCP execution plan.

**How to apply:** support full owner-equivalent delegated execution, optional narrower grants, and agent-managed approval channels; do not impose new per-action confirmations, mandatory risk thresholds or a separate Clubhouse approval workflow. Server authorization relies on authenticated delegation rather than an unverified sentence claiming approval; retain ordinary business rules, customer consent and revocation without adding owner interactions. Development authorization never covered publishing, production migrations or live transactions.

**Required CRM coverage (user, 2026-12-04):** texting a customer, putting them into a workflow, creating a workflow, creating an opportunity, and updating their pipeline stage must be available to the agent.

**Why:** the user explicitly identified these as required MCP capabilities.

**How to apply:** include each in the execution plan using existing CRM services and their consent, suppression and location-grant rules; distinguish workflow definition from activation and downstream sending.

**Broader MCP scope (user, 2026-12-04):** the tool is intended to have a GoHighLevel-like setup including workflow creation, marketing reporting, other reporting and POS activities.

**Why:** the user requested a completeness review beyond the initial CRM, scheduling and membership examples.

**How to apply:** plan capability coverage across the existing owner's supported application functions, including reports and POS; distinguish missing MCP exposure from actual product/backend gaps and do not equate this direction with full GoHighLevel parity.

- **Data:** the AI may read real app data, scoped to the signed-in person's role and location.
- **Users:** owners, admins, coaches and HQ.
- **Learning:** improve from questions via owner/HQ-reviewed answers, never unsupervised self-modification of code, rules or permissions.

**How to apply:** every tool re-checks role/tenant on the server; never let a model choose emails, tenants or endpoints.

**Coverage expectation (user, 2026-12-04):** when the assistant replied "I can't create bookings" the user said "It should do all the things." The assistant must never refuse a supported action and should ask follow-up questions for missing details instead.

**Long-term product vision (user, 2026-12-04):** the owner wants an agent to complete enrollment, send payment-request emails, schedule/cancel sessions, update/pause memberships, and charge a saved card where authorized. The revised plan includes existing owner financial capabilities rather than excluding them for risk.

**Why:** the user described an outcome-driven operational agent, not only a question-answering assistant, and clarified that authentication and delegated owner authority should enable functionality without extra owner steps.

**How to apply:** include financial functionality in the future implementation scope under authenticated owner delegation, existing customer consent and recoverable operations. Distinguish this requested design from authorization to start implementation or perform actual production financial/provider changes.

**Task completion (user, 2026-12-04):** "task completion must be the goal of agent." Never stop at explaining a blocker the assistant can fix; offer the fix, ask for missing details in-place, and carry on to the original task.

**"Last month" = previous calendar month (owner, 2026-12-16):** e.g. Nov 1–30 when today is in December, never the last 30 days; the reply must state the exact window.

**Why:** the owner settled acceptance test A9's ambiguity this way.

**How to apply:** Ask or jump's prompt computes the dates; MCP schemas stay explicit from/to (external agents choose dates).
