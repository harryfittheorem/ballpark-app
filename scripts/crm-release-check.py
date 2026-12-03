#!/usr/bin/env python3
"""Offline CRM release gate; never resets staging or contacts a live provider.

Logs and machine-readable results stay under ignored generated-artifacts.
Provider-double passes are explicitly not live provider acceptance.
"""
import json
import os
from pathlib import Path
import re
import subprocess
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "generated-artifacts/crm-release"
OUT.mkdir(parents=True, exist_ok=True)
checks = [
    ("calendars", ["node", "--test", "portal/tests/crm-calendars.test.cjs"]),
    ("contacts-ui", ["node", "--test", "portal/tests/crm-contacts.test.cjs"]),
    ("experience", ["node", "--test", "portal/tests/crm-contact-experience.test.cjs", "portal/tests/crm-inbox-render.test.cjs", "portal/tests/crm-ghl-integration.test.cjs", "portal/tests/crm-theme.test.cjs"]),
    ("connections-offline", ["node", "--test", "portal/tests/crm-connections.test.cjs"]),
    ("email-model-offline", ["node", "--test", "portal/tests/crm-google-mail.test.cjs", "portal/tests/crm-gmail.test.cjs", "portal/tests/crm-gmail-capability.test.cjs", "portal/tests/crm-anthropic.test.cjs"]),
    ("suite", ["node", "--test", "portal/tests/crm-suite.test.cjs", "portal/tests/crm-context.test.cjs"]),
    ("pilot-offline", ["node", "--test", "portal/tests/crm-pilot.test.cjs"]),
    ("core", ["node", "--test", "portal/tests/crm.test.cjs"]),
    ("upgrade", ["python", "scripts/crm-upgrade-rehearsal.py"]),
    ("full-scheduler", ["python", "scripts/test-scheduling.py"]),
    ("contacts-db", ["psql", "-XqAt", "-h", "/tmp/crm-acceptance-pg", "-p", "15439", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "portal/tests/crm-contacts-database.sql"]),
    ("smart-lists-db", ["psql", "-XqAt", "-h", "/tmp/crm-acceptance-pg", "-p", "15439", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "portal/tests/crm-contact-smart-lists-database.sql"]),
    ("types", ["npm", "--prefix", "portal", "run", "typecheck"]),
    ("isolated-build", ["npm", "--prefix", "portal", "run", "build"]),
]
results = []
for name, command in checks:
    env = {**os.environ, "CRM_REHEARSAL_PROFILE": "release-core"}
    started = datetime.now(timezone.utc).isoformat()
    try:
        process = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True, timeout=600)
        log = process.stdout + process.stderr
        passed = process.returncode == 0
    except subprocess.TimeoutExpired:
        passed, log = False, "Timed out after 600 seconds\n"
    (OUT / f"{name}.log").write_text(log)
    counts = {key: int(value) for key, value in re.findall(r"^# (tests|pass|fail|skipped) (\d+)$", log, re.M)}
    results.append({"name": name, "command": command, "started_at": started,
                    "status": "passed" if passed else "failed", "counts": counts,
                    "log": f"generated-artifacts/crm-release/{name}.log"})
    (OUT / "checks.json").write_text(json.dumps({"provider_evidence": "offline only; no live acceptance claimed",
        "checks": results}, indent=2) + "\n")
    print(name + ": " + results[-1]["status"] + (" " + str(counts) if counts else ""), flush=True)
raise SystemExit(0 if all(r["status"] == "passed" for r in results) else 1)
