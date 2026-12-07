#!/usr/bin/env python3
"""Rollback-only acceptance, including the actual normal-channel lifecycle schema."""
import importlib.util
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("crm_preview", root / "scripts/crm-preview.py")
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
def acceptance(sql):
    try:
        return preview.sql(sql)
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or "Private contact acceptance SQL failed") from None

actual = preview.sql("SELECT current_setting('data_directory');").strip()
if Path(actual).resolve() != preview.DATA.resolve():
    raise RuntimeError("Acceptance requires the private rehearsal data directory")
acceptance((root / "portal/tests/crm-contact-workspace-database.sql").read_text())
acceptance((root / "portal/tests/crm-contacts-database.sql").read_text())
# Exercise the real normal-channel table constraints and recipient snapshots,
# without installing channel tables permanently or making any provider call.
def inner(text):
    return text.strip().removeprefix("BEGIN;").removesuffix("COMMIT;")

lifecycle = ""
if preview.sql("SELECT to_regclass('public.crm_messaging_attempts') IS NULL;").strip() == "t":
    lifecycle = inner((root / "supabase/migrations/20261205120200_crm_messaging_lifecycle.sql").read_text())
acceptance("BEGIN;\n" + lifecycle + "\n" +
            inner((root / "scripts/fixtures/crm-contact-workspace.sql").read_text().split("\n", 1)[1]) + "\n" +
            (root / "portal/tests/crm-contact-workspace-normal-database.sql").read_text() + "\nROLLBACK;")
print("Contact workspace and normal-channel recipient acceptance passed; all test writes rolled back.")
