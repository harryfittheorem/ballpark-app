---
name: CRM GoHighLevel-style DND messaging
description: Product policy for CRM outbound messaging — DND on STOP only, no manual consent or identity-review gates.
---

CRM messaging follows GoHighLevel behavior: if a contact replies `STOP`, they are marked DND and cannot be messaged. Do not require manual consent entry, manual identity review, recipient-changed destination re-verification holds, or non-empty custom merge tokens to send workflow SMS or email. Unset/empty/unknown merge tokens in workflow messages must resolve to empty string instead of skipping delivery.

**Why:** The owner explicitly rejected manual consent, identity-review, and unset-merge-token blockers, requesting GoHighLevel-style DND-only enforcement where every enrolled contact receives workflow SMS and email unless marked DND.

**How to apply:** When modifying CRM messaging RPCs (`crm_messaging_policy_reason`), workflow dispatch (`resolveWorkflowMessageText`), or conversation/contact UIs, enforce DND (`hold = 'STOP'`) only; strip unresolved merge tokens to empty string rather than skipping messages.
