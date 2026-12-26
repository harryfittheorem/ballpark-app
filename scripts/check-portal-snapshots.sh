#!/usr/bin/env bash
# Run only in a separate synthetic, local profile. No provider worker or cron.
set -eu
cd "$(dirname "$0")/.."
export CRM_REHEARSAL_PROFILE=perf1007
python scripts/crm-preview.py start
trap 'python scripts/crm-preview.py stop' EXIT
psql -XqAt -h /tmp/crm-perf1007-pg -p 15439 -U postgres -d postgres -f docs/performance/isolated/check.sql
psql -XqAt -h /tmp/crm-perf1007-pg -p 15439 -U postgres -d postgres -f docs/performance/isolated/snapshot-parity.sql
