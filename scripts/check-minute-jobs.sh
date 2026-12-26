#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d /tmp/minute-jobs.XXXXXXXX)
trap 'pg_ctl -D "$root/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
initdb -U postgres -D "$root/data" -A trust --encoding=UTF8 >/dev/null
pg_ctl -D "$root/data" -o "-k $root -c listen_addresses=''" -l "$root/log" -w start >/dev/null
python - <<'PY' > "$root/definitions.sql"
import glob,re
for version,fn in [('20261213000000','crm_bulk_claim_due'),('20261219090000','crm_suite_advance_all'),('20261219120000','crm_workflow_claim_pending_sms'),('20261219120000','crm_workflow_claim_pending_email')]:
 sql=open(glob.glob('supabase/migrations/'+version+'*.sql')[0]).read()
 print(re.search('CREATE OR REPLACE FUNCTION public.'+fn+r'\(.*?\nAS (\$\w*\$)(.*?)\1;',sql,re.S).group())
PY
psql -XqAt -v ON_ERROR_STOP=1 -v defs="$root/definitions.sql" -h "$root" -U postgres -d postgres -f docs/performance/isolated/minute-check.sql
grep -q 'portal_job name=suite status=ok duration_ms=' "$root/log"
grep -q 'portal_job name=suite status=failed duration_ms=' "$root/log"
echo 'Minute job checks passed'
