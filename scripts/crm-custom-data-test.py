#!/usr/bin/env python3
"""Run rollback-only acceptance on the verified private rehearsal."""
import importlib.util
import subprocess
from pathlib import Path

spec = importlib.util.spec_from_file_location("crm_preview", Path(__file__).with_name("crm-preview.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
if Path(preview.sql("SELECT current_setting('data_directory');").strip()).resolve() != preview.DATA.resolve():
    raise RuntimeError("Refusing test outside the private rehearsal")
try:
    result = preview.sql((preview.ROOT / "scripts/fixtures/crm-custom-data-test.sql").read_text())
except subprocess.CalledProcessError as error:
    raise SystemExit(error.stderr)
print(result.strip().splitlines()[-1])
