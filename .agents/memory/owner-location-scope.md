---
name: Owner location scope
description: How location-scoped owners are limited in the portal, and the PostgREST traps found while building it.
---
- Every owner page, endpoint and server action goes through an owner wrapper, and every table needs a location rule. The full list and reasons live in docs/owner-location-scope.md; a test fails when something new is neither wrapped nor listed.
- Name scoping joins by foreign-key column (`membership_id`), never by table (`memberships`).
  **Why:** PostgREST silently lets a caller's `memberships.plan_type` filter attach to the added join instead of its own, giving wrong totals with no error.
- Check scoped pages by looking at failed database reads in the server log, not by HTTP status. A streamed page returns 200 even when its data failed.
- Modules imported by browser components (the shared owner queries file is one) must not import the scope store; it breaks the client build and takes down every route in dev.
- Row-level policies for owners are still tenant-wide, so the mobile owner app's direct reads are not limited.
