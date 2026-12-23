---
name: Server action started during an address change
description: A portal server action begun just before a first-load URL rewrite never settles and blocks later actions.
---
On portal client pages that add query parameters on first open, a server action invoked before the rewrite returns HTTP 200 but its promise never settles, and later actions are never sent (seen on the staff calendar, Dec 2026: endless "Loading appointments").

**Why:** it looks like a slow database, but the server answers in under a second.

**How to apply:** do not call server actions from effects until the address is final (for example, the expected query parameter is present).
