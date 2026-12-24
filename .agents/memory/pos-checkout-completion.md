---
name: POS checkout completion
description: How point-of-sale money is completed and retried, and what must stay true when changing it
---

Every POS payment method (saved card, entered card, cash, card link, split part) completes through one server path that records the part, then finishes the order once: reports, stock, promo use, session-pack credits, receipt. A scheduled reconcile also settles card links.

**Why:** the Stripe webhook endpoint appeared to be Connect-only, so platform-account link payments may never notify it. Payment modes had to stay backward compatible because published apps share the database.

**How to apply:** add new ways to pay through the same completion path. Clients keep one sale key per unchanged sale and reuse it on retry; never mint a new key per attempt. Memberships are never sold as a POS item; they go through enrollment.
