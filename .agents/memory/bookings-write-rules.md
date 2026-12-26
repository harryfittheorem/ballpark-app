---
name: Bookings write rules
description: Why direct booking writes fail and how live-only booking bugs get past tests.
---

Signed-in users have no INSERT or UPDATE grant on bookings; writes go through
checked database functions. A direct client update type-checks but fails live.

**Why:** A GM app edit feature and its fallback both used direct updates, and
sample-data (preview) browser tests passed because preview skips every save.

**How to apply:** Verify booking writes with the disposable-Postgres scheduling
suite, and screens with a browser test that runs the non-preview path with all
outside requests intercepted. The Expo test server reads the real database URL
from the local env file even when placeholders are exported, so intercept
everything. A pending release-approval file can stop the post-merge database
push, so do not assume a merged migration is installed.
