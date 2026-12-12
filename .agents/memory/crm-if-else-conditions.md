---
name: CRM If/Else condition architecture
description: Extensible GoHighLevel-style If/Else condition builder starting with Tags, with more CRM metrics planned
---

Workflow **Condition** (`branch`) steps follow GoHighLevel's **Branches + Segments + None branch** model (`branches[]` + `none_label`/`none_target`).

- **Phase 1 (built first):** `Tags` metric with two operators:
  - `Includes` — True if **all** selected tags are on the contact; otherwise False (routes to next branch or None).
  - `Does not include` — True if **any** selected tag is not on the contact; if all selected tags are present, False (routes to next branch or None).
- **Future builds:** Most other CRM conditions we build (pipeline/stage, opportunity status, appointment status, contact fields, custom fields, etc.) will also be added as metrics inside this same extensible If/Else condition builder.

**Why:** The user explicitly requested building the Tags If/Else branch system first while keeping the architecture ready for all future condition metrics.

**How to apply:** When adding any new workflow condition metric, add it as a new `field` option in `ConditionRule` (`workflow-condition.ts`), the Condition drawer in `CRMWorkflowExperience.tsx`, and the `branches` evaluator in `crm_suite_advance` rather than creating a separate parallel condition UI.
