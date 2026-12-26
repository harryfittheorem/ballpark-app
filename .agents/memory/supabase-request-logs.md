---
name: Diagnose app failures from Supabase request logs
description: Real phone/web failures can be read from the shared project's logs without creating test records.
---
The Management API endpoint `/v1/projects/{ref}/analytics/endpoints/logs` (the older `logs.all` is removed) takes `sql` plus ISO start/end timestamps over one `logs` table with `source` (`edge_logs`, `postgres_logs`, ...) and `log_attributes['request.path'|'response.status_code'|'request.headers.user_agent']`.

**Why:** filtering `edge_logs` by the Expo user agent showed exactly which phone calls succeeded or were refused, which code reading alone had not settled.

**How to apply:** read it first for "button does nothing" reports. Test suites show as user agent `node`; exclude them.
