# CRM Suite load time (24 December 2026)

**Status: database change installed on 24 December 2026 with owner approval;
portal change NOT published.** The published portal still calls
`crm_suite_snapshot`, so it gets only the wrapper's gain. See "Live results".
No outreach, publication or load test was made.

## Cause

One read-only, aggregate-only query (row counts, byte sizes, function hashes; no
row contents) showed the busiest location holds 520 workflow runs, about 8.3 MB
of JSON (2.7 MB stored), some single runs 430 KB. `crm_suite_snapshot` returns
every record, so the response is about 9 MB, nearly all of it run history. The
earlier rehearsal had three tiny records, which is why it measured 4 ms.

Median of 8 on the private copy, same data: reading and printing the rows 53 ms;
`jsonb_agg(to_jsonb(r))` 98 ms; wrapping it in the outer `jsonb` object 38 ms;
printing 33 ms; reports 21 ms. Each `jsonb` level rebuilds the whole tree.

## Change

* `isolated/suite-snapshot.sql` adds `crm_suite_snapshot_json` (same body and
  authorization, assembled as `json`). `crm_suite_snapshot` becomes a wrapper
  over it, so there is one copy of the permission logic.
* `portal/lib/crm/suite.ts` reads through the new function. While it is missing
  (`PGRST202`) the original is used and the new name is retried every 10 minutes
  per instance, costing one extra round trip each time.

## Measurements (private PostgreSQL 16, UTF-8, synthetic data of the live shape)

Installed function definitions matched live by hash before measuring.

Database time including printing the result, n=15:

|Variant|median ms|p95 ms|
|---|---:|---:|
|Current function|195|227|
|Wrapper (writes and other `jsonb` callers)|168|190|
|New `json` read|**70**|72|

End-to-end `GET /api/crm/suite`, measured separately, n=15, loopback:

|Variant|median ms|max ms|of which stand-in database ms|
|---|---:|---:|---:|
|Current function|467|832|291|
|New `json` read|371|423|189|

The stand-in database time includes starting `psql` and moving 9 MB, so do not
compare it with the first table. The API run uses the real handler and
`supabase-js`, without sign-in, location scope, TLS, network distance or response
compression (about 1.2 MB gzipped, about 110 ms of CPU here).

Parity: identical text across 72 identity, location and filter cases including
48 refusals, with multibyte and large-number values; same privileges,
`STABLE SECURITY DEFINER`, and restore returns the original definition. The API
payload matched apart from clock-derived values.

## Live results

Applied in one transaction to `exjcwvvglthnxerzpukw` after matching the reviewed
function hash, and recorded as `20270115000000_crm_suite_snapshot_json`. Both
functions keep the original privileges; an anonymous call is refused.

**Snapshot time (database only, including printing the result), n=15, busiest
location, test owner claims, read-only transactions:**

|Read|median ms|max ms|
|---|---:|---:|
|Before install|471|727|
|`crm_suite_snapshot` after (what the published portal calls)|391|437|
|`crm_suite_snapshot_json` after|**215**|243|

The new read is under the 300 ms snapshot target. The published portal does not
use it yet, so **the target is not met for the live site**.

**End to end, signed-in `GET https://ih.fittcoaching.ai/api/crm/suite`** (old
portal code, after install), from the workspace, sequential, 8 warm requests:
median **2694 ms** (2377-3348) to the full body, 2391 ms to headers; first
request 4250 ms; 9.3 MB decoded. No end-to-end sample was taken before install,
so no live end-to-end gain is claimed. The published route sent no
`server-timing`, so this run does not split out its snapshot time.

## Still open

Publish the portal, then repeat both measurements. The payload is still about
9 MB and grows with every workflow run.

A GET of this route advances due workflow runs, which can send messages. Before
sampling it, confirm the location has no due or pending run.

## Rollback

`isolated/restore-suite-snapshot.sql`, one transaction. Also remove the
`20270115000000` history row and migration file.

Reproduce privately: `bash scripts/check-suite-snapshot.sh` (rebuilds its own
disposable profile) and `node --test portal/tests/crm-suite-snapshot-read.test.cjs`.
