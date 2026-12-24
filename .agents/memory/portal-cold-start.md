---
name: Portal cold start
description: What makes the portal slow to boot and how to measure it without being misled
---
Keep the portal's Next config in plain JavaScript and route preloading off.

**Why:** a TypeScript config loads TypeScript and the native SWC compiler on every production start; preloading loads every route. Both added seconds on new Autoscale instances, while the first request itself was small.

**How to apply:** when a cold alert fires, split boot from first request before optimising pages. Measure with an evicted disk cache on the workspace disk; /tmp is memory-backed, so eviction there does nothing. A warm-cache local run hides most of the cost.

**Publishing config:** the deployment starts the launcher with `node` from `portal/`, without npm (owner approved). Startup probes request `/` (platform default); `healthcheckPath` in `.replit` is evidently not applied, so `/` must stay fast and public.
