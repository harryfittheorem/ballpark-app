---
name: Preview build isolation
description: Why post-merge builds must not share output with the running portal preview
---

Keep development output separate from production build output, and restrict cleanup to the output being rebuilt.

**Why:** Post-merge setup runs while existing workflows can still be serving requests; reconciliation restarts them only afterward. Deleting a running Next.js server's generated output can cause missing-manifest and webpack-cache errors. A later restart can hide this conflict, so a healthy initial request does not disprove it.

**How to apply:** When changing build configuration or merge setup, verify a production build alongside the development server and check that login resources still load. Keep production build and start on the same output directory. Do not run the full merge script just to test the portal build: it also changes remote databases and deploys edge functions.

Bundle portal fonts locally rather than fetching them during production builds.

**Why:** Google Fonts responses caused a Next.js font-loader compilation failure during publishing, independently of application code or runtime health.

**How to apply:** Preserve the current font families and required weights using bundled, licensed assets. Do not reintroduce build-time Google Fonts downloads.

Do not run the standalone TypeScript check at the same time as restarting the development workflow.

**Why:** Next.js replaces generated route types during startup. A concurrent check can report a missing generated route file even when the source and subsequent check are valid.

**How to apply:** Wait for the restarted development server to be ready, then run the check. If this race occurs, rerun once after startup rather than editing application code or deleting generated output.

After syncing source that removes routes, generated production route types can
still refer to those deleted handlers.

**Why:** A source merge does not synchronize ignored build output. Those stale
imports caused a type-check failure despite valid current source.

**How to apply:** Regenerate the inactive production output from current source;
do not restore intentionally removed routes to satisfy generated imports. Keep
the active development output intact.

Reverify uncommitted edits and test coverage after an unexpected workspace restart.

**Why:** After a tool-server disconnect, recent test additions and their test-script registration were absent while earlier source changes survived. Repeating the suite passed, but silently ran fewer cases.

**How to apply:** Check the intended files and test registration before trusting post-restart validation. Restore only missing authorized changes; do not treat an earlier partial test log as a completed run.

For synthetic portal benchmarks supply the same loopback Supabase settings at build and start, and include sibling shared sources in the disposable tree.

**Why:** Next inlines public settings at build time. A build can compile but serve an error on login if only the start process has those settings. Check response status before trusting asset sizes.

Test the production command with NODE_ENV omitted from the launcher.
**Why:** The Next CLI supplies the production default, but a custom Node entry point does not inherit that CLI behavior. Explicitly setting it in every rehearsal can hide incorrect build selection and inactive monitoring.
**How to apply:** Include a clean-environment startup and synthetic monitoring submission when changing the portal launcher.
