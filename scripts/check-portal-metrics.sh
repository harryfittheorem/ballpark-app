#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d /tmp/club-metrics.XXXXXXXX)
trap 'pg_ctl -D "$root/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
initdb -U postgres -D "$root/data" -A trust --encoding=UTF8 >/dev/null
pg_ctl -D "$root/data" -o "-k $root -c listen_addresses=''" -l "$root/log" -w start >/dev/null
psql -XqAt -v ON_ERROR_STOP=1 -h "$root" -U postgres -d postgres -f docs/performance/isolated/monitor-check.sql
