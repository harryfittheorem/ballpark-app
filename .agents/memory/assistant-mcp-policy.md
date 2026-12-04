---
name: Ask or jump MCP assistant policy
description: User-approved boundaries for the portal AI assistant (Ask or jump upgrade) and its MCP tool layer.
---
The user approved (2026-12-04) upgrading Ask or jump into an MCP-based assistant that knows all portal functionality and answers questions, while keeping existing search/jump behavior.

- **Data:** the AI may read real app data, scoped to the signed-in person's role and location ("Yes, role-scoped real data").
- **Actions:** allowed only after the person confirms each one ("Actions after confirmation"). The model may only propose; execution happens on an explicit human click.
- **Users:** owners, admins, coaches and HQ.
- **Learning:** improve from questions via owner/HQ-reviewed answers, never unsupervised self-modification of code, rules or permissions.

**Why:** the user chose these options when asked; the earlier client rule was that Ask or jump never acts on its own, so confirmation keeps that promise.

**How to apply:** every tool re-checks role/tenant on the server; never let a model choose emails, tenants or endpoints. Over external MCP, action tools return proposals only. The CRM's synthetic-only model restriction is a separate CRM policy and is not changed by this approval.

**Coverage expectation (user, 2026-12-04):** when the assistant replied "I can't create bookings" the user said "It should do all the things." Treat every staff action that has a portal endpoint as a candidate propose_ tool; the assistant must never refuse a supported action and should ask follow-up questions for missing details instead.

**Payment exclusion (user, 2026-12-04):** "exclude payment related - and do all." Never add assistant actions that charge, retry, refund, waive fees, change billing dates, enroll, or sell priced packs; link those pages instead.

**Task completion (user, 2026-12-04):** "task completion must be the goal of agent." Never stop at explaining a blocker the assistant can fix; offer the fix, ask for missing details in-place, and carry on to the original task.
