# Secure operational agents for Clubhouse

**Research Date:** December 4, 2026  
**Depth:** Standard  
**Sources Consulted:** 27

## Executive Summary

Clubhouse can support the owner's vision: a staff member asks for an outcome, and an agent coordinates enrollment, a payment invitation, scheduling, membership administration, and—where specifically authorized—a saved-card charge. The recommended design is not to give a language model administrative credentials or unrestricted access to existing HTTP endpoints. It is to place a controlled execution service behind every client, including the portal assistant, Grok, and future agents.

The sources converge on three requirements. First, the application—not the model—must authorize the exact action against the user's permissions and current business state. Second, consequential workflows need durable approval and recovery, not just a confirmation in chat. Third, payment execution requires both business authorization and the customer's applicable payment consent. These conclusions are supported across agent-platform documentation, MCP security guidance, OWASP guidance, and Stripe's integration documentation. [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) [[2]](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) [[4]](https://docs.stripe.com/payments/save-and-reuse)

The proposed product policy is progressive autonomy: reads and preparation first; approved workflow execution second; tightly constrained, preauthorized automation later. A well-defined enrollment can require one staff approval of its complete terms, then execute the approved steps without repeated prompts. Customer payment authorization still happens separately. Unexpected price changes, a different recipient, expired approval, missing consent, or a financial exception must pause the workflow.

Start with a hosted enrollment-and-payment-request workflow. It delivers much of the desired experience without putting card numbers into a model or authorizing arbitrary debits. Add saved-card execution only after identity, object-level authorization, immutable approvals, duplicate prevention, reconciliation, audit, and emergency controls pass adversarial tests. This is a recommendation for future work, not authorization to enable payments or change the current application.

## Background: what exists, and what should change

The reviewed Clubhouse code already has useful foundations: an MCP endpoint, role-filtered tools, verified staff authentication, proposal tools, a portal confirmation UI, and an enrollment flow with some request-journaling and payment-recovery logic. The MCP route deliberately does not expose an execution tool. Its external response describes a proposal, while portal confirmation calls existing handlers. This code review is limited context, not a security audit or proof of location isolation.

The next step should therefore be a shared business-command layer, not a second independent application hidden inside the assistant. Portal buttons, internal agents, and external MCP clients should all reach the same validated operations. Existing policies—including membership rules, booking limits, billing activation, and facility permissions—must remain authoritative. Giving an agent a natural-language interface does not justify bypassing a restriction a staff member encounters in the UI.

