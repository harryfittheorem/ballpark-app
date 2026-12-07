---
name: Google reviews approval boundaries
description: Product scope and reasons to keep Google review authorization separate from Gmail.
---

Google Business Profile reviews are an independent integration, not a Gmail
feature. Human staff must specifically authorize public reply actions. Do not
extend this into automatic AI replies, sentiment gating, scraping/Places review
substitutes, CRM identity matching or a permanent review warehouse.

**Why:** The creator explicitly scoped review management to location-authorized
reading and human-posted replies, with real OAuth, public acceptance, shared
release and publishing separately approved. Temporary Google content must not
become permanent audit or training data.

**How to apply:** Keep synthetic acceptance distinct from provider verification.
Never alter existing Gmail grants/client configuration to add Business Profile
access. A separate Cloud project is the conservative revocation-isolation choice;
provisioning still requires approval. See `docs/crm-design/google-reviews.md` for
current policy evidence and activation gates.

OAuth acceptance must include the production context resolver with synthetic
auth boundaries, not only handlers fed a prebuilt staff context.

**Why:** A handler-level session fixture can hide a missing binding in the
rehearsal-to-application context handoff even when all OAuth protocol tests pass.

**How to apply:** Verify both same-session completion and rejection after a
session or location grant changes, without weakening the binding checks.
