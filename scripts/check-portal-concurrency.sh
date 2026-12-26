#!/usr/bin/env bash
# No URL or credentials accepted. Build a disposable production-mode copy
# against the synthetic loopback adapter, not a preview or shared database.
set -euo pipefail
[[ $# == 0 ]] || { echo 'No external targets allowed'; exit 2; }
cd "$(dirname "$0")/.."
root=$PWD
mkdir -p generated-artifacts
scratch=$(mktemp -d "$PWD/generated-artifacts/concurrency-XXXXXX")
tar --exclude='node_modules' --exclude='.env*' --exclude='.next*' --exclude='*.tsbuildinfo' -cf - portal supabase/functions/_shared | tar -xf - -C "$scratch"
ln -s "$root/portal/node_modules" "$scratch/portal/node_modules"
cd "$scratch/portal"
fixture=(env -i PATH="$PATH" HOME="$HOME" NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:5198 NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture SUPABASE_SERVICE_ROLE_KEY=fixture)
"${fixture[@]}" npm run build > ../build.log 2>&1 || { tail -16 ../build.log; exit 1; }
"${fixture[@]}" node scripts/start.cjs -p 5193 > ../server.log 2>&1 & pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..60}; do grep -q 'Portal ready' ../server.log && break; kill -0 "$pid"; sleep .5; done
grep -q 'Portal ready' ../server.log
"${fixture[@]}" node "$root/scripts/portal-speed-fixture.mjs" 5193 --concurrency
