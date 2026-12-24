# Clubhouse cold starts — 24 December 2026

Not published. Every "after" number below is local; production is unmeasured.

## Where the time went

Passive production logs (read only) retained two process starts, 23 December 19:17 UTC, Autoscale us-central1:

| Phase (seconds) | Start 1 | Start 2 |
|---|---:|---:|
| "starting up user application" → npm prints its command | 1.27 | 1.64 |
| npm prints its command → "Portal ready" | 7.36 | 8.07 |
| First request after ready (`/`, 307) | not logged | 0.31 |

The `cold` alert value is process boot (from the top of `start.cjs`) plus the first request. The reported 7.49 s and 8.24 s are consistent with these starts, so boot is almost all of it. The individual alert samples are not in the logs.

Boot causes found locally:

1. `next.config.ts` made each start load TypeScript (9 MB script) and the 137 MB native SWC compiler just to read the config. Now `next.config.mjs`.
2. Next's `preloadEntriesOnStart` loaded every route module around startup. Now off: each route loads on first use.

Loaded modules at ready: 789 → 421. Resident memory: 300 → 109 MB. Auth, middleware, live-access checks and instrumentation are unchanged.

## Before and after

Disposable production builds in the workspace, placeholder loopback settings, 10 fresh processes per row. Median (max), milliseconds. Boot is process spawn → "Portal ready". "Evicted" drops the build and `node_modules` from the disk cache; Node itself stays cached. First request is `/` (307), then `/login` (200). Warm is 200 later requests to those two. Status is against the 3000 ms cold threshold on boot + first request.

| Disk cache / CPU | Build | Boot | First `/` | First `/login` | Warm | Boot + first | Over 3 s |
|---|---|---:|---:|---:|---:|---:|---:|
| warm / 8 | before | 1941 (2215) | 161 (195) | 37 (50) | 13 (35) | 2103 (2410) | 0/10 |
| warm / 8 | after | 514 (522) | 263 (270) | 38 (42) | 12 (26) | 773 (787) | 0/10 |
| warm / 1 | before | 2166 (2185) | 188 (199) | 59 (69) | 16 (34) | 2354 (2362) | 0/10 |
| warm / 1 | after | 550 (636) | 280 (322) | 63 (74) | 16 (37) | 843 (958) | 0/10 |
| evicted / 8 | before | 2957 (4570) | 175 (188) | 40 (46) | 14 (33) | 3128 (4742) | 8/10 |
| evicted / 8 | after | 741 (1676) | 324 (429) | 45 (54) | 13 (154) | 1072 (2105) | 0/10 |
| evicted / 1 | before | 3110 (3884) | 190 (272) | 67 (70) | 17 (46) | 3298 (4156) | 10/10 |
| evicted / 1 | after | 748 (1299) | 321 (367) | 66 (70) | 15 (40) | 1064 (1626) | 0/10 |

A signed-in page as the very first request (synthetic backend, 20 ms per upstream call, evicted, 1 CPU, 7 starts each, all 200):

| First page | First request before → after | Boot + first before → after | Over 3 s before → after |
|---|---|---|---|
| `/owner/crm` | 489 → 638 | 3523 → 1395 | 7/7 → 0/7 |
| `/owner/members` | 599 → 723 | 3643 → 1426 | 7/7 → 0/7 |
| `/owner/schedule` | 461 → 601 | 3484 → 1313 | 7/7 → 0/7 |

The cost of loading on demand: the first request is about 0.1–0.2 s slower. In a five-start run over several signed-in pages, first visits to later pages were within about 10 ms of before (medians).

## Checks

- `startup-config.test.cjs` guards both settings; with `crm-forms.test.cjs`, 11 passed. Portal typecheck passed.
- On the new build: speed fixture (`--timings`, `--monitor`, `--concurrency`), public health/login/redirect/embed-header and Expo rewrite requests. `next dev` served `/login`.
- The `--timings` fixture sometimes ends with "other side closed": seen once on the unchanged build when limited to one CPU and once on the new build. Three further alternating runs of each passed.
- Wider run (`scripts/ci-unit-tests.mjs`): 1415 of 1543 passed. It reported 62 failures outside the known-failure list; all 62 also fail on a clean copy of the same commit without this change.

## Limits and approvals needed

- **Publishing is required** for any production effect.
- **Production may still exceed 3 s.** The old build booted in 7.4–8.1 s there versus about 3 s locally with an evicted cache. If the same ratio (about 2.5×) applies, boot plus a light request would be near 2.8 s and a heavy first page above 3 s. This is an extrapolation, not a measurement.
- **npm wrapper:** removed from the start command (owner approved, 24 December 2026). See below.
- **Avoiding cold starts altogether (needs approval, spend):** an always-running deployment. Not changed.
- **Observed, not changed:** the local build leaves a 2.2 GB `.next-build/cache`; whether the published image carries it, or it affects startup, is unverified.

## Start command without npm

The deployment run command is now `sh -c "cd portal && exec node scripts/start.cjs"` instead of `npm --prefix portal run start`. It takes effect on the next publish. To undo, restore the old command and publish again.

Locally (existing build of 21 December, warm disk cache, 7 alternating starts each), median spawn to "Portal ready" was 614 ms with npm and 423 ms direct. Both returned 200 on `/api/health` and 307 on `/`. The production saving is unmeasured.

## Why startup probes request `/`

The platform's default probe is `GET /`. `.replit` also has `healthcheckPath = "/api/health"`, but the production logs of 23 December show probes on `/` only, so that entry is evidently not applied. The "status 500" probe failures in those logs all come before "Portal ready", while the portal is still starting. Left unchanged.

## Verify after publishing

Before (production, 23 December, old command), two starts:

| Phase (seconds) | Start 1 | Start 2 |
|---|---:|---:|
| "starting up user application" → npm prints its command | 1.27 | 1.64 |
| npm prints its command → "Portal ready" | 7.36 | 8.07 |
| Total | 8.63 | 9.71 |

After: for several new instances, read "starting up user application" → "Portal ready". The ready line now ends with `boot=<ms>ms`. Total minus boot is the time before the launcher's first line; it includes Node's own start, so compare it with 1.27–1.64 s as an approximation. The next publish may also be the first to carry the faster boot, so judge this change by that gap, not by the total. Then read the first `portal_request` total and count `cold` values over 3000 ms.

## Reproduce

Copy `portal/` (without `.env*` and build output) and `supabase/functions/_shared` into an ignored folder on the workspace disk, copy `node_modules` into it, and build with the loopback settings listed in `scripts/check-portal-concurrency.sh`. Then `python3 scripts/measure-portal-cold-start.py <copy>/portal 10 evicted 0`.
