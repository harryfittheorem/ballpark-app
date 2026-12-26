---
name: Calendar tests can reach the shared database
description: Public booking is switched on in the workspace env, so calendar route tests leave the private rehearsal unless forced to preview.
---
The workspace environment enables public calendar booking, so a test calling the public lead-booking handler without `preview=1` goes to the shared Supabase project, not the private rehearsal (seen Dec 23, 2026: two subtests in the calendar suite fail for this reason).

**Why:** the failures look like code regressions but are environmental, and a matching real slug would mean real writes.

**How to apply:** add `preview=1` to public-handler requests in new tests; compare calendar suite failures with an untouched checkout before debugging.
