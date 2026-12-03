---
name: Training Playbook performance rules
description: Payload and navigation constraints that keep the Training Playbook fast.
---
- Keep the training overview response slim: course cards only (no full lesson text) and no import-batch manifests (one manifest was ~1.3MB). Full text loads on demand for search; batch history loads only when its panel opens.
- In-module navigation updates the URL with the History API and reads the route from usePathname, so moving between list and course needs no server render. Data is cached client-side and revalidated.
**Why:** the user asked for the module to be very fast; full drafts made the overview 0.5–1.8MB and slow.
**How to apply:** when adding overview fields or training links, keep heavy data behind its own endpoint and use the module's own link component.
- "TrustedHTML assignment" console errors in the test browser come from the Next dev runtime, not training code (they also occur on non-training pages).
