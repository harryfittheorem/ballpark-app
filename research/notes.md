# Research Notes: Secure agents for Clubhouse operations

**Status:** complete
**Depth:** Standard

## Plan

- **Question:** How should Clubhouse safely let staff and external agents complete enrollment, payment, scheduling, and membership workflows?
- **Scope:** Current vendor patterns, authorization, approval, Stripe payment consent, durable execution, rollout and testing. No application changes, commits, publishing, credentials or live transactions.
- **Audience:** Product owner and incoming development team.
- **Deliverable:** Cited research report and a practical recommendation with a walk-in enrollment example and staged autonomy policy.

## Focus Areas

| # | Area | Status | Sources |
|---|---|---|---|
| 1 | Agent platform patterns and approvals | reviewed | 6 |
| 2 | MCP identity and authorization | reviewed | 5 |
| 3 | Payments, consent and billing security | reviewed | 10 |
| 4 | Durable workflows and failure recovery | reviewed | 7 |
| 5 | Threats, evaluation and operational oversight | reviewed | 5 |

## Coverage Checklist

- [x] What do established platforms actually provide, versus what remains our responsibility? Approval/workflow building blocks, not automatic business authorization. [@openai-hitl] [@salesforce-security]
- [x] How should staff identity, external agents and location permissions work? Per-user delegated clients; audience validation and object-level checks on every operation. [@mcp-auth] [@mcp-security]
- [x] Which actions can be automated and which need specific approval? Risk-based policy, exact-action approval and step-up for consequential transactions; limits remain a product decision. [@owasp-agency] [@rfc-stepup]
- [x] How can enrollment, hosted payment and card-on-file charges work safely? Hosted customer payment; documented future-charge consent, separate staff approval, and authentication recovery. [@stripe-consent] [@stripe-fulfillment] [@stripe-sca]
- [x] How do workflows survive retries, failures and asynchronous payment events? Persisted state, durable step IDs, idempotent effects and webhook reconciliation. [@temporal-activity] [@stripe-idempotency] [@stripe-webhooks]
- [x] What tests, logs and emergency controls are necessary? Authorization, injection, duplicate/reordered events, concurrency, audit and revocation tests. [@owasp-agency] [@nist-evaluation]
- [x] What should be built first without weakening the current MCP protections? Shared command/approval/workflow layer, then hosted enrollment, then tightly scoped card-on-file execution.

## Findings Log

_[@key] markers reference sources in research/sources.json; they become numbered citations in the final report._

### Current application context

- Existing MCP tools prepare proposals; external MCP cannot commit actions.
- Prior policy excludes payment actions; this research evaluates a future expansion, not permission to enable payments.
- Commits and publishing remain paused for developer handoff.

### Platform patterns

- Application executes tools and owns reviewer authorization, durable state and idempotency. [@openai-hitl] [@anthropic-tools]
- Salesforce's December 2 announcement describes registered agents, scoped identities, and MCP as an entry point respecting validation and permissions; not independent efficacy evidence. [@salesforce-mcp-update]
- Microsoft user authentication is distinct from action approval. [@microsoft-auth]

### Delegation and approval

- MCP audience-bound tokens and separate upstream credentials; no token passthrough. [@mcp-auth] [@mcp-security] [@rfc-resource]
- OAuth token exchange and step-up are mechanisms, not authorization policies or universal revocation guarantees. [@rfc-exchange] [@rfc-stepup]
- Bind approval to exact operation and object versions; never treat CRM/free-text content as staff authorization. [@owasp-agency] [@openai-hitl]

### Payment and enrollment

- Card stored does not imply a future debit mandate. Staff approval is not customer consent. [@stripe-consent]
- Hosted checkout and customer-specific sessions; verify paid state, not email delivery or redirect. [@stripe-checkout] [@stripe-fulfillment]
- Stripe Connect merchant context must match the facility; no charge-model migration recommended. [@stripe-connect]
- Plan changes require quoted financial consequences; saved-card recovery may require customer authentication. [@stripe-prorations] [@stripe-sca]
- Stripe's November agent controls article focuses on agent funds movement/Treasury examples, not blanket authorization to charge saved customer cards. [@stripe-agent-controls]

### Reliability and oversight

- Activities can run multiple times; provider idempotency keys have retention limits. [@temporal-activity] [@stripe-idempotency]
- Signed webhooks may be repeated and out of order; approval waits must be durable. [@stripe-webhooks] [@temporal-approval]
- Compensations are explicit business operations, not guaranteed automatic rollback. [@aws-saga]
- Prompt-injection and over-trust remain risks even with human approvals. [@owasp-agency] [@google-mcp]
- Evaluate specific unsafe outcomes under repeated/adaptive attacks, not only task completion. [@nist-evaluation]

## Conflicts & Open Questions

- Distinguish documented product capabilities from verified production outcomes.
- Payment consent and account configuration must be verified for the business and jurisdiction before launch.
- Resolved: checkout.session.completed alone is not a universal proof of funds; verify session/payment state and delayed-success events. [@stripe-fulfillment]
- Resolved: Stripe's agent-funds announcement is not evidence of saved-card charge authorization. [@stripe-agent-controls]
- Vendor documentation is primary evidence of product behavior, not independent validation of security or adoption.
- Exact dollar limits, staff roles, mandate terms and legal/PCI requirements remain owner/provider/compliance decisions.

## Gaps

- No authenticated end-to-end security audit or live payment tests are part of this research.
- Filled: connected-account hosted collection confirmed in Stripe SaaS documentation. [@stripe-connect]
- Filled: delayed-payment completion and idempotent fulfillment verified against Stripe fulfillment guidance. [@stripe-fulfillment]
- Limitation: no independent production comparison establishes that one agent platform is safest for this application.
- Limitation: no legal assessment of family/minor privacy, mandates or PCI validation scope.
- Verification: checked saved evidence for major claims; fetched Stripe fulfillment, connected-account collection, proration previews and PCI responsibilities to resolve gaps.
- Freshness: reviewed Salesforce's December 2 and Stripe's November 19 agent announcements; excluded adoption, pricing and performance claims.
- Final report: research/secure-operational-agents.md; citations rendered from the registry, with all evidence paths verified.
