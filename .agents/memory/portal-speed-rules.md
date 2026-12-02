---
name: Portal speed rules
description: Constraints for keeping the web portal fast without weakening auth; how speed is measured.
---
- Share one verified auth check per request (React cache) between layout and page; keep getUser() verification, never switch to unverified claims for decisions.
  **Why:** layouts and pages render in parallel, so each used to call the auth server separately; the client required auth to stay just as strict.
  **How to apply:** speculative reads keyed on cookie claims may start early, but their result must be discarded unless it matches the verified identity.
- Supabase query builders are lazy: wrap them in an async function (with a catch) to actually start them early.
- Every portal route needs a page-shaped loading screen; never use an empty Suspense fallback.
- Judge speed against a production build (`.next-build`, port 5100) with the measuring script; the dev preview always compiles on demand and is not representative. Baseline numbers live in docs/performance.
- Modules loaded by portal/tests/*.cjs must avoid `server-only`, CSS modules and Training UI imports.
