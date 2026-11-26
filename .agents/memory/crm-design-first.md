---
name: CRM design-first scope
description: Creator's design-first requirement and requested native CRM capabilities.
---

The creator required design approval before implementation, then explicitly approved **all seven phases** of the CRM overnight implementation and rollout brief: staff pilot access, unified intake, full pipeline, configurable workflows/tags, native assistant, franchise reporting/templates, and email/cutover preparation.

**Why:** The creator selected “Implement all seven phases.” The earlier four-view inquiry-only handoff is no longer the implementation boundary.

**How to apply:** Extend the existing portal in isolated synthetic staging, not another sandbox. Keep live outreach, real account/grant changes, shared-database migrations, provider activation, publishing and GHL route switches separately gated. Use explicit CRM capabilities and location grants rather than owner escalation. Missing provider access must not block independent staging implementation or be presented as provider verification.

Default the inquiry to one parent and one athlete; ask for an athlete choice only when genuinely needed. Shared phone numbers or uncertain guardians require explicit staff resolution, not guessed canonical linkage.

**Why:** The implementation handoff explicitly requested the simple default without weakening identity safety.

**How to apply:** Keep a single-child inquiry direct; expose explicit athlete selection when siblings or ambiguous identity make it necessary.

Location administrators must connect Twilio and operate the CRM through the application UI, without backend configuration. Deliver all seven phases as a tested working product before the creator performs final UAT.

**Why:** The creator explicitly rejected backend-driven connection setup and requested being the final UAT tester rather than completing engineering setup.

**How to apply:** Treat self-service connection, human-readable operator selection, readiness diagnostics and engineering-owned platform provisioning as delivery requirements. Keep real provider evidence separate from synthetic tests and disclose any unresolved authorization decisions before claiming UAT readiness.
