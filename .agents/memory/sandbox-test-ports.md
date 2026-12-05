---
name: Sandbox test port isolation
description: Avoid unintended preview-port changes from in-process Vite component tests.
---

In-process Vite test servers should not open WebSocket listeners, even when running in middleware mode with hot reload disabled.

**Why:** In this environment a test-only WebSocket listener was automatically registered as a persistent preview-port mapping. Disabling hot reload alone did not prevent the listener.

**How to apply:** Disable the WebSocket server as well for component-only test harnesses, close the test server after the run and check for unintended port-configuration changes. Keep the managed preview workflow separate from the test harness.

Component test servers must also use a separate dependency cache from the running preview and avoid automatic whole-sandbox dependency discovery.

**Why:** A middleware-mode component check with a different Vite configuration replaced the preview's dependency cache, leaving otherwise working pages blank with `504 Outdated Optimize Dep`. Automatic discovery also scanned unrelated historical mockups.

**How to apply:** Give each test harness an isolated ignored cache directory and disable automatic dependency discovery when loading only specified components. Do not run a second differently configured Vite server against the preview's cache.

Cross-workspace component checks must use the same React instance as their renderer.

**Why:** Loading portal components through a sandbox-rooted test server resolved a second React installation, producing invalid-hook errors unrelated to the app. Resolver aliases alone did not reliably prevent it.

**How to apply:** Explicitly unify the React runtime before importing components from another workspace. Prefer a small component-only test harness over another development server when no browser rendering is needed.

Pause the mockup preview's generated-registry watcher during a task-completion rebase.

**Why:** Checkout can trigger the watcher to reorder generated imports while Git
is applying the task commit, producing a dirty worktree and interrupting an
otherwise clean rebase. This is unrelated to the task's application changes.

**How to apply:** Preserve any unrelated diff first, stop only the mockup preview
workflow, keep the incoming generated registry during reconciliation, and finish
through the merge-resolution callback. Restart that preview after completion so
the registry can be regenerated normally.
