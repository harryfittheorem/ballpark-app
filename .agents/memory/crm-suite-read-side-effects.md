---
name: Reading the CRM Suite can send messages
description: Check before sampling, load-testing or scripting GET /api/crm/suite against the published app
---
Suite reads must never dispatch workflow runs; sending belongs to the once-a-minute scheduled advance route and to explicit commands such as enrolling.

**Why:** a GET used to send real SMS or email and wait for it (found 2026-12-24). The source no longer does, but a published build older than that fix still does.

**How to apply:** do not reintroduce dispatch on read. Before sampling a build you have not confirmed has the fix, check read-only that the location has no pending or due `run` records.
