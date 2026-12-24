#!/usr/bin/env bash
# Disposable, socket-only, synthetic profile. No shared database, provider or cron.
# The profile is rebuilt on each run.
set -eu
cd "$(dirname "$0")/.."
export CRM_REHEARSAL_PROFILE=perf1038
data=generated-artifacts/crm-perf1038/data
pg_ctl -D "$data" -m immediate stop >/dev/null 2>&1 || true
rm -rf generated-artifacts/crm-perf1038
trap 'python scripts/crm-preview.py stop >/dev/null' EXIT
# UTF-8 like the live database; the shared preview script would default to SQL_ASCII.
mkdir -p generated-artifacts/crm-perf1038
initdb -D "$data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
python scripts/crm-preview.py start >/dev/null
run() { PGOPTIONS='-c client_min_messages=warning' psql -X -v ON_ERROR_STOP=1 -h /tmp/crm-perf1038-pg -p 15439 -U postgres -d postgres "$@"; }
# Bring the private functions up to the installed definitions.
for f in 20261208000003_calendar_owner_location_access 20261213000300_crm_admin_manage_permission \
  20261219110000_crm_internal_notification_action 20261223090100_crm_snapshot_reads; do
  run -q -f "supabase/migrations/$f.sql" >/dev/null 2>&1 || { echo "failed: $f"; exit 1; }
done
run -q -f docs/performance/isolated/suite-check.sql
# End-to-end API time, measured separately. Needs committed synthetic rows.
run -q -1 -f docs/performance/isolated/suite-fixture.sql >/dev/null
run -q -1 -f docs/performance/isolated/suite-snapshot.sql >/dev/null
(cd portal && node scripts/measure-suite-api.cjs)
