#!/usr/bin/env python3
"""Apply custom data only to the existing private rehearsal socket."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("crm_preview", Path(__file__).with_name("crm-preview.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
actual = preview.sql("SELECT current_setting('data_directory');").strip()
if Path(actual).resolve() != preview.DATA.resolve():
    raise RuntimeError("Refusing custom data installation outside the private rehearsal")
preview.sql((preview.ROOT / "scripts/fixtures/crm-custom-data.sql").read_text())
print("Private custom data installed. No shared database or provider changes.")
