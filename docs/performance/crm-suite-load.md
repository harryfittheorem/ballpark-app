# CRM Suite load time (24 December 2026)

**Status: portal change ready; database change NOT installed.** Live speed is
unchanged until `isolated/suite-snapshot.sql` is approved and applied. No live
schema change, outreach, publication or load test was made.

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

## What this does not show

The **<300 ms live snapshot target is not verified.** This machine is not the
live database. The earlier live figure was about 1 s; a 2.8x reduction on the
private copy does not guarantee the same live. The payload is unchanged, so
transfer and parsing of about 9 MB remain, and they grow with every workflow run.

## Release, only after explicit approval

1. Confirm the target and that `crm_suite_snapshot` is still the reviewed body
   (the script refuses otherwise).
2. Apply `isolated/suite-snapshot.sql` in one transaction and record it in
   migration history under the name agreed at approval.
3. Publish the portal (order does not matter). Sample the signed-in route again.

Rollback: `isolated/restore-suite-snapshot.sql`, one transaction.

Reproduce: `bash scripts/check-suite-snapshot.sh` (rebuilds its own disposable
profile) and `node --test portal/tests/crm-suite-snapshot-read.test.cjs`.
