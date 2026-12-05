# Stored Meta reporting

Ads Manager's reporting endpoints read service-only Supabase snapshots. They
never fall back to live Facebook calls if the storage migration is missing.
Authorization still resolves the caller's allowed location and its current
linked account before requesting any snapshot. Snapshots contain provider
data, not per-user or per-location response envelopes.

## Behavior

- First visit queues one account profile import, then reporting imports. The
  UI polls our database-backed endpoints while importing, not Facebook.
- Daily account/campaign coverage is shared across date filters and users;
  ad-daily coverage is likewise shared. A custom range outside stored coverage
  widens the import without relabeling old coverage as complete.
- Daily reports are fresh for one hour. Manual refresh has a five-minute
  successful-sync/request cooldown. Profiles and creative metadata refresh
  at most daily. Exact-window historical reports are fresh for a day.
- Recently viewed canonical daily reports are refreshed hourly by the worker.
  Other recently viewed snapshots are scheduled daily; inactive reports
  are not continually synced.
- Hourly imports replace the recent 29-day attribution slice. Full coverage
  is reconciled daily; late conversions, deleted rows, and zero-delivery days
  are replaced, not appended. `last_success_at` only advances on success.
- Non-additive metrics retain exact-range snapshots. Incremental account
  syncs return unavailable full-window reach rather than adding daily reach.
- One global database lease serializes jobs across server instances. A
  fifteen-minute lease permits crashed jobs to recover. A lease token prevents
  an expired worker overwriting a newer result.
- The worker disables immediate Graph retries, spaces calls, and records
  shared cooldowns on Retry-After, Meta throttling codes, or usage headers
  at 80%+. Durable failures back off from 15 minutes up to 24 hours.
- Failed/incomplete syncs leave the last good payload and timestamp untouched.
  No successful snapshot is evicted merely because it is stale.
- Creative/image failures cannot block performance imports. Creative metadata
  uses its own daily job. Provider previews remain lazy, separately cached
  reads because they are interactive provider-hosted content, not reports.

## Release and activation (not automatic)

### Development activation on an approved database

Apply only the reviewed reporting migration after confirming the target and
checking the pending migration list. If development shares its Supabase project
with the published app, obtain explicit approval for that shared database first.

Use the managed **Marketing reporting sync (dev)** console workflow:

```bash
node scripts/marketing-report-sync-dev.mjs
```

It loads the existing portal development environment, calls only the local
portal worker on port 5000, and waits one minute after each completed request.
Database leases and provider backoff still apply. Errors delay the next attempt
by five minutes. No credentials are printed or copied into cron settings.
`--once` performs one operational check. Stopping the workflow stops development
scheduling; idle checks do not call Facebook. The workspace must be running for
this development scheduler to run.

This does **not** configure the production scheduler, change shared database
HTTP settings, or publish the portal. When moving to production, stop the
development scheduler and use the production activation steps below.

### Production activation

1. Apply `20261207000000_marketing_report_sync.sql` to the approved Supabase
   target through the normal migration review/release process.
2. Publish the portal containing `POST /api/marketing/sync`.
3. Configure the database's `app.settings.portal_url` with the **verified**
   public portal origin and ensure the existing service-role database setting
   is available. Do not put secrets in source, chat, cron text, or logs.
4. With explicit release authorization, run
   `supabase/operations/enable-marketing-report-sync.sql`. This registers a
   once-per-minute authenticated pg_cron/pg_net invocation. It fails explicitly
   if its prerequisites are missing; it does not guess the portal domain.
5. Verify the named cron job is active and its HTTP responses are successful.
   Verify a first import followed by a revisit: the second visit must cause no
   Facebook requests within the freshness period.

The scheduler is essential: Next.js `after()`, detached promises, timers in
request handlers, and an in-memory queue are not used for background work.
No new provider secret is required. The service-role token remains server-side.

## Operational checks

Opening an ad shows saved creative details by default, with no preview API
request. The existing daily creative import saves available copy/headline/
description variants, destinations, CTAs, carousel assets and video IDs/posters.
`creative_sync.last_success_at` is the creative import time, separate from
performance reporting. Missing provider fields remain unavailable rather than
being inferred. Legacy creative payloads receive one atomic, lease-safe format
upgrade using the existing queue; no migration is required.

Live Meta placement rendering is a separate explicit action. It retains normal
account authorization and the existing temporary preview cache. Saved image
URLs may expire: the details panel displays a local unavailable placeholder
instead of initiating extra provider requests. Media files are not mirrored,
and video playback remains available only through the live Meta preview.

Campaign drill-down uses the canonical `ads-daily` snapshot rather than creating
one Facebook import for every campaign/ad set/date combination. The normal ad
Insights request includes campaign/ad-set IDs and names. Additive metrics for
both drill-down levels are calculated from these saved daily rows; daily reach
and frequency are never summed. Exact-range frequency reporting stays separate.

Opening Ads Manager warms this hierarchy. Older date selections expand the same
account-wide daily coverage, so all parents reuse the historical import. A
covered hierarchy already loaded in the browser drills immediately without any
additional HTTP request; account and location identities must both match. A
versioned payload marker requires one full enrichment of legacy snapshots;
recent-days-only refreshes cannot leave old dates missing parent relationships.
An idle legacy snapshot is queued atomically without waiting for the manual
refresh cooldown. Running jobs and provider retry backoff are never interrupted.
No schema migration or new table is needed. Until initial enrichment/coverage is
complete, drill-down explicitly shows importing instead of claiming no results.

An authorized operator can inspect snapshot `state`, `kind`, `last_success_at`,
`next_attempt_at`, and lease expiry without selecting payloads or credentials.
Check `marketing_sync_control.pause_until` for provider-budget cooldowns.
`POST /api/marketing/sync` requires service authorization, accepts no account
selection, processes at most one job, and reports only safe state/kind fields.

If storage or scheduling is not activated, the UI must not be advertised as
live/fully operational. A missing migration yields an explicit reporting
storage error; a missing worker leaves jobs visibly importing.
