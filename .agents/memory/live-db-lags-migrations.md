---
name: Live database can differ from the repo migrations
description: Check the installed function definition before mirroring database booking rules in the apps.
---
Neither the newest migration file nor the migration history table proves what the shared database runs (seen Dec 23, 2026: the installed web-calendar host check was older than the newest file, while some functions from unrecorded versions did exist).

**Why:** mobile booking rules copied from the newest file would have disagreed with live web calendars: live lets a host with no saved hours at a location follow the calendar's hours, the newer file does not.

**How to apply:** read `pg_proc.prosrc` (read-only query) before mirroring a server rule.
