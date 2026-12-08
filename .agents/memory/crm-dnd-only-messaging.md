---
name: CRM GoHighLevel-style DND messaging
description: Product policy for CRM outbound messaging — DND on STOP only, no manual consent or identity-review gates.
---

CRM messaging follows GoHighLevel behavior: if a contact replies `STOP`, they are marked DND and cannot be messaged. Do not require manual consent entry, manual identity review, or recipient-changed destination re-verification holds to send SMS or email.

**Why:** The owner explicitly rejected manual consent and identity-review blockers after saving a contact's email paused SMS sending again, requesting GoHighLevel-style DND-only enforcement.

**How to apply:** When modifying CRM messaging RPCs (`crm_messaging_policy_reason`) or conversation/contact UIs, enforce DND (`hold = 'STOP'`), active channel readiness, and safety caps only; do not re-introduce manual consent forms or destination-changed review holds.