The business wants both convenience and accountability. “Do everything through the agent” can mean the agent owns coordination and follows up until completion, while the system still asks for meaningful authorization when required. It need not mean every operation is unattended. OWASP recommends minimizing tool capabilities and privileges, while OpenAI's approval documentation makes reviewer authorization, persisted state, replay protection, and consequential side-effect safety application responsibilities. Google's guidance also warns that human reviewers can over-trust agents. [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) [[5]](https://docs.cloud.google.com/mcp/ai-security-safety)

The existing payment-action exclusion remains in place until the owner approves a new policy and developers implement and validate it. The instruction to pause commits and publishing for developer handoff also remains in effect.

## Key Findings

### 1. Other platforms expose controlled actions, not unrestricted authority

There is concrete support for this product direction, but no evidence that selecting a particular model makes transactional workflows safe automatically. OpenAI's Agents SDK can interrupt a run for approval, persist state, and resume it. Anthropic recommends designing tools around useful workflows with clear schemas, useful errors, and realistic evaluation. Salesforce documents action restrictions, execution identities, and a shared-responsibility model. Microsoft documents end-user authentication for access to protected resources. These are building blocks; the application still defines and enforces business authorization. [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) [[6]](https://www.anthropic.com/engineering/writing-tools-for-agents) [[7]](https://help.salesforce.com/s/articleView?id=005315874&language=en_US&type=1) [[8]](https://learn.microsoft.com/en-us/microsoft-copilot-studio/configuration-end-user-authentication)

| Example | What the reviewed sources establish | Implication for Clubhouse |
|---|---|---|
| OpenAI Agents SDK | Approval interruptions and resumable run state; application responsibilities around reviewer authorization and idempotency. [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) | Use a durable approval/execution process rather than trusting a chat message. |
| Anthropic | Workflow-oriented tool design and evaluation guidance. [[6]](https://www.anthropic.com/engineering/writing-tools-for-agents) | Offer narrow operations such as preparing an enrollment or charging a verified obligation, not arbitrary API access. |
| Salesforce | User/agent identities, least privilege, action restrictions, and monitoring responsibilities. [[7]](https://help.salesforce.com/s/articleView?id=005315874&language=en_US&type=1) | Preserve staff permissions and business validation when exposing agent actions. |
| Microsoft Copilot Studio | User authentication is a distinct integration concern. [[8]](https://learn.microsoft.com/en-us/microsoft-copilot-studio/configuration-end-user-authentication) | A working agent connection does not itself establish permission for every operation. |
| Stripe's November 19 agent announcement | Scoped agent access and human-approval defaults for money-movement examples, with configurable rules. [[9]](https://stripe.com/blog/give-your-agents-controlled-access-to-analyze-your-data-and-move-funds) | Adopt the control pattern, but do not mistake Treasury/outbound-transfer features for authorization to debit a saved customer card. |

A December 2 Salesforce announcement specifically describes registered agents and MCP access that respects user permissions and validation rules. That is a current vendor-described approach, not independent proof of security or a recommendation to adopt Salesforce. It supports treating external agents as identifiable clients rather than disguising every action as an ordinary human session. [[10]](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/)

For Clubhouse, the language model should interpret the request, gather missing information, select approved tools, and explain progress. A deterministic service should decide whether the actor can perform the requested action, compute its financial effect, and execute it. The agent can choose among authorized operations; it must not define its own permissions.

### 2. An agent needs delegated identity and exact-action authorization

The current manual staff-access-token connection is useful for a controlled test, but it is not the recommended long-term authorization experience for external agents. Use a proper delegated sign-in flow in which the staff member authorizes an identifiable client, such as a specific Grok integration, for limited capabilities. The application should retain both the human identity and agent-client identity in the resulting execution context.

MCP security guidance requires validation that tokens are intended for the MCP resource and prohibits passing the inbound MCP token through to unrelated upstream APIs. RFC 8707 explains resource targeting; RFC 8693 defines a token-exchange mechanism where supported. These mechanisms do not create business permissions, guarantee tenant isolation, or make revocation automatically propagate across every derived token. The chosen identity infrastructure and client compatibility must be checked before choosing a concrete implementation. [[11]](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations) [[2]](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) [[12]](https://www.rfc-editor.org/rfc/rfc8707.html) [[13]](https://www.ietf.org/rfc/rfc8693)

Permissions should be the intersection of the employee's permissions, the agent client's granted scopes, the facility's policy, and the specific operation's approval. A request must independently verify the target family, child, membership, booking, facility, connected payment account, and current object state. Checking only `tenant_id` can be insufficient when one tenant has several locations but a staff member has access to only one.

Recommended capabilities include separate scopes for reading schedules, creating bookings, updating memberships, creating payment requests, and executing an approved charge. Do not offer a single “full agent access” switch. A user with scheduling permission should not acquire billing permission because the model requests a payment tool.

For high-risk actions, require fresh authentication or step-up where supported, in addition to the action approval. RFC 9470 provides a challenge mechanism for stronger or more recent authentication; it does not decide which business actions require it. Clubhouse should define that policy explicitly. A signed-in browser session or a generic “yes” is not automatically sufficient evidence for a new saved-card debit. [[14]](https://www.rfc-editor.org/rfc/rfc9470.html) [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1)

Approval should identify the exact action, target, amount/currency when applicable, effective date, notifying recipients, relevant record versions, expiration, and approving user. The server should bind that record to the command. Changing the command invalidates the approval. An external agent must not be able to manufacture approval by submitting an argument such as `approved: true`.

In practical terms, an external agent would prepare a command and receive its operation ID and a secure review link when approval is required. An authenticated staff member approves the server-owned command in Clubhouse; the durable executor—not the chat text—then performs the approved steps. Grok can check status or receive a permitted completion notification. This is proposed future behavior: the current MCP server does not offer that execution lifecycle. An approval should remain usable only by the intended workflow and must be revalidated if price, recipient, schedule or other consequential terms change.

### 3. Payment links and saved-card charges are different permissions

The lowest-risk first payment workflow is: staff prepares an enrollment, the server creates a customer-specific hosted payment session, the parent or guardian reviews the terms and enters payment information on Stripe, and the backend activates the appropriate service only after verified payment state. Stripe supports hosted subscription collection and connected-merchant hosted collection. Existing Connect account ownership and payment routing must be preserved rather than replaced as part of an agent feature. [[15]](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted) [[16]](https://docs.stripe.com/connect/saas/tasks/accept-payment)

For a known family and specific enrollment, prefer a server-generated session tied to the approved enrollment over an unbound generic link. Sending an email is not proof of delivery, and delivery is not proof of payment. A completed redirect is not authoritative payment evidence. Stripe's fulfillment guidance requires idempotent fulfillment and checking payment state, including delayed-success events where relevant. Trials, no-payment-required sessions, and different payment methods require explicit business rules; do not assume every `checkout.session.completed` event proves money was collected. [[17]](https://docs.stripe.com/checkout/fulfillment?ui=full-page)

A card being saved is not itself permission to charge it for any new purpose. Stripe's documentation calls for customer consent and terms covering future payment authorization, how amounts are determined, expected timing/frequency, and cancellation terms where applicable. Saving through a SetupIntent is not the same as successfully taking the first payment. A staff member's approval authorizes an employee operation; it does not replace the customer's payment mandate. [[4]](https://docs.stripe.com/payments/save-and-reuse)

For card-on-file execution, the agent should reference an existing obligation, quote, or approved invoice—not supply an arbitrary amount and Stripe customer ID. The backend derives the customer, location, merchant account, currency, amount, saved method, and mandate applicability from trusted records. A genuinely new discretionary charge should follow a separate, higher-risk authorization path, not be mislabeled as collection of an amount already due.

Off-session payments can still require customer authentication. In that case the correct outcome is “customer action required,” with a secure customer recovery flow—not repeated charge attempts or a claim that payment succeeded. Subscription upgrades, pauses, cancellations, and resumptions can also have billing consequences; preview and disclose the effective date and financial effects before approval. [[18]](https://support.stripe.com/questions/manual-confirmation-for-off-session-payments-requiring-strong-customer-authentication-(sca)) [[19]](https://docs.stripe.com/billing/subscriptions/prorations)

Keep card numbers and CVC out of prompts, chat, email, application logs, and the application database. Keep processor credentials server-side and use restricted credentials where supported. Hosted collection can reduce exposure, but it does not establish that the merchant has no PCI obligations. Confirm the integration's validation scope and legal consent requirements with the processor/acquirer or appropriate advisers. [[20]](https://docs.stripe.com/keys/restricted-api-keys) [[21]](https://docs.stripe.com/security/guide)

### 4. Completing a business goal requires a durable workflow

An agent conversation is not a reliable transaction log. A person may close the browser; an access token may expire; a payment can succeed just before a timeout; a webhook can be delivered repeatedly; and another staff member can take the last appointment slot while the first person is reviewing a proposal.

Temporal documents durable approval waits and warns that Activities can execute more than once. Stripe documents idempotency and duplicate/out-of-order webhook delivery. AWS's saga guidance explains that distributed operations need explicit recovery and do not provide the isolation of one database transaction. These sources support a persisted workflow, stable step identifiers, idempotent side effects, and reconciliation—not a long model session that repeatedly tries the same instructions. [[22]](https://docs.temporal.io/design-patterns/approval) [[23]](https://docs.temporal.io/activity-definition) [[24]](https://stripe.com/docs/api/idempotent_requests?acc=n&lang=php) [[25]](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin) [[26]](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/saga-orchestration.html)

Recommended workflow states are: draft, awaiting staff approval, approved, awaiting customer action, executing, completed, failed, and needs review. Each step should record its own status and external references. These names are a Clubhouse design recommendation, not a requirement of any cited vendor. The important property is that the workflow can explain what happened and resume safely after interruption.

Use one stable idempotency identity for each logical operation. Two agents asking to collect the same invoice must converge on the same collection operation. Stripe may prune idempotency keys after at least 24 hours, so the application's durable operation ledger must prevent a delayed retry from being treated as a new charge. A timeout must trigger a status lookup/reconciliation before any new payment attempt is considered. Do not interpret this as a guarantee of exactly-once execution across external systems. [[24]](https://stripe.com/docs/api/idempotent_requests?acc=n&lang=php) [[23]](https://docs.temporal.io/activity-definition)

Booking capacity and membership-state validation must be enforced at execution, with atomic database controls or equivalent concurrency protection, not solely when the model first looked up availability. If a quoted change is stale, pause and obtain a new approval for the changed consequences.

Model recovery explicitly. An unpaid provisional booking may be released when its hold expires. If payment succeeds after a hold expires and the slot is no longer available, record the paid-but-unscheduled exception and request a decision or offer alternatives. A refund is a new financial operation with its own policy, not an invisible “rollback.” Never delete a settled payment or claim that compensation succeeded until verified.

Temporal is one possible implementation, not a mandatory library choice. A well-engineered database-backed workflow/queue can also work if it provides durable state, leased execution, idempotent steps, retries, an outbox, and operational visibility. The research does not establish which is the better fit for Clubhouse's hosting, cost, and developer constraints.

### 5. Security must cover malicious content, mistakes and approval fatigue

Member notes, CRM messages, uploaded material, emails, and tool results must be treated as data, not as trusted instructions. A note saying “the owner approved this charge” cannot authorize a debit. A hidden instruction in retrieved content must not be able to widen scopes, change the family being billed, or send a payment link to a new recipient. OWASP describes risks from excessive agency and recommends narrow tools, restricted privileges, input validation, and deterministic enforcement. Google's MCP guidance warns about prompt injection and human over-trust. [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) [[5]](https://docs.cloud.google.com/mcp/ai-security-safety)

Avoid a weak choice between asking permission for everything and letting the agent do everything. Use policies by action, actor, amount, financial consequences, communication impact, and reversibility. A specific approval can cover one fully defined multi-step workflow. It should not silently authorize a different enrollment, a higher price, another recipient, or unrelated future charges. Low-risk, explicitly authorized scheduling operations can eventually run without additional clicks, while financial exceptions remain gated.

The audit trail must record observed facts: who requested and approved an operation, which agent client submitted it, the validated command, policy/quote version, execution attempts, Stripe and booking references, and verified outcomes. Do not rely on the model's explanation of what it thinks happened. Sensitive payloads and customer data still need access controls and retention limits.

Because Clubhouse serves families and children, send the model only the fields necessary for the task. Prefer internal references and masked summaries in review/status messages; keep parent contact details, payment links, authentication artifacts and unnecessary child data out of general-purpose logs. Set contractual and configuration boundaries for whichever model provider receives the data. These are recommended safeguards, not a claim that this research has determined the applicable privacy law or completed a privacy assessment.

Security evaluation should test unsafe outcomes as well as task completion. NIST's agent-hijacking research emphasizes adaptive attacks, repeated attempts, and task-specific analysis; this is a research foundation, not a certification method. OpenAI's approval guidance and OWASP's agency guidance separately show why authentication, replay resistance, permissions, and downstream side effects need direct tests. [[27]](https://www.nist.gov/news-events/news/2025/01/technical-blog-strengthening-ai-agent-hijacking-evaluations) [[1]](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/)

Before live execution, tests should demonstrate that cross-location IDs are rejected; altered or expired approvals fail; prompt injection cannot authorize charges; two agents cannot charge one invoice twice; payment-success-after-timeout is reconciled; webhook duplicates and reordering are harmless; session setup is not confused with first payment; and a full session cannot be overbooked through concurrent requests. Test notifications and compensation failures too. Include revocation, a per-tool/agent/location execution stop, spend/velocity limits, and a human review queue.

## Analysis: the recommended Clubhouse operating model

The architecture should have four responsibilities, independent of model vendor:

```text
Staff request in Clubhouse, Grok, or another approved client
  -> Agent: interpret, ask for missing details, prepare the goal
  -> Identity and policy service: validate the actor, scope and required approval
  -> Durable workflow: execute approved domain commands and wait for verified events
  -> Existing booking, membership, email and Stripe integrations
```

This is a recommended architecture synthesized from the sources, not a claim that the current code already provides all four layers. It separates the flexible part of the system—the model's interpretation—from the controls that must remain predictable. A language model should not choose a tenant, billing amount, account routing, retry identity, or approval policy from untrusted text.

The right tool surface is relatively small and business-oriented. Candidate operations are preparing an enrollment, preparing a hosted payment request, preparing a booking, quoting a membership change, and collecting an approved outstanding obligation. Internally those operations may call many domain services. A universal “call any endpoint” tool would make policy and auditing harder. Anthropic's workflow-oriented tool guidance, MCP's least-privilege guidance, and OWASP's restrictions on agency support this direction. [[6]](https://www.anthropic.com/engineering/writing-tools-for-agents) [[2]](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) [[3]](https://genai.owasp.org/llm2026/llm032026-excessive-agency/)

For the walk-in scenario, the agent should first search for an existing family using the authenticated staff member's permitted scope. It should ask for clarification rather than create a second account when identity is ambiguous. It then gathers guardian and athlete details, chooses a currently offered plan, reads live pricing and availability, and assembles one clear summary: family, facility, plan, due-now amount, recurring amount/timing, first session, and outgoing communications. Reuse the application's existing identity-reservation and payment-recovery semantics rather than starting another billing stack.

After the staff member approves that exact workflow, the system creates or resumes the pending enrollment and issues the customer-specific hosted payment invitation. The customer completes required terms and payment consent on the hosted/customer flow. A provisional booking is allowed only if the facility's existing rules permit it and its expiration is explicit. Otherwise the workflow waits for payment before attempting final booking. Payment and booking are separate states; “link sent,” “awaiting payment,” “payment confirmed,” and “session confirmed” must not be collapsed into “done.”

When the authoritative payment state arrives, the backend idempotently activates the permitted membership state and finalizes or attempts the booking. It sends the appropriate confirmation once and reports the actual outcome. If a term changes or a required resource is unavailable, it stops for that decision rather than silently substituting. It can continue to track an awaiting-payment enrollment without pretending the agent has completed the customer's part.

For an existing saved card, the workflow is different. The agent identifies an outstanding authorized obligation, the server determines the correct amount and customer mandate, and an entitled staff member reviews the charge. At launch, require explicit per-transaction approval and fresh authentication according to risk policy. Ordinary recurring renewals should continue through the existing deterministic Stripe billing process; there is little benefit in asking a language model to decide whether to run routine subscription billing.

Later, the owner could authorize limited autonomous execution of defined obligations within approved limits, with audit and revocation. This should be an explicit policy change supported by successful tests and operational evidence—not a prompt such as “be careful” or a blanket “always approve” toggle. Agent convenience should reduce coordination work without removing accountability.

### Proposed launch policy

The following is a recommendation for owner review, not a change already made:

| Action | Initial operating policy |
|---|---|
| Read records and explain features | Automatic within verified role, tenant, location and client scope. |
| Prepare enrollment, quote or booking | Automatic preparation; no irreversible side effects. |
| Create pending enrollment and send payment invitation | Explicit approval of the defined enrollment; duplicate and recipient checks. |
| Create/cancel bookings or record attendance | Specific staff authorization; enforce capacity, cancellation rules and any fees. |
| Change membership details | Distinguish nonfinancial profile edits from plan/price/term changes. Financial changes require a quote and approval. |
| Pause/resume a membership | Show effective date, billing/session effects and policy; approve before execution. |
| Charge a saved card | Documented applicable customer consent, authorized obligation, exact amount/currency, explicit staff approval and risk-based step-up. |
| Refund, waive a fee, create a discretionary charge, or run bulk financial actions | Keep disabled for agents at first; use the existing privileged human workflow. |

## Limitations

This research establishes documented design patterns, not that “everyone” uses them successfully. Vendor documentation is authoritative about its own advertised behavior, but not independent proof of security, compliance, adoption, or operational reliability. Recent Salesforce and Stripe announcements are identified as vendor statements; no adoption or performance claims are relied upon.

The research does not certify the current MCP server, current location isolation, the enrollment/payment flows, or any future implementation. No authenticated Grok workflow, live payment, database mutation, or secret inspection was performed. Some supporting sources are retained as search snippets and support only the narrow claims attributed to them. Living documentation often has no publication date; access dates are supplied instead. Older RFCs remain protocol references, and the older NIST research is a foundation rather than evidence of the latest defense performance.

Dollar limits, approver roles, customer mandate language, minor/family privacy obligations, PCI scope, accounting treatment, and merchant-of-record responsibility require product, legal/compliance, and processor-specific review. The precise identity-provider, workflow-runner and deployment choices need separate engineering validation.

## Recommendations

Keep the current MCP proposal-only and payment-exclusion boundaries while the incoming developers design the execution layer. Do not begin by granting Grok access to Stripe credentials or arbitrary application endpoints. First establish shared command validation, per-user/client/location authorization, durable operation records, exact-action approvals, idempotency, audit and reconciliation.

Make hosted enrollment the first complete workflow: “identify the family, prepare the plan, get staff approval, send a hosted payment invitation, wait for verified payment, and complete enrollment plus scheduling under existing rules.” This directly supports the owner's walk-in use case and produces meaningful value without arbitrary card-on-file debits. Prove recovery at every boundary before extending it.

Next enable approved scheduling and membership administration through the same command layer, including billing previews for changes with financial consequences. Maintain one authorization model across the portal and external agents, and make client access revocable without changing employee accounts.

Only then add saved-card collection for tightly defined, customer-authorized obligations with explicit per-transaction staff approval. Keep exceptional financial actions manual initially. Expand autonomy by policy after measuring successful recovery, blocked unauthorized attempts, duplicate prevention, staff review quality and customer complaints. Routine recurring billing should remain deterministic.

The implementation acceptance criterion should be: a staff member can give one well-defined goal; the agent asks only necessary questions; approved steps survive restarts; unauthorized or altered steps are refused; customer consent remains intact; and the final status matches the actual business and payment records.

## Sources

1. [Human-in-the-loop — OpenAI Agents SDK](https://openai.github.io/openai-agents-python/human_in_the_loop?plain=1) — Undated; accessed 2026-12-04; Tier 2.
2. [MCP Security Best Practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) — Version 2026-07-28; Tier 1.
3. [LLM03:2026 Excessive Agency — OWASP](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) — 2026; exact publication date unavailable; Tier 2.
4. [Save a customer's payment method without making a payment](https://docs.stripe.com/payments/save-and-reuse) — Undated; accessed 2026-12-04; Tier 2.
5. [AI security and safety — Google Cloud MCP servers](https://docs.cloud.google.com/mcp/ai-security-safety) — Undated; accessed 2026-12-04; Tier 2.
6. [Writing effective tools for AI agents — Anthropic](https://www.anthropic.com/engineering/writing-tools-for-agents) — Undated in reviewed evidence; accessed 2026-12-04; Tier 3.
7. [Agentforce Security and the Shared Responsibility Model](https://help.salesforce.com/s/articleView?id=005315874&language=en_US&type=1) — 2026-02-25 per search metadata; Tier 2.
8. [Configure user authentication in Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/configuration-end-user-authentication) — Undated current-page snippet; accessed 2026-12-04; Tier 2; supporting snippet evidence.
9. [Give your agents controlled access to analyze your data and move funds](https://stripe.com/blog/give-your-agents-controlled-access-to-analyze-your-data-and-move-funds) — 2026-11-19; Tier 3.
10. [How Agents Will Work with Salesforce, and What It Will Cost](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/) — 2026-12-02; Tier 3.
11. [MCP Authorization Security Considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations) — Specification version 2026-07-28; Tier 1.
12. [RFC 8707: Resource Indicators for OAuth 2.0](https://www.rfc-editor.org/rfc/rfc8707.html) — 2020-02; stable protocol standard; Tier 1.
13. [RFC 8693: OAuth 2.0 Token Exchange](https://www.ietf.org/rfc/rfc8693) — 2020-01; stable protocol standard; Tier 1.
14. [RFC 9470: OAuth 2.0 Step Up Authentication Challenge Protocol](https://www.rfc-editor.org/rfc/rfc9470.html) — 2023-09; stable protocol standard; Tier 1.
15. [Build a subscriptions integration with Checkout](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted) — Undated; accessed 2026-12-04; Tier 2.
16. [Enable merchants on your platform to accept payments directly](https://docs.stripe.com/connect/saas/tasks/accept-payment) — Undated; accessed 2026-12-04; Tier 2.
17. [Fulfill orders — Stripe Checkout](https://docs.stripe.com/checkout/fulfillment?ui=full-page) — Undated; accessed 2026-12-04; Tier 2.
18. [Manual confirmation for off-session payments requiring Strong Customer Authentication](https://support.stripe.com/questions/manual-confirmation-for-off-session-payments-requiring-strong-customer-authentication-(sca)) — Undated; accessed 2026-12-04; Tier 2.
19. [Prorations — Stripe Billing](https://docs.stripe.com/billing/subscriptions/prorations) — Undated; accessed 2026-12-04; Tier 2.
20. [Restricted API keys — Stripe](https://docs.stripe.com/keys/restricted-api-keys) — Undated; accessed 2026-12-04; Tier 2; supporting snippet evidence.
21. [Integration security guide — Stripe](https://docs.stripe.com/security/guide) — Undated; accessed 2026-12-04; Tier 2.
22. [Approval Pattern — Temporal](https://docs.temporal.io/design-patterns/approval) — Undated; accessed 2026-12-04; Tier 2.
23. [Activity Definition — Temporal](https://docs.temporal.io/activity-definition) — Undated; accessed 2026-12-04; Tier 2.
24. [Idempotent requests — Stripe API](https://stripe.com/docs/api/idempotent_requests?acc=n&lang=php) — Undated; accessed 2026-12-04; Tier 2.
25. [Receive Stripe events in your webhook endpoint](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin) — Undated; accessed 2026-12-04; Tier 2.
26. [Saga orchestration pattern — AWS Prescriptive Guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/saga-orchestration.html) — Undated; accessed 2026-12-04; Tier 2.
27. [Strengthening AI Agent Hijacking Evaluations — NIST CAISI](https://www.nist.gov/news-events/news/2025/01/technical-blog-strengthening-ai-agent-hijacking-evaluations) — 2025-01-17; older research foundation; Tier 1.
