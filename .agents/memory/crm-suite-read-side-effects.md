---
name: Reading the CRM Suite can send messages
description: Check before sampling, load-testing or scripting GET /api/crm/suite against live data
---
A GET of the CRM Suite route advances workflow runs that are due or pending, which can send real SMS or email.

**Why:** found on 2026-12-24 while timing the live route; it looks like a harmless read.

**How to apply:** first confirm read-only that the location has no pending or due `run` records, and re-check between requests.
